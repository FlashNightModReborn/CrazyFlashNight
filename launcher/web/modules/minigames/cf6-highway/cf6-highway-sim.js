(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwaySim = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var W = 1440;
    var H = 810;
    var PI = Math.PI;
    var TAU = 2 * PI;
    var Z0 = 417;
    var Z1 = 750;
    var CAR_GROWTH = 1.46;
    var CAR_SCALE = 0.354 * CAR_GROWTH;
    var CRUISE_SPEED = 952 * CAR_GROWTH;
    var NITRO_SPEED = 1557 * CAR_GROWTH;
    var ROAD_END = 24650;
    var GATE_DIST = 8580;
    var CHAIN_TIME = 2.32;
    var DOOR_GAP = 119;
    var PRODUCTION_PACE = 146;
    var SIZING = Object.freeze({ guard: 1.54, foot: 1.39, shield: 1.3, crew: 0.79, gunner: 1.23 });
    var SEGMENTS = ['河岸突围', '装甲追击', '冲破封锁'];

    var abs = Math.abs;
    var min = Math.min;
    var max = Math.max;
    var sin = Math.sin;
    var cos = Math.cos;
    var round = Math.round;
    var floor = Math.floor;

    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function mix(a, b, f) { return a + (b - a) * f; }
    function damp(a, b, k, t) { return mix(a, b, 1 - Math.exp(-k * t)); }
    function progress(n, a, b) { return clamp((n - a) / (b - a), 0, 1); }
    function smooth(t) { return t * t * (3 - 2 * t); }
    function rng(s) {
        return function () {
            s = (Math.imul(1664525, s) + 1013904223) >>> 0;
            return s / 4294967296;
        };
    }
    function randomRange(l, h) { return l + (h - l) * Math.random(); }

    function depth(z) { return 0.965 + (z - Z0) * 0.00021; }
    function playerSize(p) { return CAR_SCALE * depth(p.z); }
    function bumper(p) { return 471 * playerSize(p); }
    function bodyWidth(p) { return 986 * playerSize(p); }
    function armorGap(e, p) { return e.x - e.w * 0.463 - p.x - bumper(p); }
    function steerAngle(p) { return (p.pose || 0) * 0.091 + (p.flick || 0) * 0.098 + (p.tail || 0) * 0.027; }
    function pitchAngle(p) {
        return clamp(
            -(p.lean || 0) * 0.041 +
            (p.recoil || 0) * 0.009 +
            (p.squash || 0) * 0.023 -
            (p.thrust || 0) * 0.021 +
            (p.brake || 0) * 0.021,
            -0.059,
            0.059
        );
    }
    function mount(p, u, v, chassis) {
        var s = playerSize(p);
        var a = steerAngle(p);
        if (chassis) {
            var t = pitchAngle(p);
            var x = u - 499;
            var y = v - 274;
            u = 499 + x * cos(t) - y * sin(t);
            v = 274 + x * sin(t) + y * cos(t) + (p.squash || 0) * 7 + 2 * abs(p.tail || 0);
        }
        var dx = (u - 518) * s * (1 - 0.016 * (p.squash || 0));
        var dy = (v - 356) * s * (1 + 0.022 * (p.squash || 0));
        return { x: p.x + dx * cos(a) - dy * sin(a), y: p.z + dx * sin(a) + dy * cos(a) };
    }
    function infantrySize(e) {
        return depth(e.z) * (e.guard ? 1.04 * SIZING.guard : e.kind === 2 ? 1.23 * SIZING.shield : 1.145 * SIZING.foot);
    }
    function railZ(d) { return d > 0 ? Z1 : Z0; }

    var NOOP_FX = {
        body: function () {}, steel: function () {}, box: function () {}, gate: function () {},
        link: function () {}, grind: function () {}, skid: function () {}, pass: function () {},
        byRoad: function () {}, shoot: function () {}, ping: function () {}, blast: function () {},
        hit: function () {}, rival: function () {}, warn: function () {}, slice: function () {},
        slam: function () {}, change: function () {}, boost: function () {}, go: function () {},
        click: function () {}
    };

    function createSim(options) {
        options = options || {};
        var productionMode = options.productionMode === true;
        var fx = options.fx || NOOP_FX;
        var onModeChange = typeof options.onModeChange === 'function' ? options.onModeChange : function () {};
        var poseResolver = typeof options.groundPose === 'function' ? options.groundPose : function () { return 'suit0'; };
        var muzzleResolver = typeof options.sentryMuzzle === 'function'
            ? options.sentryMuzzle
            : function (e) { return { x: e.x - 70, y: e.z - 111 }; };
        var throwPinResolver = typeof options.throwPin === 'function'
            ? options.throwPin
            : function (e) { return { x: e.x - 147 * (e.w / 371), y: e.z - 207 * (e.w / 371) }; };

        var cfg = {
            pace: PRODUCTION_PACE,
            frame: 38,
            steer: 1,
            motion: options.reducedMotion ? 0 : 1,
            drift: 0.03,
            auto: false,
            shake: !options.reducedMotion
        };

        var st = {
            cfg: cfg,
            productionMode: productionMode,
            mode: 'loading',
            clock: 0,
            drive: 0,
            freeze: 0,
            shake: 0,
            hurt: 0,
            burst: 0,
            flash: 0,
            stage: 0,
            run: null,
            hero: null,
            scene: null,
            cam: null,
            enemies: [],
            shots: [],
            incoming: [],
            mines: [],
            road: [],
            particles: [],
            banners: [],
            wrecks: [],
            pieces: [],
            marks: [],
            strikes: [],
            streams: { due: [], rounds: [], brass: [], glints: [], hot: 0, serial: 0 },
            checkpoint: null,
            point: null,
            trigger: false,
            boostPress: 0,
            firePress: 0
        };

        var inputState = { dx: 0, dz: 0, fire: false, boost: false };
        var dice = rng(83);

        function effectivePace() {
            return productionMode ? PRODUCTION_PACE : clamp(cfg.pace, 100, 170);
        }

        function setMode(next) {
            var before = st.mode;
            st.mode = next;
            if (next !== 'play') clearInput();
            onModeChange(next, before);
        }

        function clearInput() {
            inputState.dx = 0;
            inputState.dz = 0;
            inputState.fire = false;
            inputState.boost = false;
            st.trigger = false;
            st.point = null;
            st.boostPress = 0;
            st.firePress = 0;
        }

        function freshStats() {
            return {
                score: 0, cuts: 0, sweeps: 0, hotTime: 0, blows: 0, sides: 0, pins: 0,
                grindTime: 0, wreckHits: 0, wreckRows: 0, kills: 0, smashes: 0, chain: 0,
                peak: 0, combo: 0, comboTime: 0, crates: 0, blocks: 0, air: 0, roadHits: 0,
                precise: 0, perfect: false, intercepts: 0, guards: 0, flybys: 0, counterRams: 0,
                shots: 0, hits: 0, damage: 0
            };
        }

        function resetStreams() {
            var s = st.streams;
            s.due.length = s.rounds.length = s.brass.length = s.glints.length = 0;
            s.serial = s.hot = 0;
        }

        function kickGuns(p) {
            var s = st.streams;
            var pattern = [
                [0, false, true], [0.025, true, false], [0.05, true, true],
                [0.075, false, false], [0.101, false, true], [0.124, true, true]
            ];
            for (var i = 0; i < pattern.length; i++) {
                s.due.push({
                    time: st.clock + pattern[i][0],
                    far: pattern[i][1],
                    bright: pattern[i][2],
                    id: ++s.serial
                });
            }
            p.lastVolley = st.clock;
        }

        function capAt(y, x, obstacles) {
            var limit = Infinity;
            for (var i = 0; i < obstacles.length; i++) {
                var q = obstacles[i];
                if (q.dead || (q.kind !== 4 && q.kind !== 2 && q.kind !== 'box') ||
                    abs(q.z - y) > (q.kind === 4 ? 66 : 45) || q.x + q.w * 0.52 < x) continue;
                limit = min(limit, max(x + 4, q.x - 0.458 * q.w));
            }
            var h = st.scene.hulk;
            if (h && !h.peel && abs(h.z - y) < 128) limit = min(limit, max(x + 2, h.x - h.half + 6));
            if (st.stage === 2) limit = min(limit, st.scene.gate);
            return limit;
        }

        function casing(p, far, n) {
            var u = mount(p, far ? 725 : 721, far ? 76 : 174, true);
            var t = 0.23 + 0.04 * (n % 5);
            st.streams.brass.push({
                x: u.x, y: u.y, t: t, max: t,
                vx: -210 - 17 * (n % 7), vy: -138 - 38 * (n % 5),
                a: n * 5, flip: n % 2 ? -1 : 1
            });
        }

        function bulletChip(x, y, n, steel) {
            var s = st.streams;
            if (steel === undefined) steel = true;
            for (var i = 0; i < n; i++) {
                var j = (s.serial * 53 + i * 32) % 41;
                var v = 120 + j * 18;
                var t = 0.056 + 0.004 * (j % 17);
                s.glints.push({ x: x, y: y, vx: -v, vy: (j % 2 ? -1 : 1) * (58 + j * 10), t: t, max: t, steel: steel, id: i });
            }
        }

        function tickStreams(dt, p, firing) {
            var s = st.streams;
            p.farHeat = max(0, (p.farHeat || 0) - dt * 18);
            p.nearHeat = max(0, (p.nearHeat || 0) - dt * 17);
            p.turbine = damp(p.turbine || 0, firing ? 1 : 0, firing ? 16 : 4.7, dt);
            p.rods = (p.rods || 0) + dt * p.turbine * 179;
            s.hot = damp(s.hot, firing ? 1 : 0, firing ? 3.2 : 1.5, dt);
            for (var i = 0; i < s.due.length; i++) {
                var a = s.due[i];
                if (a.time > st.clock || a.sent) continue;
                a.sent = true;
                var u = mount(p, 941, a.far ? 79 : 177, true);
                var n = a.id;
                var v = a.bright ? 2320 + 123 * (n % 3) : 2950 + 126 * (n % 3);
                s.rounds.push({
                    x: u.x, y: u.y + sin(n * 19) * 2.3, origin: u.x,
                    end: st.stage === 1 ? W + 36 : p.x + 735,
                    base: p.z, v: v, vy: sin(n * 37) * 29, t: 0.42,
                    far: a.far, bright: a.bright, id: n
                });
                p[a.far ? 'farHeat' : 'nearHeat'] = a.bright ? 1 : 0.46;
                if (a.bright) casing(p, a.far, n);
            }
            s.due = s.due.filter(function (item) { return !item.sent; });
            p.muzzle = max(p.nearHeat, p.farHeat);
            var obstacles = s.rounds.length && st.road.length ? st.enemies.concat(st.road) : st.enemies;
            for (var r = 0; r < s.rounds.length; r++) {
                var q = s.rounds[r];
                var cap = capAt(q.base, q.x, obstacles);
                q.x += dt * q.v;
                q.y += q.vy * dt;
                q.t -= dt;
                if (q.x > cap) {
                    q.t = 0;
                    if (q.bright) bulletChip(cap, q.y, 3);
                }
            }
            for (var b = 0; b < s.brass.length; b++) {
                var br = s.brass[b];
                br.x += (br.vx - st.scene.roadSpeed * 0.27) * dt;
                br.y += br.vy * dt;
                br.vy += 1590 * dt;
                br.a += dt * 31 * br.flip;
                br.t -= dt;
            }
            for (var g = 0; g < s.glints.length; g++) {
                var gl = s.glints[g];
                gl.x += gl.vx * dt;
                gl.y += gl.vy * dt;
                gl.vy += dt * 876;
                gl.t -= dt;
            }
            s.rounds = s.rounds.filter(function (q) { return q.t > 0 && q.x < q.end; });
            s.brass = s.brass.filter(function (a) { return a.t > 0; }).slice(-28);
            s.glints = s.glints.filter(function (a) { return a.t > 0; }).slice(-64);
        }

        // ── Camera ──
        function resetRig() {
            st.cam = {
                x: st.hero.x + (st.stage === 1 ? 357 : st.stage === 2 ? 423 : 337),
                y: st.stage === 1 ? 387 : st.stage === 2 ? 382 : 411,
                z: st.stage === 1 ? 0.955 : st.stage === 2 ? 0.85 : 1.072,
                tilt: 0, lead: 0, track: st.hero.x, lensV: 0, weight: 0, push: 0, open: 0,
                bank: 0, pan: 0, vx: 0, vy: 0, kx: 0, ky: 0, twist: 0, boost: 0, hold: 0,
                rattle: 0, last: -5, boss: st.stage === 1 ? 1 : 0, after: 0, focus: 0
            };
        }

        function viewPoint(x, y) {
            var c = st.cam;
            var a = cos(c.tilt) * c.z;
            var b = sin(c.tilt) * c.z;
            return { x: 720 + (x - c.x) * a - (y - c.y) * b, y: 405 + (y - c.y) * a + (x - c.x) * b };
        }

        function roadPoint(x, y) {
            var c = st.cam;
            var a = cos(c.tilt) / c.z;
            var b = sin(c.tilt) / c.z;
            return { x: c.x + (x - 720) * a + (y - 405) * b, z: c.y + (y - 405) * a - (x - 720) * b };
        }

        function jolt(size, dir, force) {
            var c = st.cam;
            dir = dir || 0;
            if (!c || !cfg.shake || !cfg.motion || (!force && st.clock - c.last < 0.18)) return;
            c.last = st.clock;
            var n = size * cfg.motion;
            c.vx = clamp(c.vx - n * 45, -1120, 610);
            c.vy = clamp(c.vy + (dir ? dir * 0.66 : -0.46) * n * 42, -780, 780);
            c.twist = clamp(-(dir || 0.37) * n * 0.00057, -0.015, 0.015);
        }

        function fireCamera() {
            if (st.cam.hold <= 0 && st.cam.boost < 0.19) {
                st.cam.boost = 1;
                st.cam.hold = 0.27;
            }
        }

        function frameHit(seconds, force) {
            var c = st.cam;
            c.focus = max(c.focus, seconds);
            c.weight = max(c.weight, force);
            c.open = 0;
        }

        function aimLens(c, target, dt, rate) {
            c.lensV += ((target - c.z) * rate * rate - 2 * rate * c.lensV) * dt;
            c.lensV = clamp(c.lensV, -c.z * 0.92, c.z * 1.23);
            c.z += c.lensV * dt;
        }

        function follow(dt, cameraDt) {
            cameraDt = cameraDt == null ? dt : cameraDt;
            var s = st.scene;
            var p = st.hero;
            var c = st.cam;
            var m = cfg.motion;
            var boss = st.stage === 1;
            var gate = st.stage === 2;
            var tank = s.tank;
            var fast = clamp((s.roadSpeed - CRUISE_SPEED) / 1300, 0, 1);
            var gap = tank ? armorGap(tank, p) : 700;
            var flank = tank ? smooth(progress(-gap, 18, 238)) : 0;
            var rail = tank && tank.onRail ? tank.dir : 0;
            var carry = s.hulk ? 1 - smooth(progress(s.travel, 430, 2240)) : 0;
            var door = gate ? s.gate - (p.x + bumper(p)) : Infinity;
            var smash = gate ? smooth(progress(495 - door, 0, 310)) : 0;

            c.hold = max(0, c.hold - dt);
            c.after = max(0, c.after - dt);
            c.focus = max(0, c.focus - dt);
            c.boss = damp(c.boss, boss ? 1 : 0.82 * carry, 3.6, dt);
            if (!c.focus || gate) c.weight = damp(c.weight, 0, 5.3, dt);
            c.push = damp(c.push, c.weight, c.weight > c.push ? 22 : 5.5, dt);
            var steer = clamp(p.vz / 900, -1, 1);
            c.bank = damp(c.bank, steer, 9, dt);
            c.boost = damp(c.boost, p.dash > 0 ? 0.74 : 0, c.hold > 0 ? 3 : 3.8, dt);
            var punch = p.speedPulse * 74 + p.thrust * 54;
            c.lead = damp(c.lead, punch, punch > c.lead ? 24 : 8, dt);
            c.open = damp(c.open, abs(steer) > 0.35 && c.push < 0.14 ? 1 : 0, 11, dt);
            var near = 1 - smooth(progress(gap, 12, 205));
            var dual = tank ? clamp(tank.x - p.x, 186, 912) : 650;
            var dualMax = 1380 / (dual + bodyWidth(p) * 0.5 + (tank ? tank.w * 0.5 : 230));
            var hot = clamp(p.gear / 3, 0, 1);
            var lens;
            if (gate) {
                var breakLine = smooth(progress(s.travel, 2170, 6170));
                lens = 0.899 + m * (0.098 * breakLine + 0.024 * hot + 0.716 * smash + 0.175 * carry);
            } else if (boss) {
                var tight = 0.952 + (0.093 * near + 0.179 * c.push + 0.016 * hot + 0.097 * flank + (rail ? 0.048 : 0)) * m;
                lens = min(tight, dualMax);
            } else {
                lens = 1.074 + m * (0.196 * c.push + 0.058 * hot - 0.036 * c.open);
            }
            lens *= 1 + (cfg.frame / 38 - 1) * (gate ? 0.68 * (1 - smash) : boss ? 0.72 : 1);
            if (boss && tank) lens = min(lens, dualMax, tank.move === 'escape' ? 1.22 : Infinity);
            aimLens(c, lens, cameraDt, gate ? 18 : c.push > 0.16 && lens > c.z ? 19 : boss ? 11 : 8.7);

            var car = bodyWidth(p) * c.z;
            var advance = clamp((p.x - 420) * 0.22, -52, 78);
            var centre = max(car * 0.5 + 42, 352 + advance - 18 * c.boost) + m * (c.lead - 24 * c.open);
            if (boss) {
                var balance = 720 - (dual - 18) * 0.5 * c.z;
                centre = clamp(balance, car * 0.5 + 30, 504 + 54 * flank) + m * c.lead * 0.4;
            } else if (gate) {
                centre = mix(372 + advance * 0.8 + 24 * c.boost, 466, smash);
            }
            c.track = damp(c.track, p.x, 15, dt);
            c.pan = damp(c.pan, centre - 365, gate ? 11 : 8.5, cameraDt);
            var lag = clamp(p.x - c.track, -32, 52) * m;
            var framing = clamp(365 + c.pan + lag, car * 0.5 + 17, boss ? 595 : 543);
            if (gate && door < 670 && m > 0) {
                var ahead = (s.gate - p.x) * c.z;
                var rlim = (c.gateX == null ? Infinity : c.gateX) - 130 * cameraDt;
                framing = max(car * 0.36, min(framing, rlim - ahead, (c.lastX == null ? framing : c.lastX) + 550 * cameraDt));
                c.gateX = framing + ahead;
            }
            c.lastX = framing;
            c.x = p.x + (720 - framing) / c.z;
            c.tilt = damp(
                c.tilt,
                m * (c.bank * (0.017 + 0.02 * fast) + p.flick * 0.013 + p.dir * p.sling * 0.017
                    - smash * 0.047 - rail * 0.046 - carry * 0.024),
                12,
                dt
            );

            // P1: Boss 战时适当给顶沿留余量，避免装甲车顶炮手在推近压上护栏时头盔出画。
            var base = gate ? mix(569, 626, smash) : boss ? 614 : 592;
            var foot = base + (p.z - 582) * (gate ? 0.62 : boss ? 0.56 : 0.71) + 15 * m * c.bank;
            if (boss && tank) {
                foot += clamp((p.z - tank.z) * 0.36, -52, 52);
                var both = 556 + (p.z - tank.z) * 0.5 * c.z;
                foot = mix(foot, both, flank * 0.86);
            }
            if (gate) foot = mix(foot, 614, smash);
            var height = p.z - (foot - 405) / c.z;
            c.y = damp(c.y, height, gate ? 13 : 9.3, cameraDt);
            var at = viewPoint(p.x, p.z);
            var top = max(433, 200 + car * 0.374);
            var bottom = 732 - abs(steerAngle(p)) * 0.31 * car;
            c.y += (at.y - clamp(at.y, top, bottom)) / c.z;
            if (boss && tank && !tank.dead) {
                // Keep armored gunner head cleanly below HUD ceiling (y >= 112)
                var gunnerTop = viewPoint(tank.x - 105 * (tank.w / 371), tank.z - 315 * (tank.w / 371));
                if (gunnerTop.y < 112) {
                    c.y -= (112 - gunnerTop.y) / c.z;
                }
            }
            c.vx += (-c.kx * 675 - c.vx * 36) * dt;
            c.vy += (-c.ky * 754 - c.vy * 39) * dt;
            c.kx += c.vx * dt;
            c.ky += c.vy * dt;
            c.twist = damp(c.twist, 0, 17, dt);
        }

        // ── Scoring & FX state ──
        function grade() {
            var score = st.run.score;
            var tiers = st.run.start === 2 ? [12200, 9300, 6100]
                : st.run.start === 1 ? [27800, 22600, 16700]
                : [56500, 40500, 24000];
            var n = score >= tiers[0] ? 0 : score >= tiers[1] ? 1 : score >= tiers[2] ? 2 : 3;
            return ['S', 'A', 'B', 'C'][min(3, n + min(st.run.retries, 2))];
        }

        function award(amount, text) {
            st.run.score += amount;
            if (text) {
                st.scene.award = productionMode ? text : (text + '   +' + amount);
                st.scene.callout = 1.32;
            }
        }

        function message(x, z, txt, col, sz) {
            st.banners.push({ x: clamp(x, 96, 1320), z: max(160, z), txt: txt, col: col || '#fff9e8', sz: sz || 23, t: 0.76 });
            if (st.banners.length > 6) st.banners.shift();
        }

        function help(txt, t) {
            st.scene.adviceText = txt;
            st.scene.advice = t == null ? 1.6 : t;
        }

        function sparks(x, y, n, col, spd) {
            col = col || '#ffb12f';
            spd = spd || 1;
            for (var j = 0; j < n; j++) {
                var t = randomRange(0.113, 0.34);
                st.particles.push({
                    x: x, y: y, vx: randomRange(-459, 281) * spd, vy: randomRange(-317, 138) * spd,
                    grav: 681, t: t, max: t, sz: randomRange(1.35, 3.7), col: col
                });
            }
        }

        function puff(x, y, fire, sz) {
            sz = sz || 1;
            var t = randomRange(0.24, 0.56);
            st.particles.push({
                x: x, y: y, vx: randomRange(-235, -80), vy: randomRange(-121, -42),
                grav: -24, t: t, max: t, sz: randomRange(13, 33) * sz,
                col: fire ? '#fc6325' : '#191d29', smoke: true, fire: !!fire
            });
        }

        function explosion(x, y, scale) {
            scale = scale || 1;
            fx.blast();
            sparks(x, y, round(scale * 24), '#ffb13d', 1.45 * scale);
            for (var i = 0; i < 15 * scale; i++) {
                puff(x + randomRange(-42, 42) * scale, y + randomRange(-19, 29) * scale, i % 3 !== 0, scale);
            }
            st.shake = max(st.shake, 7 * scale);
            st.flash = max(st.flash, 0.11 * scale);
            st.particles.push({
                x: x, y: y, vx: -45, vy: -7, grav: 0, t: 0.36, max: 0.36,
                sz: 130 * scale, col: '#ffbb41', blast: true
            });
        }

        function scrap(kind, x, z, h, vx, vz, lift, spin, size) {
            st.pieces.push({
                kind: kind, x: x, z: z, h: h, vx: vx, vz: vz, lift: lift, spin: spin,
                size: size || 1, turn: randomRange(-0.52, 0.52), life: 1.4, bounce: 0
            });
        }

        function impact(x, z, power, steel) {
            power = power || 1;
            var s = st.scene;
            var heavy = st.stage === 2 || steel || st.hero.dash > 0;
            if (s.cool <= 0) {
                if (steel) fx.steel();
                else fx.body(min(st.run.combo, 22));
                s.cool = 0.081;
            }
            if (s.shakeCool <= 0) {
                s.shakeCool = 0.154;
                if (steel) {
                    jolt(st.stage === 2 ? 16 : 11, st.hero.flick);
                    st.freeze = max(st.freeze, st.stage === 2 ? 0.02 : 0.012);
                } else if (heavy && s.chainCount === 3) {
                    jolt(6, st.hero.dir * 0.5);
                }
                st.flash = max(st.flash, steel ? 0.11 : 0.062);
            }
            st.hero.squash = steel ? 1 : 0.53;
            var main = !st.strikes.some(function (a) {
                return a.t > 0.108 && abs(a.x - x) < 156 && abs(a.z - z + 64) < 177;
            });
            if (st.strikes.length < 12) {
                st.strikes.push({
                    x: x, z: z - 64, t: 0.19, size: main ? power : power * 0.58,
                    main: main, rotation: randomRange(-0.45, 0.45), steel: !!steel
                });
            }
            sparks(x, z - 55, steel ? 13 : 8, steel ? '#fff281' : '#ffaf35', 1.28);
        }

        function heatUp(extra) {
            extra = extra == null ? 1 : extra;
            var p = st.hero;
            var s = st.scene;
            var old = p.heat;
            p.heat = min(6, p.heat + extra);
            p.holdHeat = 3.38;
            p.active = 0.49;
            if ((old < 3 && p.heat >= 3) || (old < 5 && p.heat >= 5)) {
                p.shift = 0.28;
                s.gearPop = 0.82;
                fx.change();
                st.cam.after = 0.42;
                if (p.heat >= 5) award(720, '极限超速');
            }
        }

        function slice(e) {
            var s = st.scene;
            var p = st.hero;
            st.run.cuts++;
            s.stageCuts++;
            if (s.sweepWindow <= 0) {
                s.sweepWindow = 0.37;
                s.sweepCount = 0;
                st.run.sweeps++;
                heatUp(1);
                p.sling = 1;
                if (st.stage === 0) {
                    frameHit(0.62, 0.86);
                    st.freeze = max(st.freeze, 0.017);
                }
                fx.slice(p.gear);
                jolt(9 + p.gear, p.dir);
                s.cutFlash = 0.36;
                s.slash = p.dir;
                s.lastCut = st.clock;
            }
            s.sweepCount++;
            e.side = p.dir;
            award(165 + 45 * p.gear);
            if (s.sweepCount === 3) {
                award(520, '切线横扫');
                heatUp(1);
                if (st.stage === 0) frameHit(0.75, 1);
            }
        }

        function tally(e, method) {
            var ram = method === 'bumper';
            var chain = method === 'chain';
            var shield = e.kind === 2;
            st.run.kills++;
            st.scene.kills++;
            if (e.river) st.run.roadHits++;
            if (ram) {
                st.run.smashes++;
                if (st.hero.cut > 0) slice(e);
            }
            if (chain) st.run.chain++;
            if (shield) st.run.blocks++;
            if (e.guard) st.run.guards++;
            if (ram || chain) {
                st.run.combo++;
                st.run.peak = max(st.run.combo, st.run.peak);
                st.run.comboTime = CHAIN_TIME;
                st.scene.comboPop = 0.24;
                var group = st.scene.interval > 0;
                st.scene.chainCount = group ? st.scene.chainCount + 1 : 1;
                st.scene.interval = 0.235;
                if ([5, 10, 20, 30, 40, 50].indexOf(st.run.combo) >= 0) {
                    st.scene.cheer = 0.84;
                    st.scene.cheerNum = st.run.combo;
                    fx.link(st.run.combo);
                    award(st.run.combo * 20);
                }
                if (st.scene.chainCount === 3) award(360, '一撞三飞');
            }
            var score = ram ? 200 : chain ? 145 : 80;
            award(score + (shield ? 90 : 0) + (ram || chain ? min(16, st.run.combo) * 5 : 0));
            if (e.river && st.run.roadHits === 30) award(1500, '击破 30 人');
            if (st.stage !== 2) {
                var p = st.hero;
                p.charge = min(1, p.charge + (ram ? 0.154 : chain ? 0.096 : 0.031));
                if (p.dash > 0 && ram) p.dash = min(1.75, p.dash + 0.085);
            }
        }

        function damage(hp, source, pierceDash) {
            var p = st.hero;
            if (st.stage === 2 || (!pierceDash && p.dash > 0) || p.recover > 0 || st.scene.end) return;
            var actual = pierceDash && p.dash > 0 ? max(1, round(hp * 0.6)) : hp;
            st.run.damage += min(actual, p.hp);
            p.hp = max(0, p.hp - actual);
            p.recover = 0.79;
            st.hurt = 0.57;
            st.shake = 9;
            fx.hit();
            sparks(p.x + 70, p.z - 41, 16);
            message(p.x - 20, p.z - 128, '−' + actual, '#ff8865', 28);
            if (p.hp <= 0) {
                p.dash = 0;
                p.flash = 0;
                p.vx = p.vz = 0;
                p.trail = [];
                explosion(p.x, p.z - 51, 1.46);
                st.scene.end = 1;
                st.scene.cause = source;
                clearInput();
                st.freeze = 0.09;
            }
        }

        function down(e, method, gen) {
            method = method || 'gun';
            gen = gen || 0;
            if (e.dead || st.scene.end || e.kind === 4) return;
            e.dead = true;
            tally(e, method);
            var ram = method === 'bumper';
            var hard = ram || method === 'chain';
            var shield = e.kind === 2;
            var dir = e.side || (abs(e.z - st.hero.z) > 10 ? Math.sign(e.z - st.hero.z) : e.id % 2 ? 1 : -1);
            var q = st.stage === 2 ? 1.24 : e.side ? 1.2 : st.hero.dash > 0 ? 1.08 : 1;
            var v = hard
                ? st.scene.roadSpeed + (gen ? 112 : 310) + dice() * 313 + (e.side ? 179 : 0)
                : 183 + 135 * dice();
            var vz = dir * (e.side ? 225 + dice() * 171 : 100 + 145 * dice()) * (hard ? 1 : 0.45);
            var lift = hard ? (475 + 180 * dice()) * q : 214 + 118 * dice();
            var flyBy = e.guard && e.side && (!st.scene.hulk || st.run.pins > 0) && st.scene.time - st.scene.lastFlyBy > 0.94;
            if (flyBy) {
                st.scene.lastFlyBy = st.scene.time;
                st.run.flybys++;
                fx.pass();
            }
            st.wrecks.push(Object.assign({}, e, {
                hitPose: poseResolver(e),
                flyBy: flyBy,
                exit: e.side > 0 ? 1 : -1,
                age: 0, h: 34, lift: lift, vx: v, vz: vz, gen: gen,
                transmit: hard && gen < 2,
                turn: 0, spin: (e.id % 3 ? 1 : -1) * randomRange(1.6, 4.3) * q,
                bump: hard, bounce: 0
            }));
            if (shield) {
                scrap('shield', e.x - 25, e.z, 85, st.scene.roadSpeed * 0.87 + randomRange(174, 650),
                    -vz * 0.88, randomRange(490, 810), dir * randomRange(7, 14), 0.98);
            }
            if (!e.guard && (hard || e.id % 2)) {
                scrap('rifle', e.x - 54, e.z, 94, randomRange(211, 786),
                    vz * 0.45, randomRange(397, 684), dir * randomRange(7, 14), 0.83);
            }
            if (hard) {
                impact(e.x - 18, e.z, shield ? 1.23 : e.side ? 1.16 : 0.92, shield);
            } else {
                sparks(e.x, e.z - 72, 5);
                if (st.scene.cool <= 0) {
                    fx.ping();
                    st.scene.cool = 0.069;
                }
            }
            // P1: 未切线正面硬撞盾兵时即使处于常规冲刺也会受到轻微刮擦，赋予切线躲避/耐久管理意义，但不威胁保底通关。
            if (shield && ram && !e.side) {
                if (!st.hero.dash) st.hero.grip = 0.23;
                damage(5, '冲击盾墙', true);
            }
            if (st.stage === 2 && hard && shield && !st.scene['row' + e.rank]) {
                st.scene['row' + e.rank] = true;
                st.scene.lines = (st.scene.lines || 0) + 1;
                if (st.scene.lines === 1 || st.scene.lines === 3) {
                    st.scene.flying = {
                        age: 0,
                        x: e.x - 7 * infantrySize(e),
                        z: e.z - 73 * infantrySize(e),
                        dir: st.hero.z > 582 ? -1 : 1
                    };
                }
                st.scene.rumble = 0.31;
                fx.slice(st.scene.lines);
                jolt(16 + st.scene.lines * 3, st.hero.dir || 1, true);
                st.cam.after = 0.39;
            }
            if (st.stage === 2 && hard && shield && !st.scene.entry) {
                st.scene.entry = true;
                st.scene.slow = 0.265;
                st.freeze = 0.039;
                st.scene.rumble = 0.305;
                if (st.scene.manual) award(1000, '主动突破');
            }
        }

        function breakBox(o, method) {
            method = method || 'gun';
            if (o.dead) return;
            o.dead = true;
            st.run.crates++;
            award(method === 'gun' ? 55 : 130);
            if (method === 'bumper') {
                st.hero.charge = min(1, st.hero.charge + 0.102);
                if (!st.hero.dash) st.hero.grip = 0.21;
                impact(o.x, o.z, 0.86);
            }
            if (!st.scene.boxCool || st.scene.boxCool <= 0) {
                fx.box();
                st.scene.boxCool = 0.11;
            }
            sparks(o.x, o.z - 30, 8);
            puff(o.x, o.z - 35, false, 0.82);
            for (var i = 0; i < 9; i++) {
                scrap(i % 4 ? 'wood' : 'brace', o.x + randomRange(-28, 28), o.z,
                    randomRange(20, 84), randomRange(100, 812), randomRange(-180, 180),
                    randomRange(162, 632), randomRange(-14, 14), randomRange(0.55, 1.14));
            }
        }

        // ── Stage spawning ──
        function place(kind, x, z, extra) {
            extra = extra || {};
            var id = ++st.scene.spawn;
            var boss = kind === 4;
            var shield = kind === 2;
            var isGuard = kind === 1 && !extra.armed;
            var hp = boss ? 5000 : shield ? 300 : 30;
            // P1: 碰撞宽度随 V8 视觉放大同步校准（V7 为 62/78，V8 视觉放大 1.30–1.54×）。
            var w = boss ? 481 : shield ? 94 : isGuard ? 86 : 80;
            var e = Object.assign({
                kind: kind, river: !st.stage, id: id, x: x, z: z, base: z,
                hp: hp, max: hp, w: w, age: 0, hit: 0, flash: 0, alert: 0,
                marked: false, dead: false, guard: isGuard,
                walking: kind === 1 && id % 3 === 0,
                sprinting: kind === 1 && st.stage === 0 && id % 4 === 2,
                toss: 0, cycle: 0, throwAt: 1.04, armed: false, scars: [], phase: 0, stun: 0
            }, extra);
            st.enemies.push(e);
            return e;
        }

        function placeBox(x, z) {
            st.road.push({ x: x, z: z, hp: 90, hit: 0, kind: 'box', w: 97 });
        }

        function queue(kind, x, z, flags) {
            st.scene.formation.push({ kind: kind, x: x, z: z, flags: flags || {} });
        }

        function feed() {
            var f = st.scene.formation;
            while (f.length && f[0].x - st.scene.travel < 3230) {
                var q = f.shift();
                if (!q.kind) placeBox(q.x - st.scene.travel, q.z);
                else place(q.kind, q.x - st.scene.travel, q.z, q.flags);
            }
        }

        function buildRoad() {
            var row = function (x) {
                for (var i = 1; i < arguments.length; i++) queue(1, x + (i - 1) * 25, arguments[i]);
            };
            var train = function (x, z, n, pitch, dz) {
                for (var i = 0; i < n; i++) queue(1, x + i * pitch, z + i * dz);
            };
            var crate = function (x, z) { queue(0, x, z); };
            var shield = function (x, z) { queue(2, x, z); };
            train(967, 580, 3, 158, 4);
            row(1830, 440, 542, 641, 733);
            train(2640, 432, 4, 162, 18);
            train(2670, 694, 3, 187, 0);
            crate(3670, 564);
            row(3840, 441, 562, 691);
            crate(4300, 703);
            train(4740, 711, 7, 151, -44);
            for (var j = 0; j < 4; j++) queue(j === 1 ? 2 : 1, 6270 + j * 74, 455 + j * 89, { armed: j === 3 });
            crate(6840, 463);
            crate(6910, 666);
            row(7060, 455, 567, 678);
            train(7780, 429, 6, 162, 16);
            for (j = 0; j < 3; j++) shield(9220 + j * 43, 481 + j * 104);
            row(9580, 427, 536, 682);
            row(9940, 473, 661, 748);
            crate(10640, 489);
            crate(10640, 703);
            crate(10830, 590);
            train(11170, 449, 6, 154, 51);
            row(12470, 428, 527, 631, 728);
            for (j = 0; j < 5; j++) {
                var z = 435 + j * 72;
                queue(j % 2 === 0 ? 2 : 1, 13240 + j * 52, z);
                queue(1, 13690 + j * 42, z);
                if (j % 2 === 1) queue(1, 14140 + j * 50, z);
            }
            st.scene.formation.sort(function (a, b) { return a.x - b.x; });
            var last = -Infinity;
            var start = 0;
            for (var idx = 0; idx < st.scene.formation.length; idx++) {
                var f = st.scene.formation[idx];
                var x = f.x + max(0, f.x - 1160) * 0.295;
                if (x - last > 263) start = x;
                f.x = 680 + (start - 680) * CAR_GROWTH + (x - start) * (start < 1160 ? 1.04 : 1.18);
                last = x;
            }
            feed();
        }

        // ── Boss Duel & Wreck ──
        function setMove(e, move) {
            e.move = move;
            e.timer = 0;
            e.sideLock = false;
            e.clearNose = false;
            e.rail = 0;
            e.onRail = false;
            e.press = 0;
        }

        function refreshChain() {
            st.run.combo++;
            st.run.comboTime = CHAIN_TIME;
            st.run.peak = max(st.run.peak, st.run.combo);
            st.scene.comboPop = 0.24;
        }

        function openDuel() {
            var p = st.hero;
            st.scene.tank = place(4, p.x + 1175, clamp(p.z + 37, Z0, Z1), {
                move: 'brake', timer: 0, dir: -1, angle: 0, press: 0, rail: 0,
                clank: 0, lastClash: -2, contacts: 0, sideLock: false, fast: false,
                w: 469 * depth(p.z)
            });
            st.enemies.unshift(st.enemies.pop());
            if (inputState.boost && p.dash < 1) p.charge = 1;
            fx.rival();
        }

        function unseat(e) {
            if (e.unseated) return;
            e.unseated = true;
            st.wrecks.push({
                kind: 1, guard: false, id: 49, hitPose: 'gren' + (e.toss || 0), ejected: true,
                pilotSize: (e.w / 371) * 0.88 * SIZING.gunner,
                pilotX: 133 - (121 * e.w) / 371 + ((22 * e.w) / 371) * 0.88 * SIZING.gunner,
                pilotY: 192 - (160 * e.w) / 371,
                dead: true, age: 0, x: e.x - 133, z: e.z, h: 192, lift: 479,
                vx: st.scene.roadSpeed * 0.82, vz: -102, turn: -0.3, spin: -6.7, bounce: 0
            });
        }

        function hitTank(e, d, kind) {
            kind = kind || 'gun';
            if (e.dead || st.scene.end) return;
            var bump = kind === 'rear' || kind === 'side';
            var rail = kind === 'rail';
            var canFlip = kind === 'rear' || (rail && e.rail >= 0.32) || kind === 'tap';
            e.hp = max(0, e.hp - d);
            e.hit = rail ? 0.035 : 0.1;
            if (bump) {
                var side = kind === 'side' || e.move === 'press';
                var x = side ? (st.hero.x + e.x) * 0.5 + 42 : e.x - e.w * 0.463;
                var z = side ? max(st.hero.z, e.z) - 22 : st.hero.z;
                st.run.smashes++;
                st.run.blows++;
                refreshChain();
                st.hero.sling = side ? 1 : 0.82;
                st.hero.squash = 1;
                st.hero.charge = min(1, st.hero.charge + 0.56);
                impact(x, z, side ? 1.69 : 1.48, true);
                jolt(side ? 23 : 17, side ? e.dir : 0.48, true);
                frameHit(side ? 0.72 : 0.5, side ? 1 : 0.72);
                st.freeze = side ? 0.051 : 0.036;
                fx.slam();
                e.angle = side ? e.dir * 0.092 : -0.102;
                if (e.stun > 0 && !e.countered) {
                    e.countered = true;
                    st.run.counterRams++;
                    award(540, '截雷反撞');
                }
                if (kind === 'side') {
                    st.run.sides++;
                    st.run.cuts++;
                    heatUp(2);
                    award(940, '并排侧撞');
                } else {
                    award(300);
                }
                st.scene.clash = side ? '侧撞！' : e.contacts === 1 ? '破甲！' : '重撞！';
                st.scene.clashTime = 0.43;
            }
            if (e.scars.length < 38 && e.scars.length < floor((5000 - e.hp) / 105)) {
                e.scars.push([randomRange(13, 198), randomRange(100, 183), randomRange(1.6, 4.7)]);
            }
            var part = e.hp <= 1250 ? 3 : e.hp <= 2500 ? 2 : e.hp <= 3960 ? 1 : 0;
            if (e.hp && part > e.phase) {
                e.phase = part;
                var px = e.x + [-1, -142, -78, 64][part];
                explosion(px, e.z - 111, 0.66);
                fx.steel();
                scrap('armor', px, e.z, 113, 132, 139, 418, 5, 1.22);
                for (var j = 0; j < 8; j++) {
                    scrap('steel', px, e.z, 121, randomRange(-99, 685), randomRange(-151, 232),
                        randomRange(180, 570), randomRange(-11, 9), 0.97);
                }
                if (!rail && kind !== 'side') award(450, ['', '后甲崩裂', '动力舱受损', '车体起火'][part]);
                else award(450);
            }
            if (e.hp > 0 || !canFlip) return;
            e.dead = true;
            e.phase = 3;
            st.scene.kills++;
            st.run.kills++;
            st.run.perfect = st.scene.damageStart === st.run.damage;
            if (st.run.perfect) award(2500, '无伤破甲');
            award(4200);
            jolt(25, e.dir * 0.53, true);
            frameHit(0.35, 1);
            explosion(e.x - 92, e.z - 99, 1.11);
            st.freeze = 0.069;
            st.scene.slow = 0.145;
            for (var i = 0; i < 15; i++) {
                scrap(i % 5 ? 'steel' : 'armor', e.x + randomRange(-154, 154), e.z, 103,
                    randomRange(22, 921), randomRange(-279, 250), randomRange(178, 777),
                    randomRange(-9, 9), randomRange(0.64, 1.1));
            }
            scrap('wheel', e.x - 67, e.z, 62, 1069, 112, 607, 12, 1.3);
        }

        function flank(e) {
            setMove(e, 'flank');
            var p = st.hero;
            e.dir = p.z < 565 ? 1 : p.z > 602 ? -1 : e.contacts > 1 ? -e.dir : -1;
            e.lane = clamp(p.z + e.dir * 174, Z0 + 17, Z1 - 17);
            e.fast = false;
        }

        function contact(e, side, active) {
            if (e.age - e.lastClash < 0.46) return;
            var p = st.hero;
            var gas = inputState.boost || p.dash > 0;
            var push = gas || active || e.stun > 0;
            e.lastClash = e.age;
            e.contacts++;
            if (!push) damage(14, '遭装甲车撞击', false);
            var d = active ? 1040 : side ? 805 : 1040;
            if (!push) d = 130;
            if (e.stun > 0 && !e.countered) d += 225;
            if (side) {
                setMove(e, 'press');
                e.fast = active;
                e.press = active ? 0.33 : 0.14;
                e.sideLock = true;
                e.autoRail = !active && gas && e.contacts === 2;
                hitTank(e, d, active ? 'side' : 'rear');
                if (!active) st.scene.clash = '反撞！';
            } else {
                hitTank(e, d, 'rear');
                if (!e.dead) flank(e);
            }
            if (e.dead) unseat(e);
        }

        function railShower(x, y, d, n) {
            n = n == null ? 5 : n;
            for (var i = 0; i < n; i++) {
                var t = randomRange(0.12, 0.34);
                st.particles.push({
                    x: x + randomRange(-25, 23), y: y + randomRange(-9, 10),
                    vx: -randomRange(450, 1610), vy: randomRange(-386, 96) - d * 53,
                    grav: 898, t: t, max: t, sz: randomRange(1.45, 4.6),
                    col: i % 3 ? '#ff9527' : '#fffcb6'
                });
            }
        }

        function grind(e, dt, power) {
            e.z = railZ(e.dir);
            var d = e.dir;
            var x = e.x + e.w * 0.29;
            var y = e.z - (d > 0 ? 21 : 67);
            if (!e.onRail) {
                e.onRail = true;
                st.scene.railMark = { dir: d, a: st.drive + x, b: st.drive + x };
                if (e.fast) {
                    st.run.pins++;
                    award(720, '压上护栏');
                    heatUp(1);
                }
                frameHit(0.73, e.fast ? 1 : 0.77);
                jolt(19, d, true);
                st.freeze = max(st.freeze, 0.032);
                fx.steel();
                railShower(x, y, d, 28);
                st.scene.slow = 0.124;
                st.scene.clash = '撕裂！';
                st.scene.clashTime = 0.37;
            }
            st.scene.railMark.b = st.drive + x;
            e.rail += dt;
            e.clank -= dt;
            e.angle = d * 0.044 + sin(e.age * 112) * 0.013;
            if (e.fast) st.run.grindTime += dt;
            if (e.clank <= 0) {
                e.clank += 0.094;
                fx.grind(e.rail);
                scrap('rail', x, e.z, 54, st.scene.roadSpeed * 0.58, -d * randomRange(46, 135),
                    randomRange(114, 421), randomRange(-13, 12), randomRange(0.55, 1.32));
                if (e.fast) award(82);
                if (e.rail > 0.15) jolt(5, d);
            }
            if (e.fast || e.rail < 0.12) st.hero.sling = max(st.hero.sling, 0.68);
            st.run.comboTime = CHAIN_TIME;
            if (Math.random() < dt * 65) railShower(x, y, d);
            if (Math.random() < dt * 22) puff(x - 53, y, false, 0.74);
            e.wear = (e.wear || 0) + dt * (power ? 1110 : e.fast ? 820 : 465);
            var loss = floor(e.wear);
            e.wear -= loss;
            hitTank(e, loss, 'rail');
        }

        function releaseArmor(e) {
            if (!e.hp && !e.dead) hitTank(e, 0, 'tap');
            if (!e.dead) {
                e.angle = -0.089;
                st.hero.sling = 0.76;
                if (e.fast) fx.pass();
                setMove(e, 'escape');
            }
        }

        function pressArmor(e, dt) {
            var p = st.hero;
            var d = e.dir;
            var power = p.steer * d > 0.18;
            var reverse = p.steer * d < -0.18;
            if (power && !e.fast) {
                e.fast = true;
                e.press = 0.31;
                st.run.sides++;
                st.run.cuts++;
                heatUp(2);
                if (e.onRail) {
                    st.run.pins++;
                    award(720, '压上护栏');
                }
                award(880, '反手侧撞');
                hitTank(e, 354, 'gun');
                jolt(17, d, true);
            }
            e.press -= dt;
            if (reverse || (!e.autoRail && d * (e.z - p.z) > DOOR_GAP + 52) || p.gas < -0.7) {
                releaseArmor(e);
                return;
            }
            var limit = railZ(d);
            var thrust = power ? 786 : e.press > 0 || e.autoRail ? (e.fast ? 613 : 407) : 0;
            var old = e.z;
            e.z = clamp(e.z + d * thrust * dt, Z0, Z1);
            var sep = (e.z - p.z) * d;
            if (sep < DOOR_GAP) {
                p.z = clamp(e.z - d * DOOR_GAP, Z0, Z1);
                p.vz = d * min(abs(p.vz), abs(e.z - old) / dt);
                p.pose = d * 0.42;
            }
            e.x = damp(e.x, p.x + ((power ? 191 : 256) + (d > 0 ? 95 : 0)), 6.7, dt);
            if (abs(e.z - limit) < 1 && (power || e.press > 0 || e.autoRail || e.onRail)) grind(e, dt, power);
            if (e.dead) return;
            if ((e.onRail && e.rail >= (power ? 0.72 : e.fast ? 0.36 : 0.3)) ||
                (!power && e.press <= 0 && !e.autoRail && (!e.onRail || e.rail > 0.24)) ||
                e.timer > 0.89) {
                releaseArmor(e);
            }
        }

        function grenade(e) {
            var scale = e.w / 371;
            var x = clamp(mix(e.x - 714, st.hero.x, 0.78), 192, 801);
            var z = st.hero.z;
            st.mines.push({
                hand: throwPinResolver(e),
                sx: e.x - 147 * scale, sz: e.z - 207 * scale,
                x: x, z: z, age: 0, life: 1.31, r: 165, d: 89
            });
            fx.rival();
        }

        function arcPoint(g, t) {
            t = t == null ? g.age / g.life : t;
            return { x: mix(g.sx, g.x, t), y: mix(g.sz, g.z - 11, t) - sin(t * PI) * 162 };
        }

        function canCatch(g) {
            return !g.marked && g.age >= 0.13 && g.age < 0.99 && st.stage === 1;
        }

        function intercept() {
            var g = st.mines.find(canCatch);
            if (!g) return false;
            g.marked = true;
            g.delay = 0.094;
            var gun = mount(st.hero, 941, 79, true);
            g.fromX = gun.x;
            g.fromY = gun.y;
            st.hero.flash = 0.08;
            st.hero.gun = 0.13;
            st.hero.recoil = 1;
            kickGuns(st.hero);
            fx.shoot();
            st.run.shots++;
            return true;
        }

        function armored(e, dt) {
            var p = st.hero;
            e.timer += dt;
            e.w = 469 * depth(e.z);
            e.stun = max(0, e.stun - dt);
            e.angle = damp(e.angle, 0, 8, dt);
            if (e.age >= e.throwAt) {
                var frame = min(35, floor((e.age - e.throwAt) * 30));
                if (frame >= 10 && e.toss < 10) fx.warn();
                if (frame >= 24 && e.toss < 24) grenade(e);
                e.toss = frame;
                if (frame === 35) {
                    e.cycle++;
                    e.throwAt += 2.49;
                    e.toss = 0;
                }
            }
            if (e.phase >= 2 && Math.random() < dt * 23) {
                puff(e.x - 116, e.z - 147, e.phase === 3 && Math.random() > 0.5, 1);
            }
            if (e.phase === 3 && Math.random() < dt * 21) sparks(e.x - 156, e.z - 11, 3);
            var nose = function () { return p.x + bumper(p) + e.w * 0.463; };
            var shift = function (to, rate) { e.z += clamp(to - e.z, -rate * dt, rate * dt); };
            if (e.move === 'brake') {
                e.x -= dt * (307 + st.scene.roadSpeed * 0.285 + max(0, p.gas) * 122);
                shift(p.z, 328);
                if (e.x <= nose()) {
                    e.x = nose();
                    if (abs(e.z - p.z) < 110) contact(e, false, false);
                    else flank(e);
                }
            } else if (e.move === 'flank') {
                var d = e.dir;
                if (!e.sideLock) {
                    shift(e.lane, 478);
                    e.x = damp(e.x, nose() + (e.timer > 0.46 ? 0 : 77), 8, dt);
                    e.x = max(e.x, nose());
                    if ((e.z - p.z) * d > DOOR_GAP + 6 && e.timer > 0.19) e.sideLock = true;
                    if (!e.sideLock && e.timer > 0.46) {
                        if (abs(e.z - p.z) < 110) {
                            if (e.timer > 0.68) {
                                e.dir = p.z < 582 ? 1 : -1;
                                e.lane = clamp(p.z + e.dir * 171, Z0 + 18, Z1 - 18);
                                if (e.timer > 1.31) {
                                    e.x = nose();
                                    contact(e, false, false);
                                }
                            }
                        } else {
                            e.dir = Math.sign(e.z - p.z);
                            e.sideLock = true;
                        }
                    }
                } else {
                    var alongside = p.gas > 0.12 || e.stun > 0;
                    var race = (alongside ? 184 : 246) + (d > 0 ? 93 : 0);
                    e.x = damp(e.x, p.x + race + sin(e.age * 5) * 28, alongside ? 9 : 6.1, dt);
                    if (e.timer > 1.64) shift(p.z, 296);
                    var side = (e.z - p.z) * d;
                    if (side < DOOR_GAP + 3 && armorGap(e, p) < -20) {
                        var active = p.steer * d > 0.16 || (p.cut > 0 && p.dir === d);
                        if (side < DOOR_GAP) p.z = clamp(e.z - d * DOOR_GAP, Z0, Z1);
                        contact(e, true, active);
                    } else if (side < DOOR_GAP) {
                        e.x = max(e.x, nose());
                        e.sideLock = false;
                    } else if (e.timer > 2.48) {
                        setMove(e, 'escape');
                    }
                }
            } else if (e.move === 'press') {
                pressArmor(e, dt);
            } else if (e.move === 'escape') {
                var ed = e.dir;
                e.x = damp(e.x, nose() + 116, 5.89, dt);
                if (!e.clearNose && e.x < nose()) {
                    if ((e.z - p.z) * ed < DOOR_GAP) p.z = clamp(e.z - ed * DOOR_GAP, Z0, Z1);
                } else {
                    e.clearNose = true;
                    e.x = max(e.x, nose());
                    shift(p.z, 464);
                    if (e.timer > (e.fast ? 0.78 : 0.87) || (e.stun > 0.25 && e.timer > 0.51)) setMove(e, 'brake');
                }
            }
            e.w = 469 * depth(e.z);
            if (e.dead) unseat(e);
        }

        function startWreck(e) {
            e.age = 0;
            e.roll = e.angle;
            e.lift = 0;
            e.half = e.w * 0.46;
            e.support = e.w * 0.255;
            e.dir = e.dir || -1;
            e.launch = e.x - st.hero.x;
            e.travel0 = st.drive;
            e.rows = 0;
            e.peel = 0;
            e.topple = 0;
            e.rattle = 0;
            e.fire = 0;
            st.scene.clash = '掀翻！';
            st.scene.clashTime = 0.55;
            e.flipAt = null;
            for (var i = 0; i < st.mines.length; i++) {
                var a = arcPoint(st.mines[i]);
                sparks(a.x, a.y, 13, '#ffdf58', 1.42);
                puff(a.x, a.y, true, 1.18);
            }
            st.mines = [];
        }

        function pushWreck(e, dt) {
            var s = st.scene;
            var p = st.hero;
            var dist = st.drive - e.travel0;
            e.age += dt;
            e.fire -= dt;
            e.rattle -= dt;
            var hook = smooth(progress(e.age, 0, 0.215));
            var flip = e.flipAt == null ? 0 : smooth(progress(dist - e.flipAt, 150, 1320));
            e.roll = mix(e.angle, -0.129, hook) + flip * (PI + 0.137) + sin(e.age * 21) * 0.034 * hook;
            if (e.peel > 0) {
                e.peel += dt;
                e.roll += e.peel * 5.65;
            }
            var a = abs(sin(e.roll));
            var b = abs(cos(e.roll));
            var k = e.w / 371;
            e.half = k * (169 * b + 91 * a);
            e.support = k * (91 * b + 165 * a);
            e.lift = sin(PI * flip) * 21 + sin(PI * hook) * 24 + abs(sin(e.age * 16)) * 6;
            var push = p.x + bumper(p) + e.half - 34 - a * 43;
            if (!e.peel) {
                e.x = mix(p.x + e.launch, push, hook);
                e.z = damp(e.z, p.z, hook * 27, dt);
                if (hook > 0.86 && Math.random() < dt * 69) railShower(p.x + bumper(p) - 11, p.z - 53, 1, 2);
                if (e.rattle <= 0 && hook > 0.88) {
                    fx.grind(0.65);
                    e.rattle = 0.143;
                }
            } else {
                e.x -= s.roadSpeed * dt * (0.14 + 2.82 * e.peel);
                e.z += dt * e.dir * 482;
                e.lift += 212 * sin(min(1, e.peel / 0.69) * PI);
                if (e.peel > 0.71 || e.x + e.half < 0) {
                    s.hulk = null;
                    return;
                }
            }
            if (flip > 0.94 && !e.topple) {
                e.topple = 1;
                jolt(15, -0.56, true);
                fx.slam();
                railShower(e.x + 95, e.z - 20, 1, 18);
                scrap('wheel', e.x + 112, e.z, 152, 1644, -115, 541, -8, 1.04);
            }
            if (e.fire <= 0) {
                e.fire += 0.027;
                puff(e.x + randomRange(-79, 78), e.z - e.support - e.lift, Math.random() < 0.52, 1.21);
                if (st.particles.length) st.particles[st.particles.length - 1].vx -= s.roadSpeed * 0.28;
            }
            if (e.peel) return;
            var tip = e.x + e.half;
            for (var i = 0; i < st.enemies.length; i++) {
                var q = st.enemies[i];
                if (q.dead || q.kind === 4 || q.x > tip + q.w * 0.4 ||
                    q.x < e.x - e.half - 20 || abs(q.z - e.z) > (st.run.pins ? 174 : 144)) continue;
                var row = q.rank;
                if (q.kind === 2 && !e['wall' + row]) {
                    e['wall' + row] = true;
                    st.run.wreckRows++;
                    e.rows++;
                    if (e.rows === 1) e.flipAt = dist;
                    if (e.rows === 2) e.breakAt = tip + dist + 526;
                    fx.slam();
                    award(680, '残骸开路');
                    frameHit(0.33, 0.55);
                    p.sling = 1;
                }
                st.run.wreckHits++;
                q.side = q.z < e.z ? -1 : 1;
                down(q, 'chain');
                award(90);
            }
            for (var r = 0; r < st.road.length; r++) {
                var o = st.road[r];
                if (!o.dead && abs(o.x - e.x) < e.half + 41 && abs(o.z - e.z) < 142) breakBox(o, 'chain');
            }
            if (tip + dist > (e.breakAt || s.distance - 3500)) {
                e.peel = 0.001;
                e.dir = p.z < 574 ? 1 : -1;
                explosion(e.x + 71, e.z - 126, 1.24);
                fx.pass();
                for (var sIdx = 0; sIdx < 16; sIdx++) {
                    scrap(sIdx % 3 ? 'steel' : 'armor', e.x + randomRange(-126, 157), e.z, 152,
                        randomRange(199, 1840), randomRange(-260, 302), randomRange(217, 817), randomRange(-13, 9));
                }
                award(st.run.wreckHits * 50, '残骸连撞 ×' + st.run.wreckHits);
                p.sling = 1;
                st.cam.after = 0.43;
            }
        }

        function buildFinale() {
            var s = st.scene;
            if (s.hulk) {
                startWreck(s.hulk);
                s.manual = !!(inputState.boost || st.hero.dash > 0 || st.boostPress > 0);
                st.hero.queued = st.hero.dash > 0;
                nitro(st.hero, true);
                st.hero.sling = 1;
                s.distance = s.gate = st.hero.x + 7950;
            } else {
                s.roadSpeed = 1010;
                s.distance = GATE_DIST;
            }
            s.lines = 0;
            // P1: 5 行错位盾墙（行距 79px + 错列 X），避免放大后 6 行垂向叠成黑团并改善视觉层次。
            for (var i = 0; i < 3; i++) {
                var x = s.hulk ? st.hero.x + 1950 + i * 1850 : 2900 + i * 1740;
                for (var j = 0; j < 5; j++) {
                    var z = 428 + j * 79;
                    var offset = i % 2 ? 4 - j : j;
                    queue(2, x + offset * 38, z, { rank: i });
                    queue(1, x + 365 + offset * 28, clamp(z + (j % 2 ? -14 : 14), Z0 + 6, Z1 - 6), { rank: i, walking: false });
                }
                if (i < 2) {
                    queue(0, x + 690, 500 + i * 62);
                    queue(0, x + 730, 696 - i * 37);
                }
            }
            s.formation.sort(function (a, b) { return a.x - b.x; });
            feed();
        }

        function smashGate() {
            var s = st.scene;
            s.breakTime = 0.001;
            award(2200, '破门');
            s.wallCombo = st.run.combo;
            st.cam.after = 0.65;
            s.impactX = st.hero.x;
            st.hero.flash = 0;
            st.hero.dash = 5;
            st.strikes = [];
            st.banners = [];
            st.particles = [];
            st.pieces = [];
            st.wrecks = [];
            st.road = [];
            st.enemies = [];
            st.shots = [];
            st.mines = [];
            st.incoming = [];
            st.flash = 0;
            st.shake = 0;
            st.hurt = 0;
            fx.gate();
        }

        // ── Segment lifecycle ──
        function enterSegment(fresh, hulk) {
            var retryWreck = fresh && st.stage === 2 && st.run.retries > 0 && st.scene ? st.scene.retryWreck : null;
            if (retryWreck) hulk = Object.assign({}, retryWreck.body);
            var prev = fresh ? null : st.scene;
            if (fresh) {
                clearInput();
                st.run.combo = st.run.comboTime = 0;
            } else {
                st.hero.hp = min(100, st.hero.hp + 20);
            }
            var statKeys = Object.keys(freshStats());
            st.checkpoint = {};
            for (var sk = 0; sk < statKeys.length; sk++) st.checkpoint[statKeys[sk]] = st.run[statKeys[sk]];

            st.scene = {
                name: SEGMENTS[st.stage],
                time: 0, travel: 0, spawn: prev ? prev.spawn : 0, kills: 0,
                hulk: hulk || null,
                retryWreck: retryWreck || (hulk ? { body: Object.assign({}, hulk), x: st.hero.x, z: st.hero.z } : null),
                end: 0, advice: 0, adviceText: '', sample: 0, gate: GATE_DIST,
                roadSpeed: prev ? prev.roadSpeed : (CRUISE_SPEED * effectivePace()) / 146,
                interval: 0, cool: 0, shakeCool: 0, comboPop: 0, cheer: 0, chainCount: 0,
                points: prev ? prev.points : st.run.score,
                stageCuts: 0, lastCut: -2, lastFlyBy: -2, cutFlash: 0, sweepWindow: 0,
                sweepCount: 0, gearPop: 0, slow: 0, breakTime: 0, manual: false, want: false,
                entry: false, triggered: false, burstTime: 0, hold: 0,
                damageStart: st.run.damage, roadHitStart: st.run.roadHits, scoreStart: st.run.score,
                formation: [], callout: 0, ground: 0, rumble: 0, spinTime: 0, slip: 0,
                skid: 0, after: 0, flare: 0
            };
            dice = rng(9007 + st.stage);
            if (fresh) {
                resetStreams();
                st.hero = {
                    x: retryWreck ? retryWreck.x : 315,
                    z: retryWreck ? retryWreck.z : 582,
                    hp: 100, flick: 0, cut: 0, dir: 0, slide: 0, tail: 0, chase: 0, shift: 0,
                    thrust: 0, throttle: 0, holdHeat: 0, heat: 0, gear: 0, active: 0, sling: 0,
                    brakePop: 0, speedPulse: 0, susp: 0, rev: 0, chord: 0, push: 0, vx: 0, vz: 0,
                    roll: 0, spin: 0, rate: 0, gun: 0, flash: 0, recoil: 0, recover: 0.5, charge: 1,
                    dash: 0, dashTime: 0, trail: [], grip: 0, surge: 0, displace: 0, press: 0,
                    squash: 0, lean: 0, pose: 0, brake: 0, shotWait: 0, steer: 0, gas: 0
                };
                st.enemies = []; st.mines = []; st.incoming = []; st.shots = []; st.road = [];
                st.particles = []; st.banners = []; st.wrecks = []; st.pieces = []; st.marks = []; st.strikes = [];
                st.freeze = st.shake = st.hurt = st.burst = st.flash = 0;
            } else {
                var carryKeys = [
                    'comboPop', 'cheer', 'cheerNum', 'award', 'callout', 'slow', 'cutFlash', 'slash',
                    'gearPop', 'skid', 'after', 'flare', 'slip', 'shakeCool', 'cool', 'sweepWindow',
                    'sweepCount', 'interval', 'chainCount', 'lastCut'
                ];
                for (var ck = 0; ck < carryKeys.length; ck++) st.scene[carryKeys[ck]] = prev[carryKeys[ck]];
                st.scene.lastFlyBy = prev.lastFlyBy - prev.time;
                st.scene.sample = prev.sample - prev.time;
                st.scene.ground = prev.ground - prev.time;
            }
            if (st.stage === 0) buildRoad();
            if (st.stage === 1) openDuel();
            if (st.stage === 2) buildFinale();
            if (fresh) {
                resetRig();
                setMode('play');
                fx.go();
            }
        }

        function begin(start) {
            start = productionMode ? 0 : (start || 0);
            st.run = Object.assign({ start: start, elapsed: 0, retries: 0, attemptsTime: 0 }, freshStats());
            st.stage = start;
            st.drive = 0;
            st.clock = 0;
            enterSegment(true, null);
        }

        function retry() {
            if (!st.run) return;
            st.run.retries++;
            Object.assign(st.run, st.checkpoint);
            enterSegment(true, null);
        }

        function shoot() {
            var p = st.hero;
            p.flash = 0.061;
            p.recoil = 1;
            p.gun = 0.15;
            st.run.shots += 2;
            kickGuns(p);
            fx.shoot();
            var ys = [79, 177];
            for (var i = 0; i < ys.length; i++) {
                var y = ys[i];
                var gun = mount(p, 941, y, true);
                st.shots.push({
                    x: gun.x, end: st.stage === 1 ? W + 36 : p.x + 735,
                    z: p.z, y: gun.y, vy: randomRange(-10, 10), far: y === 79
                });
            }
        }

        function nitro(p, isFinal) {
            p.dash = isFinal ? 8 : 1.45;
            p.dashTime = 0;
            p.charge = 0;
            p.slip = 0;
            if (!isFinal) p.trail = [];
            p.surge = 1;
            p.grip = 0;
            if (!p.queued) {
                st.burst = 1;
                p.thrust = 1;
                fireCamera();
                fx.boost();
            } else {
                p.thrust = max(p.thrust, 0.39);
                fx.change();
            }
            st.boostPress = 0;
            if (isFinal) st.scene.triggered = true;
        }

        function updateHero(dt) {
            var p = st.hero;
            var s = st.scene;
            var finale = st.stage === 2;
            p.recover = max(0, p.recover - dt);
            p.flash = max(0, p.flash - dt);
            p.recoil = max(0, p.recoil - dt * 11);
            p.gun = max(0, p.gun - dt);
            p.squash = damp(p.squash, 0, 19, dt);
            p.queued = p.dash > 0;
            p.charge = min(1, p.charge + dt * (st.stage === 1 ? 0.255 : 0.146));
            p.grip = max(0, p.grip - dt);
            p.dash = max(0, p.dash - dt);
            p.dashTime += dt;
            var dx = inputState.dx;
            var dz = inputState.dz;
            if (st.point) {
                var q = roadPoint(st.point.x, st.point.z);
                dx = clamp((q.x - p.x) / 82, -1, 1);
                dz = clamp((q.z - p.z) / 84, -1, 1);
            }
            p.steer = dz;
            p.gas = dx;
            var heldBoost = inputState.boost || st.boostPress > 0;
            if (finale) {
                if (heldBoost) s.want = true;
                if (!s.triggered && ((s.want && s.time > 0.33) || s.time > 1.62)) {
                    s.manual = s.want;
                    nitro(p, true);
                }
            } else if (heldBoost && p.charge >= 1 && p.dash === 0) {
                nitro(p, false);
            }
            st.boostPress = max(0, st.boostPress - dt);
            var prev = p.x;
            var oldZ = p.z;
            var nos = p.dash > 0;
            var grip = function (v, d, top) {
                return d ? damp(v, d * top, 46, dt) : cfg.drift ? damp(v, 0, 1 / cfg.drift, dt) : 0;
            };
            p.vz = grip(p.vz, dz, 913 * cfg.steer * (nos ? 1.14 : 1) * (1 + 0.042 * p.gear));
            p.z += p.vz * dt;
            if (p.z < Z0 || p.z > Z1) {
                p.z = clamp(p.z, Z0, Z1);
                p.vz = 0;
            }
            var bend = clamp(p.vz / 876, -1, 1);
            p.tail = damp(p.tail, bend, 10, dt);
            p.flick = damp(p.flick, bend - p.tail, 29, dt);
            p.pose = damp(p.pose, bend, 22, dt);
            p.cut = max(0, p.cut - dt);
            if (abs(p.vz) > 285 && abs(dz) > 0.19 && abs(p.z - oldZ) > 1.7) {
                p.cut = 0.205;
                p.dir = Math.sign(p.vz);
            }
            p.active = max(0, p.active - dt);
            p.holdHeat = max(0, p.holdHeat - dt);
            if (!p.holdHeat) p.heat = max(0, p.heat - dt * 1.7);
            p.gear = p.heat >= 5 ? 3 : p.heat >= 3 ? 2 : p.heat >= 1 ? 1 : 0;
            if (p.gear === 3) st.run.hotTime += dt;
            p.vx = grip(p.vx, dx, st.stage === 1 ? 740 : 675);
            p.surge = damp(p.surge, 0, 8.2, dt);
            p.sling = damp(p.sling, 0, 6.8, dt);
            p.thrust = damp(p.thrust, 0, 6, dt);
            p.brake = damp(p.brake, dx < -0.1 ? 1 : 0, 21, dt);
            p.lean = damp(
                p.lean,
                dx * 0.8 + (nos ? 0.24 : 0) + p.thrust * 1.12 - p.grip * 2 + p.sling * 0.88,
                17,
                dt
            );
            var kick = (st.stage === 1 ? 1560 : 1080) * p.surge + (st.stage === 1 ? 540 * p.sling : 0);
            p.x += dt * (p.vx + kick);
            p.x = clamp(p.x, 188, 780);
            if (p.x === 188 || p.x === 780) p.vx = 0;

            var firing = inputState.fire || st.trigger || cfg.auto || st.firePress > 0;
            if (st.firePress > 0 && st.stage === 1 && intercept()) st.firePress = 0;
            if (firing && p.gun <= 0) {
                shoot();
                st.firePress = 0;
            }
            st.firePress = max(0, st.firePress - dt);
            p.rate = damp(p.rate, firing ? 86 : 0, firing ? 16 : 6, dt);
            p.spin += p.rate * dt;
            tickStreams(dt, p, firing);

            p.speedPulse = damp(p.speedPulse, p.sling, p.sling > p.speedPulse ? 25 : 10, dt);
            var speed = (nos ? NITRO_SPEED : CRUISE_SPEED) + dx * 304 - p.grip * 1140 + p.gear * 160 + p.thrust * 592;
            if (finale) speed = nos ? (1580 + min(3, s.lines) * 251 + p.gear * 64) * 1.287 : 1010;
            if (finale && s.hulk) speed = max(speed, NITRO_SPEED + max(0, dx) * 185 + p.gear * 125 + p.thrust * 420);
            speed += p.speedPulse * (finale ? 215 : 745);
            var paceWeight = finale ? smooth(progress(s.gate - p.x - bumper(p), 1000, 2280)) : 1;
            speed *= mix(1, effectivePace() / 146, paceWeight);
            s.roadSpeed = damp(s.roadSpeed, speed, nos ? 21 : 12, dt);
            var dist = s.roadSpeed * dt;
            var postDistance = (st.drive + (st.cam.x - 720) * 0.75) * 2.04 - 1530;
            if (st.stage !== 2 &&
                floor(postDistance / 3570) !== floor((postDistance + dist * 2.04) / 3570) &&
                s.time - s.ground > 0.34) {
                s.ground = s.time;
                fx.byRoad(p.rev);
            }
            st.drive += dist;
            s.travel += dist;
            p.roll += ((dist + (p.x - prev) * 0.52) / (76 * playerSize(p))) * (32 / TAU) * (1 + p.sling * 0.14);
            p.rev = damp(p.rev, clamp((s.roadSpeed - 950) / 1960, 0, 1), 14, dt);
            p.shift = max(0, p.shift - dt);
            if (s.skid > 0) s.skid -= dt;
            if (p.brake > 0.7 || abs(p.vz) > 450) {
                if (s.skid <= 0) {
                    s.skid = 0.37;
                    fx.skid();
                }
                var rear = mount(p, 200, 352);
                if (Math.random() < dt * 50) {
                    puff(rear.x, rear.y - 8, false, 0.58);
                    var dust = st.particles[st.particles.length - 1];
                    dust.dust = true;
                    dust.vx = -0.76 * s.roadSpeed;
                    dust.vy -= p.tail * 74;
                }
                if (p.lastTread) {
                    var m = p.lastTread;
                    st.marks.push({
                        x: rear.x, y: rear.y, dx: m.x - dist - rear.x, dy: m.y - rear.y,
                        t: 0.61, hot: p.gear === 3
                    });
                }
                p.lastTread = rear;
            } else {
                p.lastTread = null;
            }
            if (p.hp <= 35 && Math.random() < dt * 17) puff(p.x + 18, p.z - 68, false, 0.7);
            if (s.time - s.sample > 0.025) {
                s.sample = s.time;
                if (nos || p.cut > 0) p.trail.push(Object.assign({}, p, { trail: null, time: st.clock, roadAt: st.drive }));
            }
            p.trail = p.trail.filter(function (v) { return st.clock - v.time < 0.123; });
        }

        function fly(q, dt, person) {
            var scroll = st.scene.roadSpeed;
            q.x += (q.vx - scroll) * dt;
            q.z += q.vz * dt;
            q.h += q.lift * dt;
            q.lift -= 1380 * dt;
            q.vx *= Math.exp(-dt * (q.bounce ? 5 : person ? 2.8 : 1.93));
            q.turn += q.spin * dt;
            if (q.h < 0) {
                q.h = 0;
                q.lift = -q.lift * (person ? 0.25 : 0.36);
                q.vz *= 0.62;
                q.spin *= 0.62;
                q.bounce++;
                if (q.bounce === 1 && q.x > 0) sparks(q.x, q.z, person ? 4 : 2, '#f6cd86', 0.57);
            }
        }

        function tickFX(dt) {
            var s = st.scene;
            var decayKeys = [
                'interval', 'cool', 'shakeCool', 'comboPop', 'cheer', 'callout', 'rumble',
                'flare', 'boxCool', 'spinTime', 'slip', 'after', 'gearPop', 'sweepWindow',
                'cutFlash', 'clashTime'
            ];
            for (var dk = 0; dk < decayKeys.length; dk++) {
                var k = decayKeys[dk];
                s[k] = max(0, (s[k] || 0) - dt);
            }
            if (s.flying) {
                s.flying.age += dt;
                if (s.flying.age > 0.45) s.flying = null;
            }
            st.run.comboTime = max(0, st.run.comboTime - dt);
            if (!st.run.comboTime) st.run.combo = 0;
            s.points = damp(s.points, st.run.score, 14, dt);
            for (var i = 0; i < st.particles.length; i++) {
                var p = st.particles[i];
                p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.grav * dt;
            }
            for (i = 0; i < st.banners.length; i++) {
                var b = st.banners[i];
                b.t -= dt; b.z -= 79 * dt; b.x -= 20 * dt;
            }
            for (i = 0; i < st.strikes.length; i++) {
                st.strikes[i].t -= dt;
                st.strikes[i].x -= s.roadSpeed * dt * 0.26;
            }
            for (i = 0; i < st.marks.length; i++) {
                st.marks[i].t -= dt;
                st.marks[i].x -= s.roadSpeed * dt;
            }
            for (i = 0; i < st.pieces.length; i++) {
                st.pieces[i].life -= dt;
                fly(st.pieces[i], dt, false);
            }
            for (i = st.wrecks.length - 1; i >= 0; i--) {
                var e = st.wrecks[i];
                e.age += dt;
                fly(e, dt, true);
                if (e.transmit && e.age > 0.032 && e.age < 0.39 && e.h < 198) {
                    var q = st.enemies.find(function (cand) {
                        return !cand.dead && cand.kind !== 4 && cand.x >= e.x - 22 && cand.x < e.x + 73 && abs(cand.z - e.z) < 63;
                    });
                    if (q) {
                        e.transmit = false;
                        down(q, 'chain', e.gen + 1);
                    } else {
                        var o = st.road.find(function (boxObj) {
                            return !boxObj.dead && abs(boxObj.x - e.x) < 69 && abs(boxObj.z - e.z) < 61;
                        });
                        if (o) {
                            e.transmit = false;
                            breakBox(o, 'chain');
                        }
                    }
                }
            }
            st.pieces = st.pieces.filter(function (item) { return item.life > 0 && item.x > -150 && item.z < 948; }).slice(-118);
            st.particles = st.particles.filter(function (item) { return item.t > 0; }).slice(-345);
            st.marks = st.marks.filter(function (item) { return item.t > 0; });
            st.strikes = st.strikes.filter(function (item) { return item.t > 0; });
            st.banners = st.banners.filter(function (item) { return item.t > 0; });
            st.wrecks = st.wrecks.filter(function (w) { return w.age < 1.24 && w.x > -319; });
            st.shake = max(0, st.shake - dt * 45);
            st.hurt = max(0, st.hurt - dt * 1.9);
            st.flash = max(0, st.flash - dt * 1.55);
            st.burst = max(0, st.burst - dt * 2.75);
        }

        function enemyAI(e, dt) {
            var p = st.hero;
            var s = st.scene;
            e.age += dt;
            e.hit = max(0, e.hit - dt);
            e.flash = max(0, e.flash - dt);
            if (e.kind === 4) {
                armored(e, dt);
                return;
            }
            e.x -= (s.roadSpeed + (e.sprinting ? 93 : e.walking ? 27 : 0)) * dt;
            if (e.armed && !e.marked && e.x - p.x - bumper(p) < s.roadSpeed * 0.69) {
                e.alert = 0.55;
                e.marked = true;
                e.slope = clamp((e.z - p.z) / max(367, e.x - p.x - 370), -0.43, 0.43);
            }
            if (e.alert > 0) {
                e.alert = max(0, e.alert - dt);
                if (!e.alert && e.x > p.x + bumper(p)) {
                    st.incoming.push({
                        muzzle: muzzleResolver(Object.assign({}, e, { flash: 0.086 })),
                        x: e.x - 70, z: e.z, vx: -862, age: 0, slope: e.slope, d: 5, origin: 111
                    });
                    e.flash = 0.086;
                    fx.rival();
                }
            }
            var cutting = e.river && p.cut > 0;
            var side = cutting ? (p.dash > 0 ? 106 + 4 * p.gear : 79)
                : p.cut > 0 && p.dash ? 96 : p.dash > 0 ? 86 : 62;
            var nose = bumper(p);
            var dx = e.x - p.x;
            var lane = p.z + clamp(dx, -nose, nose) * sin(steerAngle(p)) * 0.54;
            if (dx < nose + e.w * 0.45 && dx > -nose * (cutting ? 1 : 0.85) - e.w * 0.42 && abs(e.z - lane) < side) {
                down(e, 'bumper');
            }
            if (!e.dead && e.stagger > 0 && ((e.stagger -= dt) <= 0 || e.x < p.x - (cutting ? nose : 100))) {
                down(e);
            }
            if (e.x < -127) e.dead = true;
        }

        function projectiles(dt) {
            var p = st.hero;
            var targets = st.enemies.concat(st.road);
            for (var i = 0; i < st.shots.length; i++) {
                var b = st.shots[i];
                var x0 = b.x;
                b.x += dt * 2050;
                b.y += dt * b.vy;
                if (b.x > b.end) { b.dead = true; continue; }
                var nearest = null;
                var hitX = Infinity;
                for (var t = 0; t < targets.length; t++) {
                    var e = targets[t];
                    if (e.dead || e.stagger > 0 || abs(e.z - b.z) > (e.kind === 4 ? 66 : e.kind === 'box' ? 41 : 45)) continue;
                    var a = e.x - e.w * 0.47;
                    if (b.x >= a && x0 <= e.x + e.w * 0.5 && a < hitX) {
                        nearest = e;
                        hitX = a;
                    }
                }
                if (nearest) {
                    b.dead = true;
                    st.run.hits++;
                    if (nearest.kind === 'box') {
                        nearest.hit = 0.1;
                        nearest.hp -= 30;
                        if (nearest.hp <= 0) breakBox(nearest);
                    } else if (nearest.kind === 4) {
                        var close = armorGap(nearest, p) < 134;
                        if (close) st.run.precise++;
                        hitTank(nearest, close ? 13 : 10);
                        bulletChip(max(hitX, x0), b.y, 7);
                    } else if (nearest.kind === 2) {
                        nearest.hit = 0.2;
                        if (st.scene.cool <= 0) {
                            fx.steel();
                            st.scene.cool = 0.165;
                        }
                    } else if (nearest.kind === 1 && (p.cut > 0 || nearest.guard) && p.dash &&
                        (nearest.x - p.x - bumper(p) - 28) / st.scene.roadSpeed < 0.28) {
                        nearest.stagger = 0.28;
                        nearest.marked = true;
                        nearest.alert = 0;
                    } else {
                        down(nearest);
                    }
                    sparks(max(x0, hitX), b.y, nearest.kind === 4 ? 5 : 3);
                    if (!b.far && nearest.kind === 4) fx.ping();
                }
            }
            st.shots = st.shots.filter(function (b) { return !b.dead && b.x < W + 36; });
            for (i = 0; i < st.incoming.length; i++) {
                var inc = st.incoming[i];
                inc.age += dt;
                inc.x += inc.vx * dt;
                inc.z += inc.vx * dt * inc.slope;
                if (abs(inc.x - p.x) < bumper(p) * 0.83 && abs(inc.z - p.z) < 44) {
                    damage(inc.d, '被守卫击中', false);
                    inc.dead = true;
                    sparks(inc.x, p.z - 52, 4);
                }
            }
            st.incoming = st.incoming.filter(function (b) { return b.x > -80 && b.z > Z0 - 75 && b.z < Z1 + 83 && !b.dead; });
            for (i = 0; i < st.mines.length; i++) {
                var g = st.mines[i];
                g.age += dt;
                if (g.marked && (g.delay -= dt) <= 0) {
                    var pt = arcPoint(g);
                    g.dead = true;
                    st.run.intercepts++;
                    st.run.hits++;
                    explosion(pt.x, pt.y, 0.69);
                    p.charge = min(1, p.charge + 0.25);
                    var boss = st.enemies.find(function (en) { return en.kind === 4; });
                    heatUp(2);
                    frameHit(0.47, 0.74);
                    p.sling = 0.88;
                    jolt(7, -1, true);
                    fx.slice(1);
                    if (boss && !boss.dead) {
                        boss.stun = 1.11;
                        boss.countered = false;
                        p.charge = min(1, p.charge + 0.16);
                    }
                    if (boss && !boss.dead && abs(boss.x - pt.x) < 575) {
                        award(1150, '手雷反伤');
                        hitTank(boss, 420);
                    } else {
                        award(750, '空中截雷');
                    }
                } else if (g.age >= g.life) {
                    explosion(g.x, g.z - 21, 0.99);
                    g.dead = true;
                    var dx = (p.x - g.x) / (g.r + 22);
                    var dz = (p.z - g.z) / g.d;
                    if (dx * dx + dz * dz < 1) {
                        // P1: 手雷直击爆破可穿透常规冲刺免伤（冲刺中减伤至 13），让截雷/走位和无伤破甲真正有反馈。
                        damage(21, '遭手雷爆破', true);
                    }
                }
            }
            st.mines = st.mines.filter(function (g) { return !g.dead; });
            for (i = 0; i < st.road.length; i++) {
                var o = st.road[i];
                o.x -= dt * st.scene.roadSpeed;
                o.hit = max(0, o.hit - dt);
                if (!o.dead && abs(o.x - p.x) < bumper(p) + o.w * 0.4 && abs(o.z - p.z) < (p.dash ? 87 : 59)) {
                    breakBox(o, 'bumper');
                }
            }
            st.road = st.road.filter(function (o) { return o.x > -91 && !o.dead; });
        }

        function step(dt) {
            if (st.mode === 'home') {
                st.clock += dt;
                st.drive += dt * 542;
                return;
            }
            if (st.mode !== 'play') return;
            var s = st.scene;
            var p = st.hero;
            if (st.stage === 2 && s.breakTime > 0) {
                s.breakTime += dt;
                st.clock += dt;
                if (s.breakTime >= 2.09) setMode('win');
                return;
            }
            if (!s.end) st.run.elapsed += dt;
            if (st.freeze > 0) {
                st.freeze -= dt;
                return;
            }
            s.slow = max(0, s.slow - dt);
            if (s.slow > 0) dt *= 0.39;
            var cameraDt = dt;
            if (st.stage === 2) {
                var range = s.gate - p.x - bumper(p);
                var approach = 1 - 0.744 * smooth(progress(623 - range, 0, 238)) * smooth(progress(range, 12, 99));
                dt *= approach / (1 + 0.287 * smooth(progress(907 - range, 0, 270)));
            }
            st.clock += dt;
            s.time += dt;
            s.advice = max(0, s.advice - dt);
            tickFX(dt);
            if (s.end) {
                follow(dt);
                s.end -= dt;
                if (s.end <= 0) setMode('wreck');
                return;
            }
            updateHero(dt);
            if (st.stage === 2) s.gate = s.distance - s.travel;
            feed();
            for (var i = 0; i < st.enemies.length; i++) {
                var e = st.enemies[i];
                if (!e.dead && !s.end) enemyAI(e, dt);
            }
            if (st.stage === 2 && s.hulk) pushWreck(s.hulk, dt);
            if (!s.end) projectiles(dt);
            st.enemies = st.enemies.filter(function (e) { return !e.dead; });
            if (!s.end && st.stage === 0 && s.travel >= ROAD_END) {
                st.stage = 1;
                enterSegment(false, null);
            } else if (!s.end && st.stage === 1 && s.tank.dead) {
                st.stage = 2;
                enterSegment(false, s.tank);
            }
            follow(dt, cameraDt);
            if (st.stage === 2 && !st.scene.breakTime && st.scene.gate <= p.x + bumper(p)) smashGate();
        }

        function setInput(next) {
            if (!next) return;
            if (typeof next.dx === 'number') inputState.dx = next.dx;
            if (typeof next.dz === 'number') inputState.dz = next.dz;
            if (typeof next.fire === 'boolean') inputState.fire = next.fire;
            if (typeof next.boost === 'boolean') inputState.boost = next.boost;
        }

        return {
            state: st,
            begin: begin,
            retry: retry,
            step: step,
            damage: damage,
            setMode: setMode,
            clearInput: clearInput,
            setInput: setInput,
            triggerFirePress: function (sec) { st.firePress = sec == null ? 0.115 : sec; },
            triggerBoostPress: function (sec) { st.boostPress = sec == null ? 0.14 : sec; },
            setPointer: function (pt, trig) {
                st.point = pt;
                if (typeof trig === 'boolean') st.trigger = trig;
            },
            help: help,
            grade: grade,
            viewPoint: viewPoint,
            roadPoint: roadPoint,
            arcPoint: arcPoint,
            canCatch: canCatch,
            effectivePace: effectivePace,
            toHome: function () {
                setMode('home');
                st.drive = 0;
                st.run = null;
                st.hero = null;
                st.scene = null;
                st.cam = null;
            },
            setResolvers: function (r) {
                if (r && typeof r.groundPose === 'function') poseResolver = r.groundPose;
                if (r && typeof r.sentryMuzzle === 'function') muzzleResolver = r.sentryMuzzle;
                if (r && typeof r.throwPin === 'function') throwPinResolver = r.throwPin;
            }
        };
    }

    return {
        W: W, H: H, PI: PI, TAU: TAU, Z0: Z0, Z1: Z1,
        CAR_GROWTH: CAR_GROWTH, CAR_SCALE: CAR_SCALE,
        CRUISE_SPEED: CRUISE_SPEED, NITRO_SPEED: NITRO_SPEED,
        ROAD_END: ROAD_END, GATE_DIST: GATE_DIST, CHAIN_TIME: CHAIN_TIME,
        PRODUCTION_PACE: PRODUCTION_PACE, SIZING: SIZING, SEGMENTS: SEGMENTS,
        clamp: clamp, mix: mix, damp: damp, progress: progress, smooth: smooth, rng: rng,
        depth: depth, playerSize: playerSize, bumper: bumper, bodyWidth: bodyWidth,
        armorGap: armorGap, steerAngle: steerAngle, pitchAngle: pitchAngle,
        mount: mount, infantrySize: infantrySize,
        createSim: createSim
    };
});
