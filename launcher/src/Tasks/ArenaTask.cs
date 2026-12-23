using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// 竞技场（DEATH MATCH 角斗场）面板 WebView ↔ Flash 双层 callId 桥接。
    /// 与 StageSelectTask / MapTask 同构：
    ///   Web → C#   {type:"panel", panel:"arena", cmd, callId, ...}
    ///   C# → Flash {task:"cmd", action:"arenaSnapshot/arenaEnter", callId:fid, ...}
    ///   Flash → C# {task:"arena_response", callId:fid, success, ...}
    ///   C# → Web   {type:"panel_resp", panel:"arena", cmd, callId, success, ...}
    ///
    /// 注意：普通 close 不走本桥。Web 关闭面板时 WebOverlayForm.HandlePanelMessage 直接
    /// 切 _activePanel = null + ClosePanel()，无需通知 AS2（角斗场进场链尚未触发，
    /// 没有需要清理的状态）。ResolvePanelCloseGameCommand("arena") 也因此返回 null。
    /// 定制赛 custom_result 结算页例外：close 消息携带 returnBase=true 时，Host 会直接
    /// 下发 arenaReturnBase 让 AS2 离开竞技场场景。
    /// </summary>
    public sealed class ArenaTask : IDisposable
    {
        private sealed class PendingRequest
        {
            public string WebCallId;
            public string WebCmd;
            public ArenaAuthoritySession Session;
            public ArenaFrozenPlan Plan;
            public int SnapshotGeneration;
            public bool TimedOut;
            public JObject TrustedFields;
        }

        private readonly Func<bool> _isClientReady;
        private readonly Action<string> _send;
        private readonly ArenaAuthorityCatalog _authorityCatalog;
        private readonly Func<int, int, int> _randomInclusive;
        private readonly Func<bool> _sampleAllowed;
        private ArenaAuthoritySession _authoritySession;
        private string _nativeSessionId;
        private ArenaCalibrationTask _calibrationTask;
        private Action<JObject> _openCustomResultPanel;
        private Action<string> _postToWeb;
        private Action<Action> _invokeOnUI;
        private readonly Dictionary<int, PendingRequest> _pending;
        private readonly Dictionary<int, Timer> _timers;
        private readonly HashSet<string> _customBatchIds;
        private readonly Dictionary<string, string> _customMatchCodes;
        private int _seq;
        private int _snapshotGeneration;
        private int? _enterInFlight;
        private bool _enterUnknown;
        private readonly object _lock = new object();
        private volatile bool _disposed;

        public ArenaTask(XmlSocketServer socket)
            : this(
                delegate { return socket != null && socket.IsClientReady; },
                delegate(string payload) { if (socket != null) socket.Send(payload); },
                null)
        {
        }

        public ArenaTask(XmlSocketServer socket, string projectRoot)
            : this(socket, projectRoot, null)
        {
        }

        internal ArenaTask(XmlSocketServer socket, string projectRoot, Func<int, int, int> randomInclusive,
            Func<bool> sampleAllowed = null)
            : this(
                delegate { return socket != null && socket.IsClientReady; },
                delegate(string payload) { if (socket != null) socket.Send(payload); },
                ArenaAuthorityCatalog.Load(projectRoot), randomInclusive)
        {
            _sampleAllowed = sampleAllowed;
        }

        public ArenaTask(Func<bool> isClientReady, Action<string> send)
            : this(isClientReady, send, null)
        {
        }

        internal ArenaTask(
            Func<bool> isClientReady,
            Action<string> send,
            ArenaAuthorityCatalog authorityCatalog,
            Func<int, int, int> randomInclusive = null)
        {
            _isClientReady = isClientReady ?? delegate { return false; };
            _send = send ?? delegate { };
            _authorityCatalog = authorityCatalog;
            _randomInclusive = randomInclusive;
            _pending = new Dictionary<int, PendingRequest>();
            _timers = new Dictionary<int, Timer>();
            _customBatchIds = new HashSet<string>(StringComparer.Ordinal);
            _customMatchCodes = new Dictionary<string, string>(StringComparer.Ordinal);
        }

        public void SetPostToWeb(Action<string> post) { _postToWeb = post; }
        public void SetInvoker(Action<Action> invoker) { _invokeOnUI = invoker; }
        public void SetCustomResultOpenHandler(Action<JObject> handler) { _openCustomResultPanel = handler; }

        public void SetCalibrationTask(ArenaCalibrationTask task)
        {
            _calibrationTask = task;
            if (_calibrationTask != null)
                _calibrationTask.SetBatchCompletedHandler(OnCalibrationBatchCompleted);
        }

        public void Dispose()
        {
            _disposed = true;
            ClearPending();
            lock (_lock) { foreach (var timer in _timers.Values) timer.Dispose(); _timers.Clear(); _pending.Clear(); }
        }

        public void HandleWebRequest(string cmd, JObject parsed)
        {
            lock (_lock) HandleWebRequestCore(cmd, parsed);
        }

        private void HandleWebRequestCore(string cmd, JObject parsed)
        {
            LogManager.Log("[ArenaTask] HandleWebRequest: cmd=" + cmd);
            string webCallId = parsed.Value<string>("callId");
            if (string.IsNullOrEmpty(webCallId))
            {
                LogManager.Log("[ArenaTask] webCallId is empty");
                return;
            }

            if (cmd == "custom_start" || cmd == "custom_status" || cmd == "custom_abort")
            {
                HandleCustomMatchRequest(cmd, webCallId, parsed);
                return;
            }

            if (cmd == "snapshot" || cmd == "preview" || cmd == "enter")
            {
                lock (_lock)
                {
                    if (_enterInFlight.HasValue)
                    {
                        if (cmd == "enter" && _pending.TryGetValue(_enterInFlight.Value, out PendingRequest inFlight)
                            && inFlight.WebCallId == webCallId) return; // Same operation stays attached to its original terminal reply.
                        RespondError(webCallId, cmd, _enterUnknown ? "arena_enter_unknown" : "arena_enter_pending");
                        return;
                    }
                }
            }

            // Transport loss cannot turn an already-dispatched write into a definite failure.
            // Keep duplicate callIds attached to the original receipt before reporting readiness.
            if (!_isClientReady())
            {
                RespondError(webCallId, cmd, "disconnected");
                return;
            }
            string action;
            JObject trustedFields = null;
            ArenaFrozenPlan requestPlan = null;
            switch (cmd)
            {
                case "snapshot":
                    if (_authorityCatalog == null)
                    {
                        RespondError(webCallId, cmd, "arena_authority_unavailable");
                        return;
                    }
                    RetireReadRequests(null);
                    _authoritySession = null;
                    _snapshotGeneration++;
                    action = "arenaSnapshot";
                    break;
                case "preview":
                    action = "arenaRollPreview";
                    if (!TryBuildPreviewFields(parsed, out trustedFields, out requestPlan, out string previewError))
                    {
                        RespondError(webCallId, cmd, previewError);
                        return;
                    }
                    RetireReadRequests(requestPlan.Card.Id);
                    if (!requestPlan.Selection.NeedsNativePreview)
                    {
                        PostResponse(webCallId, cmd, requestPlan.ToPreview());
                        return;
                    }
                    break;
                case "equip_tooltip":
                    action = "arenaEquipTooltip";
                    break;
                case "enter":
                    action = "arenaEnter";
                    if (!TryBuildEnterFields(parsed, out trustedFields, out requestPlan, out string enterError))
                    {
                        RespondError(webCallId, cmd, enterError);
                        return;
                    }
                    break;
                default:
                    RespondError(webCallId, cmd, "unsupported_cmd");
                    return;
            }

            int fid;
            lock (_lock)
            {
                fid = ++_seq;
                _pending[fid] = new PendingRequest
                {
                    WebCallId = webCallId,
                    WebCmd = cmd,
                    Session = _authoritySession,
                    Plan = requestPlan,
                    SnapshotGeneration = _snapshotGeneration,
                    TrustedFields = trustedFields == null ? null : (JObject)trustedFields.DeepClone()
                };
                if (cmd == "enter")
                {
                    _enterInFlight = fid;
                    _enterUnknown = false;
                    if (requestPlan != null) requestPlan.Consumed = true;
                }
            }

            var timer = new Timer(_ => HandleTimeout(fid), null, 10000, Timeout.Infinite);

            lock (_lock) { _timers[fid] = timer; }

            // P5：preview/enter 只复制上面由 C# 权威目录重建的字段；客户端经济与 expr 永不透传。
            // snapshot/equip_tooltip 仍走通用安全信封（它们不含写入经济）。
            var flashMsg = PanelBridge.BuildFlashCommand(action, fid, trustedFields ?? parsed);

            string flashJson = flashMsg.ToString(Formatting.None);
            // Never log canonical rosters, hidden opponents, inventory or whole request payloads.
            var diagnostic = new JObject();
            foreach (string key in new[] { "action", "callId", "authorityId", "authorityMode", "authoritySourceDigest",
                "deposit", "reward", "calibratedRosterId", "generation", "bloodEligible" })
                if (flashMsg[key] != null) diagnostic[key] = flashMsg[key].DeepClone();
            if (flashMsg.Value<string>("authorityMode") != "hidden")
            {
                if (flashMsg["expr"] != null) diagnostic["expr"] = flashMsg["expr"].DeepClone();
                if (requestPlan != null)
                {
                    diagnostic["source"] = requestPlan.Selection.Source;
                    diagnostic["entityCount"] = requestPlan.Selection.Roster?.Count ?? requestPlan.Card.OpponentCount;
                }
            }
            if (cmd == "enter") diagnostic["concurrentLimit"] = 12;
            LogManager.Log("[ArenaTask] -> Flash: " + diagnostic.ToString(Formatting.None));
            try { _send(flashJson + "\0"); }
            catch (Exception)
            {
                // Transport failure may follow delivery. Keep the exact enter pending record.
                if (cmd == "enter") { lock (_lock) _enterUnknown = true; RespondError(webCallId, cmd, "arena_enter_unknown"); }
                else
                {
                    lock (_lock) { _pending.Remove(fid); if (_timers.Remove(fid, out Timer failedTimer)) failedTimer.Dispose(); }
                    RespondError(webCallId, cmd, "disconnected");
                }
            }
        }

        internal void HandleTimeout(int fid)
        {
            if (_disposed) return;
            PendingRequest entry;
            lock (_lock)
            {
                if (!_pending.TryGetValue(fid, out entry)) return;
                entry.TimedOut = true;
                if (entry.WebCmd == "enter") _enterUnknown = true;
                else _pending.Remove(fid);
                if (_timers.Remove(fid, out Timer expired)) expired.Dispose();
                RespondError(entry.WebCallId, entry.WebCmd, entry.WebCmd == "enter" ? "arena_enter_unknown" : "timeout");
            }
        }

        private void RetireReadRequests(string cardId)
        {
            var retired = new List<PendingRequest>();
            lock (_lock)
            {
                foreach (int fid in _pending.Where(pair =>
                    (cardId == null && (pair.Value.WebCmd == "snapshot" || pair.Value.WebCmd == "preview"))
                    || (pair.Value.WebCmd == "preview" && pair.Value.Plan?.Card.Id == cardId)).Select(pair => pair.Key).ToArray())
                {
                    retired.Add(_pending[fid]); _pending.Remove(fid);
                    if (_timers.Remove(fid, out Timer timer)) timer.Dispose();
                }
            }
            foreach (PendingRequest request in retired) RespondError(request.WebCallId, request.WebCmd, "stale_preview");
        }

        private bool TryBuildPreviewFields(JObject parsed, out JObject fields, out ArenaFrozenPlan plan, out string error)
        {
            fields = null;
            plan = null;
            if (!TryResolveCard(parsed, out ArenaAuthorityCard card, out error)) return false;
            if ((card.Mode == "standard" || card.Mode == "hidden")
                && (!TryReadGeneration(parsed["cardIndex"], out int cardIndex) || cardIndex != card.PreviewIndex))
            { error = "stale_authority"; return false; }
            if (!TryReadGeneration(parsed["generation"], out int generation))
            { error = "stale_arena_plan"; return false; }
            if (!_authoritySession.TryCreatePlan(card, generation, out plan, out error)) return false;
            fields = new JObject { ["cardIndex"] = card.PreviewIndex, ["calibratedRosterId"] = plan.Id,
                ["generation"] = plan.Generation };
            card.WriteAuthorityFields(fields);
            fields["authoritySourceDigest"] = _authoritySession.SourceDigest;
            fields["arenaSessionId"] = _nativeSessionId;
            return true;
        }

        private static bool TryReadGeneration(JToken token, out int generation)
        {
            generation = -1;
            if (token?.Type != JTokenType.Integer) return false;
            long value;
            try { value = token.Value<long>(); } catch (Exception) { return false; }
            if (value < 0 || value > int.MaxValue) return false;
            generation = (int)value;
            return true;
        }

        private bool TryBuildEnterFields(JObject parsed, out JObject fields, out ArenaFrozenPlan plan, out string error)
        {
            fields = null;
            plan = null;
            error = null;
            if (_authoritySession == null)
            {
                error = "authority_snapshot_required";
                return false;
            }

            string requestedMode = parsed["mode"]?.Type == JTokenType.String ? parsed.Value<string>("mode") : string.Empty;
            if (requestedMode == "custom_pve")
            {
                if (parsed["formation"] != null && parsed["formation"].Type != JTokenType.Null)
                {
                    error = "invalid_formation";
                    return false;
                }
                if (!_authoritySession.TrySanitizeRoster(
                        parsed["roster"], null, true, out JArray customRoster, out error))
                {
                    return false;
                }
                if (customRoster == null || customRoster.Count == 0)
                {
                    error = "roster_required";
                    return false;
                }
                fields = new JObject
                {
                    ["mode"] = "custom_pve",
                    ["authorityId"] = "custom-pve",
                    ["authorityMode"] = "custom_pve",
                    ["authoritySourceDigest"] = _authoritySession.SourceDigest,
                    ["arenaSessionId"] = _nativeSessionId,
                    ["levelMin"] = 1,
                    ["levelMax"] = 1,
                    ["opponentCount"] = 1,
                    ["economyMultiplier"] = 1,
                    ["benchLevel"] = 1,
                    ["expr"] = "#0@1-1%1",
                    ["deposit"] = 0,
                    ["reward"] = 0,
                    ["bloodEligible"] = false,
                    ["roster"] = customRoster,
                    ["difficulty"] = ReadDifficulty(parsed)
                };
                return true;
            }

            if (!TryResolveCard(parsed, out ArenaAuthorityCard card, out error)) return false;
            // The automatic wire carries a reference, never an alternative roster or quotation.
            string[] forbidden = { "roster", "expr", "deposit", "reward", "pool", "Parameters", "parameters",
                "faction", "baseCount", "baseLevelMin", "baseLevelMax", "maxWaves", "opponentCount", "economyMultiplier",
                "bloodEligible" };
            if (forbidden.Any(key => parsed[key] != null && parsed[key].Type != JTokenType.Null))
            { error = "automatic_roster_override"; return false; }
            if (parsed["calibratedRosterId"]?.Type != JTokenType.String
                || !TryReadGeneration(parsed["generation"], out int generation))
            { error = "automatic_roster_required"; return false; }
            if (!_authoritySession.TryResolvePlan(parsed.Value<string>("calibratedRosterId"), generation, card, out plan, out error)) return false;
            if ((card.Mode == "standard" || card.Mode == "hidden")
                && (!TryReadGeneration(parsed["cardIndex"], out int cardIndex) || cardIndex != card.PreviewIndex))
            { error = "stale_authority"; return false; }
            JArray roster = plan.Selection.Roster;
            if (!TrySanitizeFormation(parsed["formation"], card, out JArray formation, out error))
            {
                return false;
            }

            fields = new JObject
            {
                ["cardIndex"] = card.Mode == "standard" || card.Mode == "hidden"
                    ? card.PreviewIndex
                    : ReadNonNegativeIndex(parsed["cardIndex"]),
                ["difficulty"] = ReadDifficulty(parsed)
            };
            card.WriteAuthorityFields(fields);
            fields["authoritySourceDigest"] = _authoritySession.SourceDigest;
            fields["arenaSessionId"] = _nativeSessionId;
            fields["calibratedRosterId"] = plan.Id;
            fields["generation"] = plan.Generation;
            fields["bloodEligible"] = _authoritySession.GrantsBloodVictory(card);
            if (roster != null) fields["roster"] = roster.DeepClone();
            if (formation != null)
            {
                int rosterCount = plan.Selection.Opponents?.Count ?? card.OpponentCount;
                if (formation.OfType<JObject>().Any(slot => slot.Value<int>("oppIndex") >= Math.Min(12, rosterCount)))
                { error = "invalid_formation"; return false; }
                fields["formation"] = formation;
            }
            if (card.Mode == "escalation")
            {
                fields["mode"] = "escalation";
                fields["faction"] = card.Faction;
                fields["baseCount"] = card.OpponentCount;
                fields["baseLevelMin"] = card.LevelMin;
                fields["baseLevelMax"] = card.LevelMax;
                fields["maxWaves"] = card.MaxWaves;
                fields["pool"] = card.Pool.DeepClone();
            }
            return true;
        }

        private bool TryResolveCard(JObject parsed, out ArenaAuthorityCard card, out string error)
        {
            card = null;
            if (_authoritySession == null)
            {
                error = "authority_snapshot_required";
                return false;
            }
            JToken token = parsed["cardId"];
            if (token?.Type != JTokenType.String
                    || !_authoritySession.TryGetCard(token.Value<string>(), out card))
            {
                error = "stale_authority";
                return false;
            }
            if (!_authoritySession.IsBloodCardUnlocked(card))
            {
                error = "blood_tier_locked";
                return false;
            }
            error = null;
            return true;
        }

        private static int ReadNonNegativeIndex(JToken token)
        {
            return token?.Type == JTokenType.Integer && token.Value<long>() >= 0
                    && token.Value<long>() <= 10000
                ? token.Value<int>()
                : 0;
        }

        private static string ReadDifficulty(JObject parsed)
        {
            JToken token = parsed["difficulty"];
            if (token?.Type != JTokenType.String) return string.Empty;
            string value = token.Value<string>() ?? string.Empty;
            return value.Length <= 64 ? value : string.Empty;
        }

        private static bool TrySanitizeFormation(
            JToken token,
            ArenaAuthorityCard card,
            out JArray formation,
            out string error)
        {
            formation = null;
            error = null;
            if (token == null || token.Type == JTokenType.Null)
            {
                return true;
            }
            if (card == null || card.Mode != "standard")
            {
                error = "invalid_formation";
                return false;
            }
            if (token is not JArray arr || arr.Count == 0 || arr.Count > 12)
            {
                error = "invalid_formation";
                return false;
            }
            var seen = new HashSet<int>();
            var clean = new JArray();
            foreach (JToken entry in arr)
            {
                if (entry is not JObject obj || obj.Count != 3)
                {
                    error = "invalid_formation";
                    return false;
                }
                JToken idxToken = obj["oppIndex"];
                if (idxToken?.Type != JTokenType.Integer)
                {
                    error = "invalid_formation";
                    return false;
                }
                long idxLong = idxToken.Value<long>();
                if (idxLong < 0 || idxLong >= 12 || !seen.Add((int)idxLong))
                {
                    error = "invalid_formation";
                    return false;
                }
                if (!TryReadNormalizedCoord(obj["nx"], out double nx)
                    || !TryReadNormalizedCoord(obj["ny"], out double ny))
                {
                    error = "invalid_formation";
                    return false;
                }
                clean.Add(new JObject
                {
                    ["oppIndex"] = (int)idxLong,
                    ["nx"] = nx,
                    ["ny"] = ny
                });
            }
            formation = clean;
            return true;
        }

        private static bool TryReadNormalizedCoord(JToken token, out double value)
        {
            value = 0;
            if (token == null || (token.Type != JTokenType.Integer && token.Type != JTokenType.Float))
            {
                return false;
            }
            double raw = token.Value<double>();
            if (double.IsNaN(raw) || double.IsInfinity(raw) || raw < 0.0 || raw > 1.0)
            {
                return false;
            }
            value = Math.Round(raw, 4, MidpointRounding.AwayFromZero);
            return true;
        }

        private void HandleCustomMatchRequest(string cmd, string webCallId, JObject parsed)
        {
            if (_calibrationTask == null)
            {
                RespondError(webCallId, cmd, "calibration_task_unavailable");
                return;
            }

            JObject control = new JObject();
            if (cmd == "custom_start")
            {
                control["action"] = "startSingle";
                CopyIfPresent(parsed, control, "batchId");
                CopyIfPresent(parsed, control, "matchCode");
                CopyIfPresent(parsed, control, "repeat");
                CopyIfPresent(parsed, control, "timeoutFrames");
                CopyIfPresent(parsed, control, "spawnDistance");
                CopyIfPresent(parsed, control, "blueFormation");
                CopyIfPresent(parsed, control, "redFormation");
                CopyIfPresent(parsed, control, "formationSpacing");
                if (parsed["calibrationCase"] != null)
                    control["calibrationCase"] = parsed["calibrationCase"].DeepClone();
            }
            else if (cmd == "custom_status")
            {
                control["action"] = "status";
            }
            else
            {
                control["action"] = "abort";
                CopyIfPresent(parsed, control, "batchId");
            }

            JObject result;
            Action startWorker = null;
            if (cmd == "custom_start")
            {
                string matchCode = parsed.Value<string>("matchCode") ?? "";
                result = _calibrationTask.StartSingleDeferred(control, delegate(JObject started)
                {
                    string batchId = started != null ? started.Value<string>("batchId") : null;
                    RegisterCustomBatch(batchId, matchCode);
                }, out startWorker);
            }
            else
            {
                result = JObject.Parse(_calibrationTask.HandleControl(control));
            }

            if (cmd == "custom_start" && result.Value<bool?>("success") != false)
            {
                result["closePanel"] = true;
            }

            result["type"] = "panel_resp";
            result["panel"] = "arena";
            result["cmd"] = cmd;
            result["callId"] = webCallId;
            try
            {
                PostToWeb(result.ToString(Formatting.None));
            }
            finally
            {
                if (startWorker != null)
                    startWorker();
            }
        }

        private void RegisterCustomBatch(string batchId, string matchCode)
        {
            if (string.IsNullOrEmpty(batchId))
                return;

            lock (_lock)
            {
                _customBatchIds.Add(batchId);
                _customMatchCodes[batchId] = matchCode ?? "";
            }
        }

        private void OnCalibrationBatchCompleted(JObject status)
        {
            string batchId = status != null ? status.Value<string>("batchId") : null;
            bool shouldOpen = false;
            string matchCode = null;
            if (!string.IsNullOrEmpty(batchId))
            {
                lock (_lock)
                {
                    shouldOpen = _customBatchIds.Remove(batchId);
                    if (_customMatchCodes.TryGetValue(batchId, out matchCode))
                        _customMatchCodes.Remove(batchId);
                }
            }
            if (!shouldOpen)
                return;

            JObject initData = BuildCustomResultInitData(status, matchCode);
            Action<JObject> opener = _openCustomResultPanel;
            if (opener == null)
                return;

            Action open = delegate { opener(initData); };
            if (_invokeOnUI != null)
                _invokeOnUI(open);
            else
                open();
        }

        private static JObject BuildCustomResultInitData(JObject status, string matchCode)
        {
            JObject initData = new JObject();
            initData["mode"] = "custom_result";
            initData["source"] = "arena_custom_match_result";
            initData["debug"] = false;
            if (!string.IsNullOrEmpty(matchCode))
                initData["matchCode"] = matchCode;
            if (status == null)
                return initData;

            CopyIfPresent(status, initData, "state");
            CopyIfPresent(status, initData, "batchId");
            CopyIfPresent(status, initData, "resultPath");
            CopyIfPresent(status, initData, "manifestPath");
            CopyIfPresent(status, initData, "frozenManifestPath");
            CopyIfPresent(status, initData, "totalRuns");
            CopyIfPresent(status, initData, "completedRuns");
            CopyIfPresent(status, initData, "lastError");
            if (status["lastResult"] != null && status["lastResult"].Type != JTokenType.Null)
                initData["lastResult"] = status["lastResult"].DeepClone();
            return initData;
        }

        private static void CopyIfPresent(JObject source, JObject target, string fieldName)
        {
            if (source[fieldName] != null)
                target[fieldName] = source[fieldName].DeepClone();
        }

        internal CF7Launcher.Tooltips.TooltipResponseOwner ResolveTooltipOwner(int fid)
        {
            PendingRequest entry;
            lock (_lock)
                if (!_pending.TryGetValue(fid, out entry)) return CF7Launcher.Tooltips.TooltipResponseOwner.NoPending;
            if (entry.WebCmd != "equip_tooltip") return null;
            return CF7Launcher.Tooltips.TooltipResponseOwner.Create("arena", "arena", null,
                entry.WebCallId, fid, null,
                () => { lock (_lock) return _pending.TryGetValue(fid, out var current) && ReferenceEquals(current, entry); },
                () =>
                {
                    lock (_lock)
                    {
                        if (!_pending.TryGetValue(fid, out var current) || !ReferenceEquals(current, entry)) return;
                        _pending.Remove(fid);
                        if (_timers.TryGetValue(fid, out var timer)) { timer.Dispose(); _timers.Remove(fid); }
                    }
                    RespondError(entry.WebCallId, entry.WebCmd, "stale_state");
                });
        }

        public void HandleFlashResponse(JObject msg, Action<string> respond)
        {
            lock (_lock) HandleFlashResponseCore(msg, respond);
        }

        private void HandleFlashResponseCore(JObject msg, Action<string> respond)
        {
            LogManager.Log("[ArenaTask] <- Flash response received");
            int fid;
            string invalidReason;
            if (!TryReadBackendCallId(msg, out fid, out invalidReason))
            {
                int pendingCount;
                lock (_lock) { pendingCount = _pending.Count; }
                LogManager.Log("event=arena_response_dropped"
                    + " reason=" + invalidReason
                    + " pending_count=" + pendingCount);
                respond(null);
                return;
            }
            PendingRequest entry;
            int unmatchedPendingCount = 0;
            lock (_lock)
            {
                if (!_pending.TryGetValue(fid, out entry))
                {
                    unmatchedPendingCount = _pending.Count;
                }
                else
                {
                    if (entry.WebCmd == "enter" && !IsTerminalEnterResponse(msg, entry.TrustedFields))
                    {
                        _enterUnknown = true;
                        RespondError(entry.WebCallId, entry.WebCmd, "arena_enter_unknown");
                        respond(null);
                        return;
                    }
                    _pending.Remove(fid);
                    if (entry.WebCmd == "enter" && _enterInFlight == fid)
                    { _enterInFlight = null; _enterUnknown = false; }
                    Timer t;
                    if (_timers.TryGetValue(fid, out t))
                    {
                        t.Dispose();
                        _timers.Remove(fid);
                    }
                }
            }

            if (entry == null)
            {
                LogManager.Log("event=arena_response_dropped"
                    + " reason=unknown_backend_call_id"
                    + " backend_call_id=" + fid
                    + " pending_count=" + unmatchedPendingCount);
                respond(null);
                return;
            }

            if (entry.WebCmd == "snapshot")
            {
                if (entry.SnapshotGeneration != _snapshotGeneration)
                { RespondError(entry.WebCallId, entry.WebCmd, "stale_authority"); respond(null); return; }
                if (!TryAttachAuthoritySnapshot(msg, out string authorityError))
                {
                    _authoritySession = null;
                    msg["success"] = false;
                    msg["error"] = authorityError;
                    msg.Remove("snapshot");
                }
            }

            if (entry.WebCmd == "preview")
            {
                if (!ReferenceEquals(entry.Session, _authoritySession) || !_authoritySession.IsCurrentPlan(entry.Plan))
                { RespondError(entry.WebCallId, entry.WebCmd, "stale_preview"); respond(null); return; }
                if (msg["success"]?.Type != JTokenType.Boolean)
                { RespondError(entry.WebCallId, entry.WebCmd, "invalid_preview"); respond(null); return; }
                if (msg.Value<bool>("success"))
                {
                    if (msg.Value<string>("calibratedRosterId") != entry.Plan.Id
                        || !JToken.DeepEquals(msg["generation"], entry.TrustedFields["generation"])
                        || !JToken.DeepEquals(msg["arenaSessionId"], entry.TrustedFields["arenaSessionId"])
                        || msg["opponents"] is not JArray opponents || opponents.Count != entry.Plan.Card.OpponentCount)
                    { RespondError(entry.WebCallId, entry.WebCmd, "invalid_preview"); respond(null); return; }
                    entry.Plan.Selection.Opponents = (JArray)opponents.DeepClone();
                    entry.Plan.Ready = true;
                    msg = entry.Plan.ToPreview();
                }
            }
            msg.Remove("task");
            msg["type"] = "panel_resp";
            msg["panel"] = "arena";
            msg["cmd"] = entry.WebCmd;
            msg["callId"] = entry.WebCallId;

            string json = msg.ToString(Formatting.None);
            PostToWeb(json);
            respond(null);
        }

        private static bool IsTerminalEnterResponse(JObject response, JObject trusted)
        {
            if (response["success"]?.Type != JTokenType.Boolean || response.Value<bool?>("requiresReconcile") == true) return false;
            if (response.Value<bool>("success") == false)
                return response["error"]?.Type == JTokenType.String && !string.IsNullOrWhiteSpace(response.Value<string>("error"));
            if (response.Value<bool?>("closePanel") != true || trusted == null) return false;
            foreach (string field in new[] { "expr", "deposit", "reward", "arenaSessionId", "calibratedRosterId", "generation" })
                if (!JToken.DeepEquals(response[field], trusted[field])) return false;
            return true;
        }

        private static bool TryReadBackendCallId(
            JObject msg, out int backendCallId, out string reason)
        {
            backendCallId = 0;
            reason = "missing_backend_call_id";
            JToken token = msg != null ? msg["callId"] : null;
            if (token == null || token.Type == JTokenType.Null) return false;
            reason = "invalid_backend_call_id";
            if (token.Type != JTokenType.Integer) return false;
            long value;
            try { value = token.Value<long>(); }
            catch (Exception) { return false; }
            if (value <= 0 || value > int.MaxValue) return false;
            backendCallId = (int)value;
            reason = null;
            return true;
        }

        private bool TryAttachAuthoritySnapshot(JObject msg, out string error)
        {
            error = "invalid_authority_snapshot";
            if (_authorityCatalog == null || msg["success"]?.Type != JTokenType.Boolean || msg.Value<bool>("success") != true
                    || msg["snapshot"] is not JObject snapshot)
            {
                return false;
            }
            JToken levelToken = snapshot["playerLevel"];
            JToken enemiesToken = snapshot["knownEnemies"];
            JToken bloodWinsToken = snapshot["bloodWins"];
            if ((levelToken?.Type != JTokenType.Integer && levelToken?.Type != JTokenType.Float)
                    || enemiesToken is not JArray enemies
                    || enemies.Any(token => token.Type != JTokenType.String)
                    || bloodWinsToken?.Type != JTokenType.Integer
                    || bloodWinsToken.Value<long>() < 0
                    || bloodWinsToken.Value<long>() > int.MaxValue)
            {
                return false;
            }
            double levelNumber = levelToken.Value<double>();
            if (double.IsNaN(levelNumber) || double.IsInfinity(levelNumber)
                    || levelNumber < 1 || levelNumber > int.MaxValue)
            {
                return false;
            }
            string nativeSession = snapshot.Value<string>("arenaSessionId");
            if (string.IsNullOrWhiteSpace(nativeSession) || nativeSession.Length > 128) return false;
            _nativeSessionId = nativeSession;
            _authoritySession = _authorityCatalog.CreateSession(
                checked((int)Math.Floor(levelNumber)),
                enemies.Values<string>(),
                _sampleAllowed == null || _sampleAllowed() ? _randomInclusive : null,
                bloodWinsToken.Value<int>());
            snapshot["arenaAuthority"] = _authoritySession.ToSnapshot();
            error = null;
            return true;
        }

        public void ClearPending()
        {
            lock (_lock)
            {
                foreach (int fid in _pending.Where(pair => pair.Value.WebCmd != "enter").Select(pair => pair.Key).ToArray())
                {
                    _pending.Remove(fid);
                    if (_timers.Remove(fid, out Timer timer)) timer.Dispose();
                }
                _snapshotGeneration++;
                _authoritySession = null;
                _nativeSessionId = null;
                // An unresolved write is not retired by closing/reopening the projection or reconnecting.
            }
        }

        private void PostResponse(string webCallId, string cmd, JObject resp)
        {
            resp["type"] = "panel_resp"; resp["panel"] = "arena"; resp["cmd"] = cmd; resp["callId"] = webCallId;
            PostToWeb(resp.ToString(Formatting.None));
        }

        private void RespondError(string webCallId, string cmd, string error)
        {
            LogManager.Log("event=arena_rejected layer=host phase=" + cmd + " reason=" + error);
            var resp = new JObject();
            if (error == "arena_enter_unknown") resp["requiresReconcile"] = true;
            resp["type"] = "panel_resp";
            resp["panel"] = "arena";
            resp["cmd"] = cmd;
            resp["callId"] = webCallId;
            resp["success"] = false;
            resp["error"] = error;
            PostToWeb(resp.ToString(Formatting.None));
        }

        private void PostToWeb(string json)
        {
            if (_invokeOnUI != null)
                _invokeOnUI(delegate { if (_postToWeb != null) _postToWeb(json); });
            else if (_postToWeb != null)
                _postToWeb(json);
        }
    }
}
