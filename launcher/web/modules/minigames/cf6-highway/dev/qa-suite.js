(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwayQA = factory();
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    function ok(detail) { return { pass: true, detail: detail || "" }; }
    function fail(detail) { return { pass: false, detail: detail || "" }; }

    function runFrames(sim, maxFrames, driver) {
        var step = 1 / 120;
        for (var i = 0; i < maxFrames; i += 1) {
            if (driver) driver(sim, i);
            sim.step(step);
            if (sim.state.mode === "win" || sim.state.mode === "wreck") {
                return i + 1;
            }
        }
        return maxFrames;
    }

    function h1_keybindingMapping(Sim, Keys) {
        var def = Keys.buildBindings();
        if (def.labels.up !== "W" || def.labels.fire !== "J" || def.labels.boost !== "K") {
            return fail("default labels mismatch: " + JSON.stringify(def.labels));
        }
        var custom = Keys.buildBindings({ up: 73, down: 75, left: 74, right: 76, fire: 90, boost: 88 });
        if (custom.labels.up !== "I" || custom.labels.fire !== "Z" || custom.labels.boost !== "X") {
            return fail("custom labels mismatch: " + JSON.stringify(custom.labels));
        }
        // Custom fire=Z / boost=X must not inherit conflicting fallback on J/K (now used by left/down!).
        var held = new Set(["KeyJ"]);
        if (!custom.isActionHeld("left", held)) return fail("KeyJ should map to custom left");
        if (custom.isActionHeld("fire", held)) return fail("KeyJ leaked into fire fallback");
        var heldBoost = new Set(["KeyK"]);
        if (!custom.isActionHeld("down", heldBoost)) return fail("KeyK should map to custom down");
        if (custom.isActionHeld("boost", heldBoost)) return fail("KeyK leaked into boost fallback");
        return ok("default + custom non-conflicting key bindings verified");
    }

    function h2_productionPaceLocked(Sim) {
        var sim = Sim.createSim({ productionMode: true });
        sim.state.cfg.pace = 170; // Attempt override
        sim.begin(0);
        if (sim.effectivePace() !== Sim.PRODUCTION_PACE) {
            return fail("production mode allowed effectivePace drift: " + sim.effectivePace());
        }
        sim.step(1 / 120);
        if (sim.effectivePace() !== Sim.PRODUCTION_PACE) {
            return fail("production mode effectivePace drifted on step: " + sim.effectivePace());
        }
        return ok("production effectivePace locked at " + Sim.PRODUCTION_PACE + "%");
    }

    function h3_holdJKClearsWithRealThreat(Sim) {
        var sim = Sim.createSim({ productionMode: true });
        sim.begin(0);
        var frames = runFrames(sim, 120 * 45, function (s, f) {
            s.setInput({ dx: 0, dz: 0, fire: true, boost: true });
            if (f % 18 === 0) s.triggerBoostPress(0.14);
        });
        var st = sim.state;
        if (st.mode !== "win") return fail("hold-JK did not win: mode=" + st.mode + " stage=" + st.stage + " hp=" + st.hero.hp);
        if (st.run.retries !== 0) return fail("hold-JK unexpectedly needed retries: " + st.run.retries);
        if (st.hero.hp >= 100 || st.run.perfect) {
            return fail("hold-JK took zero damage (dash i-frame exploit regressed): hp=" + st.hero.hp);
        }
        if (st.hero.hp < 40) return fail("hold-JK lost too much HP for fair baseline clear: hp=" + st.hero.hp);
        return ok("win in " + (frames / 120).toFixed(2) + "s, hp=" + st.hero.hp + ", damage=" + st.run.damage + ", grade=" + sim.grade());
    }

    function h4_wreckAndFreeRetryPreservesElapsed(Sim) {
        var sim = Sim.createSim({ productionMode: true });
        sim.begin(0);
        runFrames(sim, 120 * 3, function (s) { s.setInput({ dx: 0, dz: 0, fire: false, boost: false }); });
        var beforeElapsed = sim.state.run.elapsed;
        var beforeCheckpointScore = sim.state.checkpoint.score;
        sim.state.run.score += 4200;
        sim.damage(100, "测试毁车", true);
        runFrames(sim, 120 * 3, function (s) { s.setInput({ dx: 0, dz: 0, fire: false, boost: false }); });
        if (sim.state.mode !== "wreck") return fail("fatal damage did not enter wreck mode (mode=" + sim.state.mode + ")");
        sim.retry();
        if (sim.state.mode !== "play") return fail("retry did not resume play");
        if (sim.state.hero.hp !== 100) return fail("retry did not restore full 100 durability");
        if (sim.state.run.retries !== 1) return fail("retry count not incremented");
        if (sim.state.run.score !== beforeCheckpointScore) return fail("retry did not roll back segment score: " + sim.state.run.score + " vs " + beforeCheckpointScore);
        if (Math.abs(sim.state.run.elapsed - beforeElapsed) > 0.02) {
            return fail("retry reset elapsed time: " + sim.state.run.elapsed + " vs " + beforeElapsed);
        }
        return ok("free retry restored 100 HP, rolled back segment score, preserved elapsed=" + beforeElapsed.toFixed(2) + "s");
    }

    function h5_bossShieldAndGrenadePiercePassiveDash(Sim) {
        var sim = Sim.createSim({ productionMode: true });
        sim.begin(1); // Boss stage
        sim.state.hero.dash = 0.25;
        sim.state.hero.recover = 0;
        sim.state.hero.hp = 100;
        sim.damage(14, "手雷直击", true);
        if (sim.state.hero.hp >= 100) {
            return fail("pierceDash blast was negated by passive dash");
        }
        var hpAfterBlast = sim.state.hero.hp;
        // Post-hit recover i-frames must still protect against instant double-hit.
        sim.damage(14, "手雷直击", true);
        if (sim.state.hero.hp !== hpAfterBlast) {
            return fail("recover i-frames failed to prevent multi-hit");
        }
        return ok("pierceDash dealt " + (100 - hpAfterBlast) + " dmg while preserving recover i-frames");
    }

    function h6_stage3FinaleLanesStaggered(Sim) {
        var sim = Sim.createSim({ productionMode: false });
        sim.begin(2);
        var minObservedDz = Infinity;
        var maxSimultaneous = 0;
        runFrames(sim, 120 * 6, function (s) {
            s.setInput({ dx: 0, dz: 0, fire: false, boost: false });
            var shields = s.state.enemies.filter(function (e) { return !e.dead && e.kind === 2; });
            if (shields.length >= 2) {
                if (shields.length > maxSimultaneous) maxSimultaneous = shields.length;
                shields.sort(function (a, b) { return a.z - b.z; });
                for (var i = 1; i < shields.length; i += 1) {
                    if (Math.abs(shields[i].x - shields[i - 1].x) < 120) {
                        var dz = Math.abs(shields[i].z - shields[i - 1].z);
                        if (dz < minObservedDz) minObservedDz = dz;
                    }
                }
            }
        });
        if (maxSimultaneous < 5) return fail("expected 5-lane shield breach formation, saw " + maxSimultaneous);
        if (minObservedDz < 60) return fail("shield formation collapsed vertically: minDz=" + minObservedDz);
        return ok("stage 3 breach verified (peak " + maxSimultaneous + " shields, minDz=" + (isFinite(minObservedDz) ? Math.round(minObservedDz) : "sep") + ")");
    }

    function h7_activePlayReachesHighGrade(Sim) {
        var sim = Sim.createSim({ productionMode: true });
        sim.begin(0);
        // Active weaving + intercept driver: chases mines and stays clear of boss grenade blasts
        runFrames(sim, 120 * 45, function (s, f) {
            var st = s.state;
            var dz = 0;
            var dx = 0;
            var targetZ = 560;
            if (st.stage === 1 && st.scene.tank && !st.scene.tank.dead) {
                targetZ = st.scene.tank.z > 590 ? 450 : 680;
                if (st.mines.length > 0 && st.mines[0].live) {
                    targetZ = st.mines[0].z;
                    if (s.canCatch(st.mines[0])) s.triggerFirePress(0.12);
                }
            } else if (st.enemies.length > 0) {
                var foe = null;
                for (var k = 0; k < st.enemies.length; k += 1) {
                    if (!st.enemies[k].dead && st.enemies[k].x > st.hero.x - 40) { foe = st.enemies[k]; break; }
                }
                if (foe) targetZ = foe.z;
            }
            if (st.hero.z < targetZ - 14) dz = 1;
            else if (st.hero.z > targetZ + 14) dz = -1;
            if (st.stage === 2) dx = 1;
            s.setInput({ dx: dx, dz: dz, fire: true, boost: f % 24 < 6 });
            if (f % 24 === 0) s.triggerBoostPress(0.14);
        });
        if (sim.state.mode !== "win") return fail("active driver did not finish: mode=" + sim.state.mode);
        if (sim.state.run.score < 32000) return fail("active driver score unexpectedly low: " + sim.state.run.score);
        return ok("active run score=" + sim.state.run.score + ", grade=" + sim.grade() + ", cuts=" + sim.state.run.cuts + ", intercepts=" + sim.state.run.intercepts);
    }

    function h8_manifestAssetsExist(Sim, Keys, manifest, paths) {
        if (!manifest || !paths || !paths.fs) return ok("skipped disk check outside Node");
        var fs = paths.fs;
        var path = paths.path;
        var missing = [];
        var checkFile = function (p) { if (!fs.existsSync(p)) missing.push(p); };
        checkFile(path.join(paths.assetsDir, manifest.panelImage));
        var localArt = manifest.localArt || [];
        for (var i = 0; i < localArt.length; i += 1) {
            checkFile(path.join(paths.assetsDir, "art", localArt[i] + ".webp"));
        }
        var dressup = manifest.dressupArt || {};
        var dKeys = Object.keys(dressup);
        for (var d = 0; d < dKeys.length; d += 1) {
            checkFile(path.join(paths.dressupDir, decodeURIComponent(dressup[dKeys[d]])));
        }
        var sfx = manifest.sfx || {};
        var sKeys = Object.keys(sfx);
        for (var s = 0; s < sKeys.length; s += 1) {
            checkFile(path.join(paths.assetsDir, sfx[sKeys[s]]));
        }
        if (missing.length > 0) return fail("missing " + missing.length + " assets, first: " + missing[0]);
        return ok("all " + (1 + localArt.length + dKeys.length + sKeys.length) + " manifest assets verified on disk");
    }

    var SUITE = [
        { id: "h1", title: "AS2 键位映射与非冲突回退", run: h1_keybindingMapping },
        { id: "h2", title: "生产模式车速倍率锁定 146%", run: h2_productionPaceLocked },
        { id: "h3", title: "按住 JK 0 重试通关且受真实威胁", run: h3_holdJKClearsWithRealThreat },
        { id: "h4", title: "车毁免费重试保留耗时并回退本段分", run: h4_wreckAndFreeRetryPreservesElapsed },
        { id: "h5", title: "Boss 手雷穿透冲刺无敌并保留受击保护", run: h5_bossShieldAndGrenadePiercePassiveDash },
        { id: "h6", title: "阶段 3 破门盾墙分层防叠柱", run: h6_stage3FinaleLanesStaggered },
        { id: "h7", title: "主动切线与截雷完整通关评分", run: h7_activePlayReachesHighGrade },
        { id: "h8", title: "Manifest 图集/皮肤/音效落盘完整", run: h8_manifestAssetsExist }
    ];

    function runOne(Sim, Keys, manifest, paths, id) {
        for (var i = 0; i < SUITE.length; i += 1) {
            if (SUITE[i].id !== id) continue;
            var started = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
            var outcome;
            try {
                outcome = SUITE[i].run(Sim, Keys, manifest, paths);
            } catch (err) {
                outcome = fail("threw: " + (err && err.message ? err.message : String(err)));
            }
            var ended = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
            outcome.id = SUITE[i].id;
            outcome.title = SUITE[i].title;
            outcome.durationMs = Math.round((ended - started) * 100) / 100;
            return outcome;
        }
        return fail("unknown case: " + id);
    }

    function runAll(Sim, Keys, manifest, paths) {
        var results = [];
        var passed = 0;
        var failed = 0;
        for (var i = 0; i < SUITE.length; i += 1) {
            var r = runOne(Sim, Keys, manifest, paths, SUITE[i].id);
            results.push(r);
            if (r.pass) passed += 1;
            else failed += 1;
        }
        return { results: results, passed: passed, failed: failed, total: results.length };
    }

    return {
        SUITE: SUITE,
        runOne: runOne,
        runAll: runAll
    };
});
