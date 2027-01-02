// CF7 compile action, protocol 2.
// PowerShell encodes filesystem path components once. CS6 may return a document URI
// with either literal spaces or escaped components. Decode each URI segment once.
function canonicalizeDocumentURI(uri) {
    var path = String(uri || "").replace(/\\/g, "/");
    var drive = /^file:\/\/\/([a-z])(?:\||:|%7c)\//i.exec(path);
    if (!drive) return "";
    var parts = path.substr(drive[0].length).split("/");
    for (var i = 0; i < parts.length; i++) {
        var value;
        try { value = decodeURIComponent(parts[i]); } catch (invalidUri) { return ""; }
        if (!value || value == "." || value == ".." || /[\/\\:\x00-\x1f]/.test(value)) return "";
        parts[i] = encodeURIComponent(value);
    }
    return "file:///" + drive[1].toUpperCase() + "|/" + parts.join("/");
}
function normalizeDocumentURI(uri) { return canonicalizeDocumentURI(uri).toLowerCase(); }

function publishOutputKey(path) {
    var value = String(path || "").replace(/\\/g, "/");
    if (/^[a-z]:\//i.test(value)) {
        var parts = value.substr(3).split("/");
        for (var i=0; i<parts.length; i++) parts[i] = encodeURIComponent(parts[i]);
        value = "file:///" + value.charAt(0) + "|/" + parts.join("/");
    }
    return normalizeDocumentURI(value);
}

var compileRuntimeState = {phase:"bootstrap", projectURI:"", targetURI:"", token:"", identityVerified:false, enteredHost:false};
var hostGuardArmed = false;

// Each JSFL command may receive a new JS context. The caller verifies the real
// process image, creation time and session before selecting this editor's ledger.
function getHostState(projectURI, epoch) {
    if (!/^[1-9]\d*-[1-9]\d*-\d+$/.test(epoch)) throw new Error("Invalid editor identity");
    // Prefer the machine-global host ledger under CS6 Commands/cf7-hosts so worktrees
    // share the real ownership of the single Flash.exe process. Fall back to the
    // legacy per-project directory only when an isolated test fixture uses it.
    var globalDirectory = fl.configURI + "Commands/cf7-hosts/" + epoch;
    var localDirectory = projectURI + "/tmp/flash-toolchain/hosts/" + epoch;
    var directory = FLfile.exists(globalDirectory) ? globalDirectory : (FLfile.exists(localDirectory) ? localDirectory : "");
    if (!directory) throw new Error("Missing editor identity");
    var cold = String(FLfile.read(directory + "/cold.owner") || "");
    var lease = String(FLfile.read(directory + "/exclusive.owner") || "");
    if ((cold && !/^[0-9a-f]{32}$/.test(cold)) || (lease && !/^[0-9a-f]{32}$/.test(lease)))
        throw new Error("Malformed editor ownership");
    return {project:projectURI, directory:directory, coldToken:cold, lease:lease};
}
function recordHostFact(state, name, value) {
    var path = state.directory + "/" + name;
    if (FLfile.exists(path)) {
        if (FLfile.read(path) !== value) throw new Error("Conflicting editor record: " + name);
    } else if (!FLfile.write(path, value) || FLfile.read(path) !== value) {
        throw new Error("Could not record editor ownership: " + name);
    }
}
function recordDocumentOwnership(state, docId, uri) {
    var path = state.directory + "/document-" + docId + ".uri";
    if (!FLfile.write(path, uri) || FLfile.read(path) !== uri) {
        throw new Error("Could not record opened document ownership");
    }
}
function ownsDocument(state, doc) {
    var uri = normalizeDocumentURI(doc.pathURI);
    return typeof doc.id == "number" && !!uri && FLfile.read(state.directory + "/document-" + doc.id + ".uri") === uri;
}
function closeOwnedDocument(state, doc) {
    requireCleanDocument(state, doc);
    var record = state.directory + "/document-" + doc.id + ".uri";
    fl.closeDocument(doc, true);
    if (!FLfile.remove(record)) throw new Error("Could not retire closed document ownership");
}
function hasExclusiveLease(state, projectURI) {
    return state.lease && !FLfile.exists(state.directory + "/tainted") && !FLfile.exists(projectURI + "/scripts/testhost_foreign_document.marker") &&
        FLfile.read(projectURI + "/scripts/testhost_ownership.marker") === state.lease + "\nexclusive=true";
}
function hasAutomationHost(state, projectURI) {
    var taintURI = projectURI + "/scripts/testhost_foreign_document.marker";
    if (FLfile.exists(state.directory + "/tainted") || FLfile.exists(taintURI)) return false;
    if (hasExclusiveLease(state, projectURI)) return true;
    return !!(state.coldToken && !state.lease && !FLfile.exists(state.directory + "/shared-player"));
}
function recordForeignDocument(state, uri) {
    if (!state.lease && !state.coldToken) return;
    recordHostFact(state, "tainted", "true");
    var lease = String(FLfile.read(state.directory + "/exclusive.owner") || "");
    if (lease) {
        FLfile.write(state.project + "/scripts/testhost_ownership.marker", lease + "\nexclusive=false");
        FLfile.write(state.project + "/scripts/testhost_foreign_document.marker", lease + "\nforeign=" + uri);
    }
}
function requireCleanDocument(state, doc) {
    if (!ownsDocument(state, doc) || !doc.canRevert || doc.canRevert() !== false || /\*$/.test(doc.name)) {
        recordForeignDocument(state, normalizeDocumentURI(doc.pathURI));
        throw new Error("DOCUMENT_CONFLICT: save or close the opened document in CS6: " + doc.name);
    }
}
function assertHostDocuments(state) {
    if (FLfile.exists(state.directory + "/tainted")) throw new Error("TAINTED_HOST");
    for (var i = 0; i < fl.documents.length; i++) requireCleanDocument(state, fl.documents[i]);
}
function armHostGuard(state, projectURI) {
    if (hostGuardArmed) return;
    hostGuardArmed = true;
    function check() {
        var opening = String(FLfile.read(state.directory + "/opening") || "").split("\n");
        var activeProject = opening.length >= 3 && opening[2] ? opening[2] : projectURI;
        var gate = String(FLfile.read(activeProject + "/scripts/compile_state_uncertain.marker") || "");
        for (var i = 0; i < fl.documents.length; i++) {
            var doc = fl.documents[i], uri = normalizeDocumentURI(doc.pathURI);
            if ((opening.length == 2 || opening.length == 3) && /^[0-9a-f]{32}$/.test(opening[0]) && opening[1] === uri &&
                gate.indexOf(" | token=" + opening[0] + " | ") >= 0) continue;
            if (!ownsDocument(state, doc) || !doc.canRevert || doc.canRevert() !== false || /\*$/.test(doc.name)) {
                recordForeignDocument(state, uri);
                return;
            }
        }
    }
    fl.addEventListener("documentNew", check);
    fl.addEventListener("documentOpened", check);
    fl.addEventListener("documentChanged", check);
}

function describeJsflError(error) {
	var parts = [];
	try {
		if (error && error.name) parts.push(String(error.name));
		if (error && error.message) parts.push(String(error.message));
		if (error && error.lineNumber) parts.push("line=" + error.lineNumber);
		if (error && error.fileName) parts.push("file=" + error.fileName);
	} catch (detailError) {}
	if (parts.length == 0) {
		try { parts.push(String(error)); } catch (stringError) { parts.push("unknown JSFL error"); }
	}
	return parts.join(" | ");
}

function writeFatalCompileError(error) {
	var projectURI = compileRuntimeState.projectURI;

	var message = "[compile] FATAL phase=" + compileRuntimeState.phase +
		" target=" + compileRuntimeState.targetURI +
		" error=" + describeJsflError(error);
	try { fl.trace(message); } catch (traceError) {}

	if (projectURI && compileRuntimeState.token) {
		// Write the terminal marker before auxiliary Output Panel export so a
		// second failure cannot degrade into a PowerShell timeout.
		try { FLfile.write(projectURI + "/scripts/publish_error.marker", (compileRuntimeState.enteredHost || !compileRuntimeState.identityVerified ? "unknown" : "rejected") + "\n" + compileRuntimeState.token + "\n" + message); } catch (markerError) {}
		try { fl.outputPanel.save(projectURI + "/scripts/compile_output.txt"); } catch (saveError) {}
	}
}

function containsOnly32KCompilerErrors(text) {
	var lines = String(text || "").split(/\r?\n/);
	var errorCount = -1;
	var warningCount = -1;
	var diagnosticCount = 0;
	var sawSummary = false;
	for (var i = 0; i < lines.length; i++) {
		var line = lines[i];
		if (/^\s*$/.test(line)) continue;
		var summary = /^\s*(\d+)\s+[^,\r\n]+,\s*(\d+)\s+[^,\r\n]+\s*$/.exec(line);
		if (summary) {
			if (sawSummary) return false;
			errorCount = parseInt(summary[1], 10);
			warningCount = parseInt(summary[2], 10);
			sawSummary = true;
		} else {
			// Conservative contract: one exported line per error, every line itself
			// names the 32K branch diagnostic, and no text follows the summary.
			if (sawSummary || line.indexOf("32K") < 0) return false;
			diagnosticCount++;
		}
	}
	// 多行/上下文格式无法证明一一对应时不重试；人工检查首轮完整诊断。
	return sawSummary && errorCount > 0 && warningCount == 0 &&
		diagnosticCount == errorCount;
}

function main() {
	if (typeof cf7CompileBinding == "undefined" || cf7CompileBinding.protocol !== 2) {
		fl.trace("[compile] Incompatible loader; configure the current CS6 binding.");
		return;
	}
	var projectURI = cf7CompileBinding.projectURI;
	compileRuntimeState.projectURI = projectURI;
	var state;
	// 同一事务入口的播放器控制分支，不碰编译 cfg、面板或源文档。
	var playerControlCfg = projectURI + "/scripts/testplayer_control.cfg";
	if (FLfile.exists(playerControlCfg)) {
		var control = String(FLfile.read(playerControlCfg) || "");
		var request = /^(probe_compile_host|stop_test_players|inspect_owned_test_host|quit_owned_test_host|clear_owned_test_output)\n([0-9a-f]{32})\n([1-9]\d*-[1-9]\d*-\d+)(?:\n(cold))?$/.exec(control);
		if (!request || (request[4] && request[1] != "probe_compile_host")) throw "Invalid test player control request";
		var receiptURI = projectURI + "/scripts/testplayer_control.receipt";
		try {
            state = getHostState(projectURI, request[3]);
            if (request[1] == "probe_compile_host") {
                var coldClaimed = false;
                if (request[4] == "cold" && fl.documents.length == 0 && !state.lease
                        && !FLfile.exists(state.directory + "/tainted")
                        && !FLfile.exists(state.directory + "/shared-player")) {
                    if (!state.coldToken) {
                        state.coldToken = request[2];
                        recordHostFact(state, "cold.owner", request[2]);
                        armHostGuard(state, projectURI);
                    }
                    coldClaimed = true;
                }
                var probeReply = request[2] + "\nprobe=ready\nhost=" + request[3] + "\ndocuments=" + fl.documents.length;
                if (coldClaimed) probeReply += "\ncold_claimed=true";
                FLfile.write(receiptURI, probeReply);
                return;
            }
            if (!FLfile.remove(playerControlCfg)) throw "Could not consume player control instruction";
            var ownedOperation = request[1] != "stop_test_players";
            var ownershipURI = projectURI + "/scripts/testhost_ownership.marker";
            var taintURI = projectURI + "/scripts/testhost_foreign_document.marker";
            if (request[1] == "inspect_owned_test_host") {
                if (fl.documents.length || state.lease || FLfile.exists(state.directory + "/tainted") || FLfile.exists(ownershipURI) || FLfile.exists(taintURI))
                    throw "Foreign or unsaved document blocks owned test host operation";
                state.lease = request[2];
                recordHostFact(state, "exclusive.owner", state.lease);
                armHostGuard(state, projectURI);
                if (!FLfile.write(ownershipURI, state.lease + "\nexclusive=true")) throw "Host lease write failed";
            } else {
                var automationOwned = hasAutomationHost(state, projectURI);
                if (!automationOwned) throw "Host ownership unavailable";
                assertHostDocuments(state);
            }
			if (request[1] == "clear_owned_test_output") {
				if (fl.documents.length != 1 || normalizeDocumentURI(fl.documents[0].pathURI) != normalizeDocumentURI(projectURI + "/scripts/TestLoader/TestLoader.xfl"))
                    throw "Output clear requires its single TestLoader document";
				var clearOwnerURI = projectURI + "/scripts/testhost_ownership.marker";
				if (!FLfile.exists(clearOwnerURI) || !/^[0-9a-f]{32}\nexclusive=true$/.test(String(FLfile.read(clearOwnerURI))) ||
					FLfile.exists(projectURI + "/scripts/testhost_foreign_document.marker")) throw "Output clear requires an untainted owned test host";
				fl.outputPanel.clear();
			}
			var closedPlayers = (request[1] == "stop_test_players" || request[1] == "quit_owned_test_host") &&
                hasAutomationHost(state, projectURI) ? fl.closeAllPlayerDocuments() : false;
            if ((request[1] == "stop_test_players" || request[1] == "quit_owned_test_host") && FLfile.exists(state.directory + "/owned-player")) {
                FLfile.remove(state.directory + "/owned-player");
            }
			var exitRequested = false;
			if (request[1] == "quit_owned_test_host") {
				// 与目标重开相同：CS6 的 active document close 必须先返回宿主。
				// 第一轮只关本轮拥有的测试文档；第二轮空编辑器才请求退出。
				exitRequested = fl.documents.length == 0;
				if (!exitRequested) {
					for (var closeOwnedIndex = fl.documents.length - 1; closeOwnedIndex >= 0; closeOwnedIndex--) {
					closeOwnedDocument(state, fl.documents[closeOwnedIndex]);
					}
				}
			}
			var receipt = request[2] + "\nclosed=" + String(closedPlayers) + "\ndocuments=" + fl.documents.length;
			for (var controlDocIndex = 0; controlDocIndex < fl.documents.length; controlDocIndex++) {
				receipt += "\n" + canonicalizeDocumentURI(fl.documents[controlDocIndex].pathURI);
			}
			if (ownedOperation) receipt += "\nowned=true";
			if (request[1] == "clear_owned_test_output") receipt += "\noutput_cleared=true";
			if (request[1] == "quit_owned_test_host") receipt += "\nexit_requested=" + String(exitRequested);
			FLfile.write(receiptURI, receipt);
			if (exitRequested) fl.quit(true);
		} catch (controlError) {
			FLfile.write(receiptURI, request[2] + "\nERROR\n" + describeJsflError(controlError));
		}
		return;
	}
	var doneMarker = projectURI + "/scripts/publish_done.marker";
	var errorMarker = projectURI + "/scripts/publish_error.marker";
	var reopenMarker = projectURI + "/scripts/compile_reopen.marker";
	var outputLog = projectURI + "/scripts/compile_output.txt";
	var compilerErrorsLog = projectURI + "/scripts/compiler_errors.txt";

    var targetCfg = projectURI + "/scripts/compile_target.cfg";
    var modeCfg = projectURI + "/scripts/compile_mode.cfg";
    var quitCfg = projectURI + "/scripts/compile_quit_after_publish.cfg";
    if (!FLfile.exists(targetCfg)) { fl.trace("[compile] No explicit pending target."); return; }
    var gate = String(FLfile.read(projectURI + "/scripts/compile_state_uncertain.marker") || "");
    var token = / \| token=([0-9a-f]{32}) \| /.exec(gate);
    if (!token) { fl.trace("[compile] Missing request identity."); return; }
    compileRuntimeState.token = token[1];
    var targetURI = String(FLfile.read(targetCfg) || "");
    var fields = String(FLfile.read(modeCfg) || "").split(/\r?\n/);
    var epoch = fields.pop();
    if ((fields.length != 5 && fields.length != 7) || fields[1] !== token[1] || !/^(test|publish)$/.test(fields[0]) ||
        !/^(cold|shared)$/.test(fields[2]) || fields[3] !== targetURI) throw new Error("Invalid compile request identity");
    compileRuntimeState.identityVerified = true;
    state = getHostState(projectURI, epoch);
    var compileMode = fields[0], quitAfterPublish = FLfile.exists(quitCfg);
    var nativeCheck = fields.length == 7 ? fields[5] : "", nativeSpec = null;
    if (fields.length == 7) {
        if (compileMode != "publish" || !/^(weapon-animation|ak47-fire-kylin-assets)$/.test(nativeCheck) ||
            !/^[0-9a-f]{32}$/.test(fields[6])) throw new Error("Invalid native check request");
        var rows = String(FLfile.read(projectURI + "/scripts/flash-toolchain/native-checks.tsv") || "").split(/\r?\n/);
        for (var ni=1; ni<rows.length; ni++) {
            var row = rows[ni].split("\t");
            if (row[0] !== nativeCheck) continue;
            if (nativeSpec || row.length !== 6 || normalizeDocumentURI(projectURI + "/" + row[1]) !== normalizeDocumentURI(targetURI) ||
                normalizeDocumentURI(projectURI + "/" + row[2]) !== normalizeDocumentURI(fields[4]) ||
                !/^tmp\/[a-z0-9-]+\/(native\/|publish-)$/.test(row[3]) || !/^[a-z-]+\.(log|txt)$/.test(row[4]))
                throw new Error("Native check target or output mismatch");
            nativeSpec = row;
        }
        if (!nativeSpec) throw new Error("Unregistered native check");
    }
    if (quitAfterPublish && (compileMode != "publish" || FLfile.read(quitCfg) !== token[1]))
        throw new Error("Invalid quit-after-publish identity");
    if (!canonicalizeDocumentURI(targetURI) || !/\.(fla|xfl)$/i.test(targetURI) ||
        !FLfile.exists(targetURI) || typeof FLfile.getAttributes != "function" ||
        String(FLfile.getAttributes(targetURI)).toUpperCase().indexOf("D") >= 0)
        throw new Error("Unsupported or missing target: " + targetURI);
    if (!FLfile.remove(targetCfg) || !FLfile.remove(modeCfg) || (quitAfterPublish && !FLfile.remove(quitCfg)))
        throw new Error("Could not consume explicit compile request");
    if (fields[2] == "cold") {
        if (fl.documents.length) throw new Error("Foreign or unsaved document in newly started host");
        if (!state.coldToken) {
            state.coldToken = token[1];
            recordHostFact(state, "cold.owner", token[1]);
            armHostGuard(state, projectURI);
        }
    }
    if (state.lease && !hasExclusiveLease(state, projectURI)) throw new Error("Host lease changed");
    if (quitAfterPublish) {
        if (!hasAutomationHost(state, projectURI))
            throw new Error("Quit requires an automation-owned editor");
        assertHostDocuments(state);
    }
	var doc;
	if (targetURI) {
		compileRuntimeState.targetURI = targetURI;
		fl.trace("[compile] target cfg: " + targetURI);
        var targetKey = normalizeDocumentURI(targetURI);
        compileRuntimeState.phase = "close_opened_target";
        var closedOpenedTarget = false;
        for (var i = 0; i < fl.documents.length; i++) {
            if (normalizeDocumentURI(fl.documents[i].pathURI) === targetKey) requireCleanDocument(state, fl.documents[i]);
        }
        fl.outputPanel.clear();
        if (fl.compilerErrors && fl.compilerErrors.clear) fl.compilerErrors.clear();
        if (FLfile.exists(compilerErrorsLog)) FLfile.remove(compilerErrorsLog);
        for (var i = fl.documents.length - 1; i >= 0; i--) {
            if (normalizeDocumentURI(fl.documents[i].pathURI) !== targetKey) continue;
            compileRuntimeState.enteredHost = true;
            closeOwnedDocument(state, fl.documents[i]);
            closedOpenedTarget = true;
        }
		if (closedOpenedTarget) {
			// Flash CS6 can abort the whole JSFL host call when the same XFL is
			// closed and immediately reopened in one stack. Ask compile_test.ps1
			// to trigger a second task invocation after this call has returned.
			compileRuntimeState.phase = "request_second_phase_reopen";
			fl.trace("[compile] target closed; request second-phase reopen");
			try { fl.outputPanel.save(outputLog); } catch (reopenOutputError) {}
			if (!FLfile.write(reopenMarker, targetURI + "\n" + compileMode + "\n" + token[1])) throw new Error("Reopen receipt write failed");
			return;
		}
		compileRuntimeState.phase = "open_target_from_disk";
		var targetOpenURI = canonicalizeDocumentURI(targetURI);
		fl.trace("[compile] open target from disk: " + targetOpenURI);
		// openDocument can abort the JSFL host without throwing a catchable
		// exception. Persist the exact URI immediately before crossing that
		// boundary so failure diagnosis never depends on the live Output panel.
		try { fl.outputPanel.save(outputLog); } catch (preOpenOutputError) {}
		compileRuntimeState.enteredHost = true;
		recordHostFact(state, "opening", token[1] + "\n" + targetKey + "\n" + projectURI);
		try {
			doc = fl.openDocument(targetOpenURI);
			if (!doc || typeof doc.id != "number" || normalizeDocumentURI(doc.pathURI) !== targetKey)
				throw new Error("OPENED_DOCUMENT_MISMATCH: expected " + targetURI + ", observed " + (doc ? doc.pathURI : "<none>"));
			recordDocumentOwnership(state, doc.id, targetKey);
		} finally {
			if (!FLfile.remove(state.directory + "/opening")) throw new Error("Could not retire opening intent");
		}
		fl.trace("[compile] opened target result: " + (doc ? doc.pathURI : "null"));
		try { fl.outputPanel.save(outputLog); } catch (openedOutputError) {}
	}

	if (!doc) throw new Error("OPENED_DOCUMENT_MISMATCH");
    var observedDocumentURI = String(doc.pathURI);
    var observedOutputPath = "";

	// 默认 testMovie（TestLoader/显式测试目标需运行产 trace / 刷新 SWF）。
	// compile_mode.cfg == "publish" 时只编译产出 SWF，不拉起全量游戏窗口。
	if (compileMode == "publish") {
		compileRuntimeState.phase = "publish_document";
        if (doc.getSWFPathFromProfile) observedOutputPath = String(doc.getSWFPathFromProfile());
        if (!normalizeDocumentURI(fields[4]) || publishOutputKey(observedOutputPath) !== normalizeDocumentURI(fields[4]))
            throw new Error("PUBLISH_OUTPUT_MISMATCH: expected " + fields[4] + ", observed " + observedOutputPath);
        if (nativeCheck) {
            var run = fields[6];
            var workURI = projectURI + "/" + nativeSpec[3] + run;
            var reportURI = workURI + "/" + nativeSpec[4];
            if (FLfile.exists(reportURI)) throw new Error("Native check report already exists");
            fl.runScript(projectURI + "/tools/" + nativeCheck + "/native_check.jsfl", "verifyForPublish",
                targetURI, workURI + "/native-input.txt", reportURI, run);
            var report = String(FLfile.read(reportURI) || "").replace(/\r/g,"").split("\n");
            if (report[0] !== "RUN " + run || report[report.length-1] !== "COMPLETE") throw new Error("Native check did not complete");
        }
		fl.trace("[compile] publish (no testMovie): " + doc.name);
		try { fl.outputPanel.save(outputLog); } catch (prePublishOutputError) {}
		doc.publish();
	} else {
		// 自动化拥有的干净宿主（冷启动或独占租约，无人工/脏文档）：新测试前自动关闭旧测试播放器，
		// 避免残留播放器重复写 trace 或毒化宿主导致后续无法自动轮换；
		// 非自动化启动（人工打开）或已污染的宿主仍登记 shared-player 并保护已有播放器。
		compileRuntimeState.phase = "close_previous_test_players";
		if (hasAutomationHost(state, projectURI)) {
			assertHostDocuments(state);
			fl.closeAllPlayerDocuments();
			recordHostFact(state, "owned-player", "true");
		} else {
			recordHostFact(state, "shared-player", "true");
		}
		compileRuntimeState.phase = "test_movie";
		fl.trace("[compile] testMovie: " + doc.name);
		try { fl.outputPanel.save(outputLog); } catch (preTestOutputError) {}
		doc.testMovie();
	}
	// 靠近 AS2 单分支 32K 上限的旧大类在部分 ASO 状态下首轮可能失败，
	// 同目标再次编译则稳定通过。只对这一条可识别诊断重试一次；语法/链接等其他错误绝不重试，
	// 第二次仍失败也会原样保存并由 PowerShell fail-closed。
	if (fl.compilerErrors) fl.compilerErrors.save(compilerErrorsLog);
	var firstCompilerErrors = FLfile.exists(compilerErrorsLog) ? FLfile.read(compilerErrorsLog) : "";
	var retryEvidence = "";
	if (containsOnly32KCompilerErrors(firstCompilerErrors)) {
		retryEvidence = "[compile] ASO 32K branch detected; retry same target once\n" +
			"[compile] first 32K compiler diagnostics (preserved before retry):\n" + firstCompilerErrors;
		fl.trace("[compile] ASO 32K branch detected; retry same target once");
		fl.trace("[compile] first 32K compiler diagnostics (preserved before retry):\n" + firstCompilerErrors);
		try { fl.outputPanel.save(outputLog); } catch (retryOutputError) {}
		try {
			if (fl.compilerErrors && fl.compilerErrors.clear) fl.compilerErrors.clear();
		} catch (retryClearError) {
			fl.trace("[compile] WARN: retry compilerErrors.clear failed: " + retryClearError);
		}
		if (FLfile.exists(compilerErrorsLog)) FLfile.remove(compilerErrorsLog);
		if (compileMode == "publish") doc.publish();
		else doc.testMovie();
		if (fl.compilerErrors) fl.compilerErrors.save(compilerErrorsLog);
	}
	// Flash CS6 是 32 位进程；连续批量发布大型 XFL 时，保留每个已发布文档会让
	// 地址空间持续上涨并最终撞墙。publish-only 已经把磁盘 XML 视为 source of
	// truth，因此在诊断落盘后关闭当前目标，不保存 IDE 内存态。testMovie 目标仍
	// 保持打开，方便读取 trace 和继续调试。
	if (compileMode == "publish") {
		compileRuntimeState.phase = "close_published_target";
		fl.trace("[compile] close published target: " + doc.name);
		closeOwnedDocument(state, doc);
	}
	if (quitAfterPublish) {
		assertHostDocuments(state);
		if (FLfile.exists(state.directory + "/owned-player")) {
			fl.closeAllPlayerDocuments();
			FLfile.remove(state.directory + "/owned-player");
		}
		fl.trace("[compile] quit Flash after completed publish");
	}
    fl.trace("[compile] actual document: " + observedDocumentURI);
    if (observedOutputPath) fl.trace("[compile] actual SWF profile: " + observedOutputPath);
	fl.trace("[compile] done");
	fl.outputPanel.save(outputLog);
	// publish/testMovie may clear the Output panel; retain the actual first-pass
	// diagnostics in the final file so consumers cannot mistake a retry for zero.
	if (retryEvidence) {
		var finalOutput = FLfile.exists(outputLog) ? FLfile.read(outputLog) : "";
		if (finalOutput.indexOf("[compile] ASO 32K branch detected") < 0)
			FLfile.write(outputLog, retryEvidence + "\n" + finalOutput);
	}
	if (!FLfile.write(doneMarker, "ok\n" + token[1])) throw new Error("Compile receipt write failed");
	compileRuntimeState.phase = "complete";
	if (quitAfterPublish) {
		fl.quit(true);
	}
}

// 直接执行时（eval 调用）也能工作
try {
	main();
} catch (fatalCompileError) {
	writeFatalCompileError(fatalCompileError);
}
