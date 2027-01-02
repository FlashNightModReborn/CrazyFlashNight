/* global Path2D, document, window, matchMedia */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwayRender = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var W = 1440;
    var H = 810;
    var PI = Math.PI;
    var TAU = 2 * PI;
    var Z0 = 417;
    var Z1 = 750;
    var ROAD_END = 24650;
    var CHAIN_TIME = 2.32;
    var YELLOW = '#f2bc69';
    var CYAN = '#82c4df';
    var RED = '#e45838';
    var WHITE = '#fff9e8';
    var INK = '#0f1113';
    var BONE = '#e4dfd2';
    var ALLOY = '#b6bab8';
    var AMBER = '#f5b46a';
    var CN = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';
    var NUM = 'Bahnschrift,"Arial Narrow",Arial,sans-serif';
    var WARNING_TIME = 0.64;

    var abs = Math.abs;
    var min = Math.min;
    var max = Math.max;
    var sin = Math.sin;
    var cos = Math.cos;
    var round = Math.round;
    var floor = Math.floor;
    var sqrt = Math.sqrt;

    function pad(v) { return String(floor(v)).padStart(2, '0'); }
    function timeText(t) { return pad(t / 60) + ':' + pad(t % 60); }

    function createRenderer(canvas, assets, images, simApi, bindings) {
        var S = (typeof window !== 'undefined' && window.Cf6HighwaySim) || simApi._lib;
        var clamp = S.clamp;
        var mix = S.mix;
        var progress = S.progress;
        var smooth = S.smooth;
        var rng = S.rng;
        var depth = S.depth;
        var playerSize = S.playerSize;
        var bumper = S.bumper;
        var armorGap = S.armorGap;
        var steerAngle = S.steerAngle;
        var pitchAngle = S.pitchAngle;
        var mount = S.mount;
        var infantrySize = S.infantrySize;
        var sizing = S.SIZING;

        var C = canvas.getContext('2d', { alpha: false, desynchronized: false });
        var st = simApi.state;
        var pixel = 1;
        var inRace = false;
        var disposed = false;
        var gateBaked = false;

        var bg = {};
        var glow = {};
        var playArt = {};
        var crewHeads = [];
        var cannon = { rotors: [], base: null, receiver: null };
        var soot = [];
        var flames = [];
        var sand = [];
        var caseSprite = null;
        var poseCache = new Map();
        // P1: 预编译 Path2D 与渐变条贴图缓存，消除每帧数十次 Path2D / createLinearGradient 分配。
        var pathCache = Object.create(null);
        var streakCache = Object.create(null);

        function cachedPath(d) {
            var p = pathCache[d];
            if (!p) {
                p = new Path2D(d);
                pathCache[d] = p;
            }
            return p;
        }

        function layer(w, h, fn) {
            var c = document.createElement('canvas');
            c.width = max(1, round(w));
            c.height = max(1, round(h));
            fn(c.getContext('2d'), c.width, c.height);
            return c;
        }

        function gradient(c, x, y, u, v, stops) {
            var g = c.createLinearGradient(x, y, u, v);
            for (var i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
            return g;
        }

        function box(c, col, x, y, w, h) {
            c.fillStyle = col;
            c.fillRect(x, y, w, h);
        }

        function poly(c, col) {
            c.beginPath();
            c.moveTo(arguments[2], arguments[3]);
            for (var i = 4; i < arguments.length; i += 2) c.lineTo(arguments[i], arguments[i + 1]);
            c.closePath();
            c.fillStyle = col;
            c.fill();
        }

        function line(c, col, width) {
            c.beginPath();
            c.moveTo(arguments[3], arguments[4]);
            for (var i = 5; i < arguments.length; i += 2) c.lineTo(arguments[i], arguments[i + 1]);
            c.lineWidth = width;
            c.strokeStyle = col;
            c.stroke();
        }

        function oval(c, col, x, y, w, h) {
            c.beginPath();
            c.ellipse(x, y, w, h, 0, 0, TAU);
            c.fillStyle = col;
            c.fill();
        }

        function label(t, x, y, size, fill, align, font, italic, weight) {
            C.save();
            C.translate(x, y);
            if (italic) C.transform(1, 0, -italic, 1, 0, 0);
            C.fillStyle = fill || WHITE;
            C.font = (weight || 700) + ' ' + size + 'px ' + (font || CN);
            C.textAlign = align || 'left';
            C.textBaseline = 'middle';
            C.fillText(String(t), 0, 0);
            C.restore();
        }

        function skewBox(x, y, w, h, col, slope) {
            slope = slope == null ? 9 : slope;
            poly(C, col, x + slope, y, x + w + slope, y, x + w, y + h, x, y + h);
        }

        function ink(c, d, fill, stroke, width) {
            var p = cachedPath(d);
            c.lineJoin = 'round';
            c.lineCap = 'round';
            if (fill) {
                c.fillStyle = fill;
                c.fill(p);
            }
            if (stroke) {
                c.strokeStyle = stroke;
                c.lineWidth = width == null ? 1.45 : width;
                c.stroke(p);
            }
        }

        function streakSprite(col) {
            var sp = streakCache[col];
            if (!sp) {
                sp = layer(64, 1, function (c) {
                    var g = c.createLinearGradient(0, 0, 64, 0);
                    g.addColorStop(0, col + '00');
                    g.addColorStop(0.78, col + '6b');
                    g.addColorStop(1, col + 'ed');
                    c.fillStyle = g;
                    c.fillRect(0, 0, 64, 1);
                });
                streakCache[col] = sp;
            }
            return sp;
        }

        function streak(col, x, y, len, w) {
            if (len <= 0 || w <= 0) return;
            C.drawImage(streakSprite(col), x - len, y - w * 0.5, len, w);
        }

        function reduced(image, factor) {
            return layer(round(image.width * factor), round(image.height * factor), function (c, w, h) {
                c.imageSmoothingQuality = 'high';
                c.drawImage(image, 0, 0, w, h);
            });
        }

        function detailArt(im) {
            return (inRace && im && im.mini) || im;
        }

        function draw(k, x, y, target) {
            x = x || 0;
            y = y || 0;
            target = target || C;
            var b = assets.map[k];
            var src = inRace && target === C ? playArt[k] : images[k];
            if (!b || !src) return;
            target.drawImage(src, x + b[0], y + b[1], b[2], b[3]);
        }

        function light(col, x, y, w, h, alpha) {
            h = h == null ? w : h;
            alpha = alpha == null ? 1 : alpha;
            var save = C.globalAlpha;
            C.globalAlpha = save * alpha;
            C.drawImage(glow[col], x - w / 2, y - h / 2, w, h);
            C.globalAlpha = save;
        }

        function plume(bank, id, x, y, w, h, angle, opacity) {
            if (opacity <= 0 || w <= 0 || h <= 0) return;
            C.save();
            C.globalAlpha *= clamp(opacity, 0, 1);
            C.translate(x, y);
            C.rotate(angle);
            C.drawImage(bank[abs(id | 0) % 5], -w * 0.5, -h * 0.5, w, h);
            C.restore();
        }

        // ── Rig & Actors ──
        function groundPose(e) {
            var clock = st.clock;
            var frame = floor(clock * 13 + e.id * 3);
            var t = clock + e.id * 0.193;
            if (e.guard) {
                return e.stagger > 0
                    ? 'flinch' + clamp(floor((0.28 - e.stagger) * 15), 0, 2)
                    : e.sprinting ? 'sprint' + (floor(t * 20) % 12)
                    : e.walking ? 'stride' + (floor(t * 14) % 11)
                    : 'suit' + (floor(t * 6) % 8);
            }
            if (e.kind === 2) {
                return e.hit > 0 ? 'block' + clamp(floor((0.2 - e.hit) * 32), 0, 7) : 'shield' + ((frame >> 1) % 4);
            }
            return e.alert > 0 || e.flash > 0 ? 'gun' + (frame % 8)
                : e.walking ? 'walk' + (frame % 11) : 'idle' + ((frame >> 1) % 4);
        }

        function rig(key) {
            if (poseCache.has(key)) return poseCache.get(key);
            var source = assets.rigs[key];
            var groups = {};
            var links = [];
            for (var idx = 0; idx < source.length; idx++) {
                var m = source[idx];
                var k = m[0];
                var same = groups[k] || (groups[k] = []);
                var part = k === 'm4' ? [k, m[1], m[2], m[3], m[4], m[5] + m[3] * 9, m[6] + m[4] * 9] : m;
                links.push({ m: part, k: k, i: same.length });
                same.push(part);
            }
            var guard = !!groups.g589;
            var gun = key.indexOf('gun') === 0;
            var x = guard ? 0 : gun ? 2 : 22;
            var feet = key.indexOf('gren') === 0 ? 0
                : guard ? (key.indexOf('suit') === 0 ? 63 : key.indexOf('sprint') === 0 ? 70 : 74)
                : gun ? 75 : 65;
            var hip = guard ? groups.g585[0] : groups.t489[0];
            var result = { links: links, groups: groups, guard: guard, x: x, feet: feet, hx: hip[5] + (guard ? 0 : 2), hy: hip[6] };
            poseCache.set(key, result);
            return result;
        }

        function atPin(m, x, y) {
            return [m[5] + x * m[1] + y * m[3], m[6] + x * m[2] + y * m[4]];
        }

        function sentryMuzzle(e) {
            var r = rig(groundPose(e));
            var m = r.groups.m4 && r.groups.m4[0];
            if (!m) return { x: e.x - 70, y: e.z - 111 };
            var pt = atPin(m, 262, -36);
            var k = infantrySize(e);
            return { x: e.x - (pt[0] + r.x) * k, y: e.z + (pt[1] - r.feet) * k };
        }

        function throwPin(e) {
            var scale = e.w / 371;
            var pt = atPin(rig('gren23').groups.frag[0], 0, 0);
            var u = 64 - 185 - pt[0] * 0.88 * sizing.gunner;
            var v = 70 - 230 + pt[1] * 0.88 * sizing.gunner + sin(st.clock * 17) * 0.95;
            return {
                x: e.x + scale * (u * cos(e.angle) - v * sin(e.angle)),
                y: e.z + scale * (v * cos(e.angle) + u * sin(e.angle))
            };
        }

        function drawPart(m) {
            C.transform(m[1], m[2], m[3], m[4], m[5], m[6]);
            if (m[0] === 'frag') {
                oval(C, '#11151c', 0, 0, 42, 53);
                oval(C, '#535e43', 0, 0, 34, 46);
                box(C, '#1d2830', -25, -67, 41, 26);
                box(C, '#ffce62', -33, -18, 66, 13);
                line(C, '#8293a1', 7, -26, -60, 13, -61, 45, -7, 40, 24);
                line(C, '#272e29', 5, -29, 8, 32, 8);
            } else {
                draw(m[0]);
            }
        }

        function dressed(key, hatch) {
            var clip = function () {
                C.save();
                C.beginPath();
                C.rect(-120, -144, 240, 156);
                C.clip();
            };
            if (hatch) clip();
            var links = rig(key).links;
            for (var i = 0; i < links.length; i++) {
                var link = links[i];
                if (hatch && link.k === 'm4') C.restore();
                C.save();
                drawPart(link.m);
                C.restore();
                if (hatch && link.k === 'm4') clip();
            }
            if (hatch) C.restore();
        }

        function pivot(x, y, a) {
            C.translate(x, y);
            C.rotate(a);
            C.translate(-x, -y);
        }

        function articulate(r, age, id, hard) {
            if (hard === undefined) hard = true;
            var hx = r.hx;
            var hy = r.hy;
            var g = r.groups;
            var guard = r.guard;
            var t = age * (hard ? 1 : 1.42);
            var contact = smooth(progress(t, 0, 0.057));
            var fold = smooth(progress(t, 0.028, 0.132));
            var flt = smooth(progress(t, 0.105, 0.258));
            var tuck = smooth(progress(t, 0.19, 0.34));
            var open = smooth(progress(t, 0.34, 0.52));
            var roll = smooth(progress(t, 0.47, 0.72));
            var flex = sin(t * 15 + id * 2.7) * (0.08 + 0.09 * flt) * flt;
            var torso = clamp(
                hard ? 0.39 * contact + 0.62 * fold - 1.25 * flt + 0.52 * tuck - 0.32 * open
                    : -0.62 * contact + 0.21 * fold - 0.15 * flt + 0.4 * tuck,
                -1.05,
                1.05
            );
            var neck = clamp(-0.28 * contact + 0.51 * fold - 0.49 * flt + 0.21 * tuck + flex, -0.75, 0.75);
            var hinge = function (part, i, a) {
                var j = g[part][i];
                pivot(j[5], j[6], a);
            };
            for (var idx = 0; idx < r.links.length; idx++) {
                var link = r.links[idx];
                var k = link.k;
                var m = link.m;
                var i = link.i;
                if (k === 'spas' || k === 'm4' || k === 'badge' || k === 'frag') continue;
                C.save();
                if (k === 'g582' || k === 'g583' || k === 'g584' || k === 't485' ||
                    k === 't495' || k === 't496' || k === 't497' || k === 'knife') {
                    var side = guard ? i : (k === 't495' || k === 'knife') ? 1 : k === 't485' ? 0 : i;
                    var near = side === (id & 1);
                    // P1: 钳制髋/膝转角上限，防止高速空中翻滚时大腿关节目视脱节。
                    var thigh = clamp(
                        hard
                            ? 0.42 * contact - (near ? 1.18 : 0.66) * fold + (near ? 0.23 : 0.85) * flt - 0.76 * tuck + 0.52 * open + 0.38 * roll
                            : (near ? -0.53 : 0.22) * contact + 0.18 * fold - (near ? 0.45 : 0.92) * flt + 0.28 * open,
                        -1.15,
                        0.95
                    );
                    var running = guard && abs(g.g583[side][2]) > 0.165;
                    var knee = clamp(
                        ((near ? 0.48 : 0.22) * contact + (near ? 0.63 : 0.39) * fold + (near ? 0.11 : 0.21) * flt +
                            0.54 * tuck - 0.68 * open + 0.14 * roll) * (running ? 0.37 : 1),
                        -0.35,
                        1.35
                    );
                    hinge(guard ? 'g584' : side ? 't495' : 't485', guard ? side : 0, thigh + flex * (near ? 1 : -1));
                    if (k === 'g583' || k === 'g582' || k === 't497' || k === 't496') {
                        hinge(guard ? 'g583' : 't497', side, knee);
                        if (k === 'g582' || k === 't496') hinge(k, side, 0.28 * fold - 0.5 * tuck + 0.27 * open);
                    }
                } else if (k !== 'g585' && k !== 't489') {
                    pivot(hx, hy, torso);
                    if (k === 'g590' || k === 't488') hinge(k, 0, neck);
                    var shoulder = k === 'g586' || k === 't486';
                    var wrist = k === 'g587' || k === 'g594' || k === 't490' || k === 't493';
                    if (shoulder || wrist || k === 'g588' || k === 't491' || k === 't494') {
                        var index = shoulder || k === 'g588' ? i : (k === 'g594' || k === 't493' || k === 't494') ? 1 : 0;
                        var high = (id & 1) === index;
                        var arm = high
                            ? -0.4 * contact - 0.69 * fold + 0.32 * flt - 0.52 * tuck + 0.39 * open
                            : 0.21 * contact - 0.49 * fold + 0.99 * flt + 0.31 * tuck - 0.53 * open;
                        hinge(guard ? 'g586' : 't486', index, arm + flex);
                        if (!shoulder) {
                            hinge(
                                guard ? 'g588' : index ? 't494' : 't491',
                                guard ? index : 0,
                                (high ? 0.53 : 0.88) * fold + 0.18 * flt - 0.95 * tuck + 0.46 * open
                            );
                            if (wrist) hinge(k, 0, -0.42 * fold + 0.72 * flt);
                        }
                    }
                }
                drawPart(m);
                C.restore();
            }
        }

        function airborne(e, r, k) {
            var t = e.age;
            var hard = e.bump;
            var id = e.id;
            var fly = e.flyBy ? progress(t, 0.055, 0.56) * st.cfg.motion : 0;
            var close = fly * fly;
            var sc = mix(k, 1.04 * depth(e.z) * 2.9, close);
            var u = smooth(progress(t, 0.08, 0.3));
            var curl = smooth(progress(t, 0.14, 0.43));
            var spinSign = e.spin > 0 ? 1 : -1;
            var rot = hard ? e.turn * 0.82 * u + spinSign * (1.48 * u + 1.21 * curl) : e.turn + spinSign * u * 1.13;
            var dy = e.h - (e.ejected ? 0 : 34 * (1 - smooth(progress(t, 0, 0.15))));
            var cx = e.x - (r.x + r.hx) * k;
            var cy = e.z - (r.feet - r.hy) * k - dy;
            var adjust = e.ejected ? 1 - smooth(progress(t, 0, 0.17)) : 0;
            var fade = (1 - progress(t, 0.85, 1.23)) * (1 - progress(fly, 0.73, 1));
            var baseAlpha = C.globalAlpha;
            C.save();
            C.globalAlpha *= fade;
            if (fly < 0.6) oval(C, '#090d1550', e.x, e.z - 3, (42 - min(20, e.h * 0.09)) * k, 5 * k);
            var ox = cx - 306 * close + adjust * (e.pilotX || 0);
            var oy = cy + close * e.exit * 442 + adjust * (e.pilotY || 0);
            C.translate(ox, oy);
            C.rotate(rot);
            C.scale(-sc, sc);
            C.translate(-r.hx, -r.hy);
            articulate(r, t, id, hard);
            C.restore();

            var drops = ['badge', r.guard ? 'spas' : 'm4'];
            for (var di = 0; di < drops.length; di++) {
                var name = drops[di];
                var m = r.groups[name] && r.groups[name][0];
                if (!m || e.ejected) continue;
                var shield = name === 'badge';
                var sign = (id % 2 ? 1 : -1) * (shield ? -1 : 1);
                var a = max(0, t - (shield ? 0.007 : 0.033));
                var w = shield ? 0.55 : 0.48;
                if (a >= w) continue;
                var grip = shield ? [0, 0] : r.guard ? [78, -30] : [58, -23];
                var mp = atPin(m, grip[0], grip[1]);
                var dx = (r.hx - mp[0]) * k;
                var ddy = (mp[1] - r.hy) * k;
                var ang = sign * (shield ? 5.2 : 12.8) * a;
                C.save();
                C.globalAlpha = baseAlpha * fade * (1 - progress(a, w - 0.15, w));
                C.translate(cx + dx + (shield ? 273 : -240) * a, cy + ddy - (shield ? 150 : 410) * a + 603 * a * a);
                C.rotate(ang);
                if (shield) {
                    // P1: 保持正水平缩放，确保脱手盾牌上“CT”字样永不镜像。
                    C.scale(k * (1 - 0.34 * sin(a * 10) * sin(a * 10)), k);
                    draw('badge');
                } else {
                    C.scale(-k, k);
                    C.translate(-mp[0], -mp[1]);
                    drawPart(m);
                }
                C.restore();
            }
        }

        function flashGun(x, y, k, dir, hot) {
            C.save();
            C.translate(x, y);
            C.scale((k || 1) * (dir || 1) * 0.47, (k || 1) * 0.47);
            muzzleJet(0, 0, hot ? 0.86 : 0.72, false, 2);
            C.restore();
        }

        function soldier(e) {
            var k = e.ejected ? e.pilotSize : infantrySize(e);
            var key = e.hitPose || groundPose(e);
            var r = rig(key);
            if (e.dead) return airborne(e, r, k);
            oval(C, '#080c1861', e.x, e.z - 4, k * (e.guard ? 34 : 43), 6 * k);
            C.save();
            C.translate(e.x, e.z);
            C.scale(-k, k);
            C.translate(r.x, -r.feet);
            dressed(key, false);
            if (e.stagger > 0) {
                light('#ffb235', 7, -24, 79, 61, 0.63);
                streak('#ffce5e', 46, -24, 91, 3.4);
            }
            if ((e.alert > 0 || e.flash > 0) && r.groups.m4) {
                var pt = atPin(r.groups.m4[0], 262, -36);
                if (e.alert > 0) light('#ff3521', pt[0], pt[1], 56, 42, 0.68);
                if (e.flash > 0) flashGun(pt[0], pt[1], 0.83, 1, true);
            }
            C.restore();
            if (e.hit > 0) light('#ffb235', e.x - 12 * k, e.z - 74 * k, 108, 103, 0.68);
        }

        // ── Cabin, Guns & Embers Baking ──
        function bakeEmbers() {
            // P1: 128x128 噪声贴图（较 192x192 少 55% 像素计算，缩放后视觉一致，显著降冷启阻塞）
            var next = rng(91455);
            var side = 128;
            var n = 64;
            var field = new Float32Array(n * n);
            for (var fi = 0; fi < field.length; fi++) field[fi] = next() - 0.5;
            function noiseAt(x, y) {
                var i = floor(x);
                var j = floor(y);
                var u = smooth(x - i);
                var v = smooth(y - j);
                var at = function (a, b) { return field[(a & 63) + (b & 63) * n]; };
                return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
            }
            for (var id = 0; id < 5; id++) {
                var layers = [soot, flames, sand].map(function (bank) {
                    var tex = layer(side, side, function () {});
                    bank.push(tex);
                    var ctx = tex.getContext('2d');
                    var pixels = ctx.createImageData(side, side);
                    return { ctx: ctx, pixels: pixels, rgba: pixels.data };
                });
                for (var i = 0; i < side * side; i++) {
                    var u = ((i % side) / side) * 2 - 1;
                    var v = (floor(i / side) / side) * 2 - 1;
                    var r = sqrt(u * u + v * v);
                    if (r >= 1) continue;
                    var x = 13 + u * 2.7 + id * 7;
                    var y = 25 + v * 2.7;
                    var n0 = noiseAt(x, y);
                    var n1 = noiseAt(2 * x, 2 * y);
                    var n2 = noiseAt(4 * x, 4 * y);
                    var n3 = noiseAt(9 * x, 9 * y);
                    var rag = n0 * 0.48 + n1 * 0.27 + n2 * 0.133 + n3 * 0.09 + (next() - 0.5) * 0.038;
                    var mass = 0.68 - r + rag;
                    var falloff = 1 - smooth(progress(r, 0.75, 1));
                    var a = smooth(progress(mass, -0.16, 0.23)) * falloff;
                    var shade = clamp(0.41 - v * 0.44 + rag * 2.12 + abs(n1) * 0.37, 0, 1);
                    var heat = clamp(0.125 + mass * 1.31 + v * 0.29 + rag * 0.77, 0, 1);
                    var j = i * 4;
                    var d0 = layers[0].rgba;
                    d0[j] = 26 + shade * 71; d0[j + 1] = 24 + shade * 63; d0[j + 2] = 25 + shade * 55; d0[j + 3] = 255 * a * (0.92 - 0.16 * shade);
                    var d1 = layers[1].rgba;
                    d1[j] = min(255, 174 + heat * 293); d1[j + 1] = min(255, 36 + heat * 260); d1[j + 2] = min(255, 5 + heat * heat * 201); d1[j + 3] = 255 * a * min(1, 0.36 + mass * 3.6);
                    var d2 = layers[2].rgba;
                    d2[j] = 152 + shade * 92; d2[j + 1] = 131 + shade * 93; d2[j + 2] = 109 + shade * 87; d2[j + 3] = 255 * a * 0.78;
                }
                for (var li = 0; li < layers.length; li++) layers[li].ctx.putImageData(layers[li].pixels, 0, 0);
            }
            caseSprite = layer(56, 24, function (c) {
                c.translate(28, 12);
                c.scale(4, 4);
                box(c, '#341e0a', -6, -2.3, 12, 4.6);
                box(c, '#dc9a3a', -5, -1.75, 10, 3);
                box(c, '#fff6b2', -5, -1.7, 10, 1.1);
                box(c, '#8b5917', 4, -2, 1.6, 4);
            });
        }

        function wingHead(c, blink) {
            var path = function (d, f, s, w) { ink(c, d, f, s, w); };
            draw('wings', 0, 0, c);
            var hair = gradient(c, -9, -69, 8, 7, [[0, '#ef91ba'], [0.31, '#dc5f9b'], [0.63, '#b54277'], [1, '#712047']]);
            path('M-21-56 Q-36-39-29-26 Q-28-14-43-10 Q-33-8-27-11 Q-32-4-39-4 Q-25 2-19-8 Q-19 9-26 12 L-21 12 L-22 22 Q-10 9-2 7 L9 1 L18-18 L44-28 Q51-54 26-68Z', '#691e48', '#25101e', 2);
            path('M-24-45 Q-21-23-35-13 L-25-17 Q-27-9-34-6 Q-17-7-20-32 L-15-29 Q-16-43-24-45 M-17-11 Q-14 4-21 10 L-12 2 L-12 6 Q-5 0-9-13Z', hair);
            path('M-27-30 Q-29-18-35-15 Q-29-19-27-30 M-21-22 Q-20-12-29-9 Q-22-15-21-22', '#f798bf');
            path('M29-39 Q38-24 39-16 Q41-8 40-2 Q51-14 44-43Z', '#882a59', '#31172b', 1.6);
            path('M-13-23 L-4-40 L32-41 L37-28 Q34-20 34-16 L41-8 Q42-6 35-5 L33-1 Q34 1 32 3 Q32 12 24 15 Q15 15 5 10 L-1 15 L-15 9 Q-9 5-11-8 Q-20-12-18-20 Q-17-24-13-23Z', '#b96655', '#321a22', 1.95);
            path('M-5-30 Q5-39 32-35 L35-28 L33-15 L40-8 L33-7 L31-3 L32-1 L30 1 Q32 10 24 13 Q13 12 3 4 L-2-8Z', '#edac89');
            path('M6-21 Q16-26 30-23 L30-15 L36-9 L29-6 L28-2 Q28 7 21 10 Q12 6 6-4Z', '#ffd5ad');
            path('M0-36 L32-38 L34-27 L29-22 L28-28 L20-22 L18-26 L6-11 L-3-6Z M3-3 Q9 5 20 10 Q9 7 3-3', '#d68672');
            path('M-14-20 Q-18-16-13-12 L-9-10 L-8-17 L-11-18 L-13-15 Q-16-17-14-20 M31-8 L38-8 L34-7 L33-5Z', '#8a4241');
            path('M20 0 Q26-2 31 0 L28 1L24 1Z M25 3 Q30 2 31 3 Q28 5 25 3', '#963c50');
            path('M22-.2L29-.7M29-13L32-10', null, '#532235', 0.83);
            path('M25 2.1L28 2.1', null, '#ffe7bc', 0.72);
            if (!blink) {
                path('M6-19 Q13-25 28-22 L27-15 Q23-10 14-12Z', '#fff1e4', '#4a2429', 1.3);
                path('M16-22 Q15-14 21-12 Q27-13 26-22Z', '#11272a', '#121823', 1.1);
                path('M18-17 L21-18 L24-17 L25-19 Q26-13 21-13 Q18-14 18-17', '#458979');
                path('M18.2-15 Q20-12 23.8-15 L22-13.1 L19-13.8Z', '#acd799');
                oval(c, '#10191d', 22, -19.2, 2.45, 3.5);
                oval(c, '#fffeea', 19.6, -20, 1.45, 1.35);
                path('M30-24 Q23-21 15-23 L4-22 L8-19 L6-19 L13-15 L11-19 Q19-22 27-21Z', '#271120');
                path('M15-10 Q21-8 25-11 M12-12L9-11', null, '#b46e66', 0.85);
            } else {
                path('M5-17L9-13Q16-10 28-16Q16-13 5-17Z', '#2e1123');
            }
            path('M6-29 Q16-31 27-25 L24-25 Q13-28 6-29Z', '#752544');
            path('M-25-28 Q-34-55-12-68 Q-4-76 11-75 Q34-74 43-53 Q51-41 45-25 Q43-17 38-13 Q41-30 35-37 Q35-33 29-22 Q30-31 26-37 Q24-30 14-24 L18-34 Q10-26 1-15 L2-25 Q-4-16-4-7 Q-11-19-10-28 L-15-24 Q-23-22-25-15 Q-27-17-25-28Z', hair, '#2b1123', 1.85);
            path('M-25-30 Q-29-53-11-66 Q5-79 24-69 Q-11-70-15-38 L-13-50 Q-20-38-25-30 M0-53 Q13-76 30-62 L20-63 Q29-57 29-41 L21-52 L19-44 L20-57 L14-45 L14-54 L6-42 L8-53 L0-44Z', '#ee87b5');
            path('M-19-55 Q-8-70 4-69 L-6-65 L-5-63 L-11-61 L-14-55Z M7-60 Q13-66 21-64 L17-61 L24-59 L14-59 L11-55 L11-59Z M30-59 L39-48 L35-49 L35-45Z', '#ffd0df');
            path('M-25-20 Q-15-31-14-44 L-10-37 L-4-49 Q-9-27-5-18 L1-28 L5-38 L5-25 L17-39 L1-19 L2-26 L-5-11 L-10-24 L-10-29 L-16-25Z M29-27 Q35-43 27-55 L35-44 Q41-39 40-21 L44-41 Q48-28 39-17 Q38-31 35-37 L30-24Z', '#82254f');
            path('M-10-26 Q-15-34-8-52 M4-36 Q1-25-5-13 M13-62 Q22-55 19-43 M33-55 Q43-43 42-32 M-24-35 Q-23-49-15-56', null, '#7a214b', 0.94);
            path('M-12-48Q-10-55-3-60L-8-53L-7-55Z M3-44 L9-53 L6-46Z M37-46 L40-40 L38-40Z', '#ffa5ce');
            oval(c, '#301b26', -11, -8, 3.2, 3.3);
            oval(c, '#cc9955', -11, -8, 2.35, 2.28);
            oval(c, '#fff5cd', -11.5, -8.84, 1.2, 1.03);
        }

        function bakeCannons() {
            var bearing = function (c, x, y, r) {
                oval(c, '#080c12', x, y, r, r);
                oval(c, '#56616a', x, y, r * 0.76, r * 0.76);
                oval(c, '#bfcad0', x - 0.24 * r, y - 0.19 * r, 0.44 * r, 0.37 * r);
                line(c, '#242932', 0.8, x - r * 0.32, y + r * 0.2, x + r * 0.38, y - r * 0.22);
            };
            var steel = function (c, y, h) {
                var stops = ['#121b25', '#adb8bc', '#525f69', '#273039', '#0c0e15', '#45505b', '#11171f'];
                var pos = [0, 0.13, 0.23, 0.42, 0.7, 0.9, 1];
                return gradient(c, 0, y, 0, y + h, stops.map(function (col, i) { return [pos[i], col]; }));
            };
            cannon.base = layer(564, 312, function (c) {
                c.scale(3, 3);
                c.translate(-650, 50);
                ink(c, 'M660 34 L663 11 L685 1 L715 4 L732 21 L777 22 L788 12 L815 12 L831 28 L827 36 L689 35 L685 40 L665 40Z', '#28313a', '#080b0f', 3);
                ink(c, 'M661 34L665 26L687 24L703 31L819 31L816 26L798 26L790 18L812 17L826 29L825 33L687 33L679 37Z', '#0d131b');
                ink(c, 'M669 16L695 7L707 9L715 24L686 22L680 31L670 30Z', steel(c, 7, 24), '#0b0f13', 1.8);
                line(c, '#8f989e', 1.5, 701, 29, 815, 29, 819, 26);
                line(c, '#76828d', 1.3, 667, 36, 680, 36);
                bearing(c, 679, 20, 5);
                bearing(c, 802, 22, 4);
                for (var x = 714; x < 798; x += 11) box(c, '#080b11', x, 30, 5, 3);
            });
            cannon.receiver = layer(555, 288, function (c) {
                c.scale(3, 3);
                c.translate(-657, 52);
                c.drawImage(images.minigun, 83, 9, 352, 279, 676, -48, 151, 81);
                ink(c, 'M680-12L696-24L787-23L801-16L796-12L716-12L708 5L676 4Z', '#181e24', '#090e13', 2.2);
                ink(c, 'M688-14L697-21L775-21L764-15L723-15L713-11Z', '#51606a');
                line(c, '#a5b3b9', 1.15, 695, -20, 770, -20);
                ink(c, 'M694-12L776-12L782-5L773 7L699 6Z', steel(c, -12, 19), '#090b10', 1.65);
                ink(c, 'M709-8L741-8L737 2L708 2Z', '#070a0e', '#859096', 0.9);
                line(c, '#d4984d', 1.62, 712, -2, 729, -2);
                for (var x = 749; x < 772; x += 5) box(c, '#121921', x, -8, 3, 10);
                ink(c, 'M670 3L694-6L707-4L712 20L691 28L667 22Z', '#343d45', '#0b0d10', 2.3);
                ink(c, 'M672 5L694-3L699 3L683 8L678 22L670 20Z', '#59656d');
                ink(c, 'M677 20L683 8L701 5L705 15L687 24Z', '#121922');
                bearing(c, 690, 14, 6.5);
                var bx = [701, 741, 777];
                for (var bi = 0; bi < bx.length; bi++) bearing(c, bx[bi], -13, 2.4);
                for (var i = 0; i < 6; i++) line(c, '#65727c', 1.2, 785 + i * 3, -10, 785 + i * 3, 9);
                ink(c, 'M807-18L813-24L823-24L830-16V17L825 23H812L807 17Z', steel(c, -24, 47), '#0b0f16', 2);
                line(c, '#141d27', 1.3, 815, -20, 815, 19);
                var by = [-17, 0, 17];
                for (var yi = 0; yi < by.length; yi++) bearing(c, 818, by[yi], 2.8);
            });
            // P1: 24 相位六管转子（较 48 相位省 50% 离屏纹理与烘焙时间，高速旋转肉眼一致）
            for (var frame = 0; frame < 24; frame++) {
                (function (fr) {
                    cannon.rotors.push(layer(396, 144, function (c) {
                        c.scale(3, 3);
                        c.translate(-821, 24);
                        var theta = (fr * TAU) / 24;
                        var holes = [];
                        for (var i = 0; i < 6; i++) {
                            var a = theta + (i * TAU) / 6;
                            holes.push({ z: cos(a), y: 12.8 * sin(a), i: i });
                        }
                        holes.sort(function (a, b) { return a.z - b.z; });
                        box(c, '#0a0f15', 823, -12.8, 110, 25.6);
                        for (var hi = 0; hi < holes.length; hi++) {
                            var h = holes[hi];
                            var v = 934 + h.z * 5;
                            box(c, '#06090f', 824, h.y - 4.5, v - 824, 9);
                            box(c, steel(c, h.y - 3.55, 7.1), 824, h.y - 3.55, v - 824, 7.1);
                            if (h.z < 0.12) box(c, '#0b111a88', 824, h.y - 4.3, v - 824, 8.5);
                            else if (h.i === 0) line(c, '#dbefff', 0.97, 829, h.y - 2.6, 915, h.y - 2.6);
                        }
                        var clamps = [[824, 11, 20], [870, 11, 19], [902, 5, 18], [917, 10, 19]];
                        for (var ci = 0; ci < clamps.length; ci++) {
                            var cx = clamps[ci][0], cw = clamps[ci][1], ch = clamps[ci][2];
                            ink(c, 'M' + cx + ' ' + (-ch) + 'h' + cw + 'v' + (ch * 2) + 'h-' + cw + 'q-9 -' + ch + ' 0 -' + (ch * 2) + 'Z',
                                steel(c, -ch, ch * 2), '#090c12', 1.65);
                            line(c, '#ced8dd', 0.85, cx - 1, 2 - ch, cx + cw - 1, 2 - ch);
                            for (var j = 0; j < 8; j++) {
                                var ca = theta + (j * TAU) / 8;
                                if (cos(ca) > 0) {
                                    var cy = sin(ca) * (ch - 1);
                                    oval(c, '#0a1017', cx + cw * 0.28, cy, cw * 0.27, 2.8 * cos(ca));
                                    if (cw >= 10) line(c, '#83939f', 0.8, cx + 1, cy + 2 * cos(ca), cx + 5, cy + 2 * cos(ca));
                                }
                            }
                        }
                        oval(c, '#11181f', 927, 0, 6, 19);
                        for (var h2 = 0; h2 < holes.length; h2++) {
                            var hObj = holes[h2];
                            var hx = 934 + hObj.z * 5;
                            box(c, '#050a0e', 926 + hObj.z * 3, hObj.y - 4.4, hx - 926 - hObj.z * 3, 8.8);
                            box(c, steel(c, hObj.y - 3.6, 7.2), 926 + hObj.z * 3, hObj.y - 3.6, hx - 926 - hObj.z * 3, 7.2);
                            oval(c, '#05080d', hx, hObj.y, 2.4, 4.5);
                            oval(c, '#849098', hx + 0.23, hObj.y, 1.84, 3.72);
                            oval(c, '#080b0e', hx + 0.51, hObj.y + 0.18, 1.28, 2.72);
                        }
                    }));
                })(frame);
            }
        }

        function bakeCoach() {
            for (var i = 0; i < 2; i++) {
                (function (blink) {
                    crewHeads.push(layer(448, 608, function (c) {
                        c.scale(4, 4);
                        c.translate(56, 88);
                        wingHead(c, blink);
                    }));
                })(i === 1);
            }
            bakeCannons();
            var glass = images.cap0;
            images.cap0 = layer(glass.width, glass.height, function (c, w, h) {
                var m = assets.map.cap0;
                c.scale(w / m[2], h / m[3]);
                c.translate(-m[0], -m[1]);
                c.beginPath();
                c.moveTo(601, 0); c.lineTo(820, 0); c.lineTo(820, 255);
                c.lineTo(462, 255); c.lineTo(462, 151); c.lineTo(610, 151);
                c.closePath();
                c.clip();
                c.globalAlpha = 0.53;
                c.drawImage(glass, m[0], m[1], m[2], m[3]);
            });
            var old = images.body0;
            images.body0 = layer(old.width, old.height, function (c) {
                c.filter = 'contrast(144%) brightness(89%) saturate(62%)';
                c.drawImage(old, 0, 0);
                c.filter = 'none';
                c.globalCompositeOperation = 'source-atop';
                var k = old.width / 986;
                c.scale(k, k);
                c.fillStyle = gradient(c, 0, 0, 0, 304, [
                    [0, '#8aa1b314'], [0.32, '#0008141e'], [0.47, '#ecf9ff0c'],
                    [0.49, '#080c15aa'], [0.64, '#0a132033'], [0.86, '#0711261f'], [1, '#020409ab']
                ]);
                c.fillRect(0, 0, 1000, 321);
                ink(c, 'M796 123L919 129L928 173L882 176L846 171L812 175L792 163Z',
                    gradient(c, 821, 127, 818, 174, [[0, '#30373c'], [0.48, '#252d34'], [0.51, '#131921'], [1, '#10151b']]));
                ink(c, 'M849 138L911 141L928 155L925 155L882 145Z', '#6c747b');
                ink(c, 'M824 168L867 165L910 170L921 175', null, '#0a0e13', 2);
                line(c, '#d1e2ed8c', 1.5, 92, 127, 193, 135, 424, 143, 627, 155);
                line(c, '#090c12', 3.2, 204, 141, 422, 148, 602, 157);
                line(c, '#bccfdd6b', 1.7, 267, 280, 599, 277, 637, 264);
                line(c, '#71879d85', 1.6, 188, 9, 351, 5, 399, 8);
                line(c, '#101622', 3, 280, 271, 404, 252, 463, 233, 529, 213);
                poly(c, '#bec8d2', 275, 260, 402, 221, 428, 200, 421, 226, 369, 234, 327, 255);
                poly(c, '#a9bac9', 411, 261, 448, 245, 483, 209, 547, 184, 517, 218, 525, 193, 483, 220, 459, 245);
                poly(c, '#9bafbf', 283, 249, 269, 216, 228, 210, 203, 184, 203, 192, 223, 216, 266, 227);
                poly(c, '#9dafbb', 379, 267, 362, 277, 414, 274, 440, 259, 423, 260);
                line(c, '#7f91a0', 1, 424, 148, 420, 220, 436, 277);
                box(c, '#0a1016', 461, 156, 52, 9);
                box(c, '#8597a5', 464, 157, 43, 2);
                for (var li = 0; li < 4; li++) line(c, '#88939e', 1, 57, 101 + li * 4, 105, 112 + li * 4);
                oval(c, '#080b0f', 316, 175, 43, 38);
                oval(c, '#889294', 316, 175, 40.5, 36);
                oval(c, '#15191c', 316, 175, 39, 34);
                oval(c, '#e9ebdc', 316, 171, 36, 26);
                c.textAlign = 'center';
                c.font = '900 40px Bahnschrift,Arial';
                c.fillStyle = '#141618';
                c.fillText('83', 316, 183);
                c.font = 'bold 7px Arial';
                c.fillStyle = '#d7d5cb';
                c.fillText('ANDY LAW', 316, 203);
            });
        }

        function cacheRaceArt() {
            var density = pixel > 1.14 ? 1.35 : 1;
            var keys = Object.keys(images);
            for (var i = 0; i < keys.length; i++) {
                var key = keys[i];
                var image = images[key];
                var factor = /^(body0|tire0|cap0)$/.test(key) ? 0.35
                    : /^(front|rear)\d+/.test(key) ? 0.56
                    : /^(g|t)\d+|^(knife|spas|m4)$/.test(key) ? 0.365
                    : /^armored-/.test(key) ? 0.68
                    : /^(jacket|arm|armR|glove|gloveR|sleeve|collar|badge|hand)$/.test(key) ? 0.46
                    : /^(lower|upper|rose)$/.test(key) ? 0.25 : 1;
                playArt[key] = factor < 1 ? reduced(image, min(0.99, density * factor)) : image;
            }
            for (var hi = 0; hi < crewHeads.length; hi++) crewHeads[hi].mini = reduced(crewHeads[hi], 0.25 * density);
            var parts = [cannon.receiver, cannon.base].concat(cannon.rotors);
            for (var pi = 0; pi < parts.length; pi++) parts[pi].mini = reduced(parts[pi], 0.39 * density);
        }

        // ── World & Gate Baking ──
        function blurTile(source, span) {
            return layer(source.width, source.height, function (c, w) {
                c.globalCompositeOperation = 'lighter';
                c.globalAlpha = 1 / 9;
                for (var i = -4; i <= 4; i++) {
                    var dx = (i * span) / 8;
                    c.drawImage(source, dx, 0);
                    if (dx !== 0) c.drawImage(source, dx - Math.sign(dx) * w, 0);
                }
            });
        }

        function stripes(c, x, y, w, h, step) {
            c.save();
            c.beginPath();
            c.rect(x, y, w, h);
            c.clip();
            box(c, '#1c2124', x, y, w, h);
            for (var i = x - step; i < x + w + h; i += step) {
                poly(c, '#eda72f', i, y + h, i + h * 0.72, y, i + h * 0.72 + step * 0.51, y, i + step * 0.51, y + h);
            }
            c.restore();
        }

        function steelPlate(c, x, y, w, h) {
            box(c, '#111923', x, y, w, h);
            box(c, '#364752', x + 2, y + 2, w - 4, h - 4);
            box(c, '#8d9994', x + 2, y + 2, w - 5, 3);
            box(c, '#1e2a31', x + 2, y + h - 7, w - 5, 5);
            var xs = [x + 10, x + w - 10];
            var ys = [y + 9, y + h - 10];
            for (var xi = 0; xi < 2; xi++) {
                for (var yi = 0; yi < 2; yi++) {
                    oval(c, '#152027', xs[xi], ys[yi], 3.8, 3.8);
                    oval(c, '#98a09a', xs[xi] + 0.2, ys[yi] - 1, 2.3, 2.3);
                }
            }
        }

        function ensureGateArt() {
            if (gateBaked || disposed) return;
            gateBaked = true;
            bg.wall = layer(900, 365, function (c, w, h) {
                box(c, '#111a29', 0, 0, w, h);
                for (var j = 0; j < 3; j++) {
                    var x = j * 300;
                    steelPlate(c, x + 2, 27, 297, 300);
                    var ys = [54, 146, 238];
                    for (var yi = 0; yi < ys.length; yi++) {
                        var y = ys[yi];
                        box(c, '#13202c', x + 15, y, 266, 75);
                        box(c, '#667880', x + 18, y + 3, 258, 6);
                        for (var k = 0; k < 8; k++) box(c, '#2e3a45', x + 19 + k * 32, y + 12, 28, 56);
                    }
                    box(c, '#ffbe56', x + 26, 132, 210, 6);
                    box(c, '#fff4aa', x + 31, 133, 200, 3);
                }
                steelPlate(c, 0, 297, 900, 68);
                stripes(c, 0, 317, 900, 19, 46);
            });
            bg.gate = layer(1250, 940, function (c, w, h) {
                var r = rng(62);
                box(c, '#101723', 30, 0, w, h);
                for (var j = 0; j < 19; j++) {
                    var x = 41 + j * 73;
                    box(c, j % 2 ? '#444f57' : '#333e47', x, 0, 72, h);
                    for (var i = 0; i < 5; i++) steelPlate(c, x + 3, i * 193, 67, 191);
                }
                box(c, '#191f26', -2, 0, 746, h);
                for (var row = 0; row < 14; row++) {
                    var y = 212 + row * 54;
                    box(c, gradient(c, 0, y, 0, y + 54, [
                        [0, '#889691'], [0.09, '#697572'], [0.15, '#485451'],
                        [0.78, '#424b4c'], [0.79, '#262e31'], [1, '#151f24']
                    ]), 66, y, 610, 53);
                }
                for (var gi = 0; gi < 2600; gi++) {
                    box(c, r() < 0.5 ? '#0b132221' : '#fff5cb1e', 30 + r() * 693, 100 + r() * 815, 2 + r() * 20, r() * 2);
                }
                var cols = [6, 663];
                for (var ci = 0; ci < cols.length; ci++) {
                    var cx = cols[ci];
                    steelPlate(c, cx, 0, 75, h);
                    for (var cy = 0; cy < h; cy += 117) steelPlate(c, cx + 6, cy, 63, 115);
                    stripes(c, cx + 10, 235, 49, h - 235, 98);
                    for (var cy2 = 212; cy2 < h; cy2 += 273) steelPlate(c, cx + 1, cy2, 72, 37);
                    box(c, '#080e13', cx + 4, 181, 66, 35);
                    box(c, '#ff4225', cx + 9, 187, 55, 15);
                }
                steelPlate(c, 76, 26, 596, 167);
                box(c, '#131d25', 90, 48, 568, 110);
                c.font = '900 53px ' + CN;
                c.fillStyle = '#ffe6a7';
                c.fillText('地下研究所', 133, 115);
                c.font = 'bold 24px ' + NUM;
                c.fillStyle = '#c59f5d';
                c.fillText('C.T    /    07', 456, 110);
                stripes(c, 76, 164, 596, 35, 60);
                c.save();
                c.translate(221, 493);
                c.rotate(-0.08);
                box(c, '#0f171b', -139, -70, 278, 145);
                box(c, '#bfbba4', -133, -64, 266, 132);
                box(c, '#8e2c24', -125, -56, 250, 117);
                c.textAlign = 'center';
                c.font = 'bold 46px ' + CN;
                c.fillStyle = '#fff2cd';
                c.fillText('禁止通行', 0, 4);
                c.font = 'bold 24px ' + NUM;
                c.fillText('KEEP   OUT', 0, 43);
                c.restore();
                var bars = [306, 674];
                for (var bi = 0; bi < bars.length; bi++) {
                    steelPlate(c, 12, bars[bi], 720, 41);
                    stripes(c, 32, bars[bi] + 8, 682, 23, 77);
                }
            });
            bg.approach = layer(820, 186, function (c, w, h) {
                steelPlate(c, 0, 9, w, h - 21);
                stripes(c, 14, 18, w - 28, 15, 43);
                stripes(c, 14, 149, w - 28, 15, 43);
                box(c, '#0d1720', 14, 38, w - 28, 105);
                box(c, '#681d1c', 24, 47, 125, 86);
                c.textAlign = 'center';
                c.fillStyle = '#fff1bc';
                c.font = 'italic 900 50px ' + NUM;
                c.fillText('07', 85, 108);
                c.font = '900 55px ' + CN;
                c.fillText('地下研究所', 361, 109);
                for (var x = 562; x < 745; x += 65) {
                    poly(c, '#ffb539', x, 56, x + 34, 56, x + 66, 89, x + 34, 122, x, 122, x + 31, 89);
                }
                var lamps = [31, 716];
                for (var li = 0; li < lamps.length; li++) {
                    box(c, '#191a21', lamps[li], 0, 74, 14);
                    box(c, '#f83422', lamps[li] + 6, 1, 62, 10);
                }
            });
            bg.ink = layer(W, H, function (c, w, h) {
                var d = rng(119);
                box(c, gradient(c, 0, 0, 0, h, [[0, '#554131'], [0.4, '#d4b57a'], [0.68, '#af915e'], [1, '#463325']]), 0, 0, w, h);
                for (var i = 0; i < 960; i++) {
                    var y = -H * 0.5 + d() * H * 1.76;
                    var x = -W * 0.6 + d() * W * 1.5;
                    var length = 330 + d() * 1101;
                    var thick = Math.pow(d(), 5) * 12 + 0.25;
                    poly(c, ['#39200e23', '#fff1be3a', '#21160e30', '#ffe3ab2e'][i % 4],
                        x, y, x + length, y + 0.19 * length, x + length * 0.23, y + 0.19 * length * 0.23 + thick);
                }
                for (var j = 0; j < 7500; j++) {
                    box(c, d() > 0.5 ? '#30171423' : '#ffecca20', d() * w, d() * h, d() * 5 + 0.4, 1);
                }
            });
        }

        function prepareWorld() {
            var roll = rng(1207);
            var r = function (a, b) { return a + (b - a) * roll(); };
            var cols = ['#ff7c23', '#ff3521', '#fef5c8', '#47dfff', '#ffb235', '#66ffc8', '#1a0d19'];
            for (var ci = 0; ci < cols.length; ci++) {
                (function (col) {
                    glow[col] = layer(128, 128, function (c) {
                        var g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
                        g.addColorStop(0, col);
                        g.addColorStop(0.2, col + '92');
                        g.addColorStop(0.5, col + '3c');
                        g.addColorStop(1, col + '00');
                        box(c, g, 0, 0, 128, 128);
                    });
                })(cols[ci]);
            }
            bg.sky = layer(W, 360, function (c) {
                box(c, '#8fa8d1', 0, 0, W, 360);
                c.drawImage(images.sky, 0, -122, W, 329);
                box(c, gradient(c, 0, 0, 0, 210, [[0, '#28598d34'], [0.5, '#8dd3fa17'], [1, '#d8eeff98']]), 0, 0, W, 360);
            });
            bg.river = layer(1704, 299, function (c, w, h) {
                for (var i = 0; i < 3; i++) c.drawImage(images['bitmap-1784'], i * 568, 0, 570, h);
                c.globalCompositeOperation = 'source-atop';
                box(c, gradient(c, 0, 0, 0, h, [[0, '#ffeac548'], [0.25, '#f8e5be26'], [0.75, '#3bb8df0c'], [1, '#2459794d']]), 0, 0, w, h);
            });
            bg.arc = layer(1296, 419, function (c, w, h) {
                for (var j = 0; j < 3; j++) c.drawImage(images['bitmap-1789'], j * 432 - 3, 0, 442, h);
                c.globalCompositeOperation = 'source-atop';
                box(c, gradient(c, 0, 0, 0, h, [[0, '#331c0b4d'], [0.43, '#4a2c1700'], [0.83, '#43291d0f'], [1, '#110e1460']]), 0, 0, w, h);
            });
            bg.asphalt = layer(2112, 461, function (c, w, h) {
                for (var j = 0; j < 3; j++) c.drawImage(images.asphalt, j * 704, 0, 705, h);
                for (var s = 0; s < 1200; s++) box(c, s % 2 ? '#19172112' : '#e4d8cc13', r(-90, w), r(0, h), r(6, 165), r(0.4, 2));
                var seams = [318, 1534];
                for (var si = 0; si < seams.length; si++) {
                    var pos = seams[si];
                    var ds = [0, 13];
                    for (var di = 0; di < 2; di++) {
                        line(c, '#18121f97', 6, pos + ds[di], 0, pos + ds[di] - 126, 461);
                        line(c, '#d2c8b045', 2, pos + ds[di] + 4, 0, pos + ds[di] - 122, 461);
                    }
                    for (var y = 36; y < 440; y += 73) {
                        var u = pos - y * 0.273;
                        box(c, '#13141b96', u - 11, y, 33, 7);
                        box(c, '#cbc5ae5c', u - 10, y + 1, 28, 1);
                    }
                }
                var ys = [116, 337];
                for (var yi = 0; yi < 2; yi++) {
                    var ly = ys[yi];
                    for (var i = 0; i < 6; i++) {
                        var x = i * 352 + (ly > 200 ? 132 : 18);
                        box(c, '#252127a0', x, ly, 33, 6);
                        box(c, '#d4c6a290', x, ly, 30, 2);
                        box(c, '#ffdf8ae0', x + 6, ly, 14, 3);
                        if (i % 3 === 0) box(c, '#e5d9b477', x + 49, ly, 113, 3);
                    }
                }
            });
            bg.rushRoad = blurTile(bg.asphalt, 16);
            bg.light = layer(W, 480, function (c, w, h) {
                box(c, gradient(c, 0, 0, 0, h, [[0, '#2c1f21bd'], [0.095, '#3c354a36'], [0.3, '#47405530'], [0.63, '#635e6228'], [1, '#211f2b94']]), 0, 0, w, h);
            });
            bg.shade = layer(W, H, function (c, w, h) {
                var g = c.createRadialGradient(w * 0.5, h * 0.53, 310, w * 0.5, h * 0.53, 838);
                g.addColorStop(0, '#18191d00');
                g.addColorStop(0.74, '#19172511');
                g.addColorStop(1, '#0c10165c');
                box(c, g, 0, 0, w, h);
                box(c, gradient(c, 0, 0, 0, 174, [[0, '#080d16a1'], [1, '#17182000']]), 0, 0, w, 174);
            });
            bg.fence = layer(1136, 84, function (c, w, h) {
                box(c, '#121728', 0, 0, w, 84);
                for (var j = 0; j < 4; j++) {
                    var x = j * 284;
                    box(c, '#566067', x + 4, 0, 55, 65);
                    box(c, '#a49b86', x + 5, 0, 8, 65);
                    box(c, '#191e2b', x + 13, 0, 8, 65);
                    box(c, '#cf591c', x + 14, 0, 34, 24);
                    box(c, '#ffd383', x + 18, 2, 28, 16);
                }
                box(c, gradient(c, 0, 22, 0, 70, [
                    [0, '#e1cfac'], [0.1, '#696c73'], [0.23, '#9f9784'], [0.31, '#332f33'],
                    [0.55, '#54535d'], [0.62, '#1b1b28'], [0.9, '#303444'], [1, '#090f1a']
                ]), 0, 22, w, 62);
                for (var i = 0; i < 16; i++) box(c, '#171e26', 71 * i, 31, 7, 4);
            });
            bg.band = layer(1512, 14, function (c, w, h) {
                box(c, '#151c26', 0, 0, w, h);
                box(c, '#9e8972', 0, 1, w, 3);
                for (var i = 0; i < 9; i++) {
                    var x = i * 168;
                    box(c, '#f4dfae', x + 5, 3, 50, 4);
                    box(c, '#525158', x, 10, 166, 3);
                }
            });
            bg.rushRail = blurTile(bg.fence, 34);
        }

        // ── Render Primitives ──
        function muzzleJet(x, y, heat, far, n) {
            if (st.streams.hot > 0.035 && x === 941) {
                for (var i = 0; i < 3; i++) {
                    var a = (st.clock * 4 + i * 0.337 + n * 0.23) % 1;
                    plume(sand, i + n, x + 17 - 190 * a, y - 33 * a, 83 + a * 114, 43 + a * 90, 0.22, (1 - a) * 0.49 * st.streams.hot);
                }
            }
            if (heat < 0.05) return;
            var v = sqrt(heat);
            var index = floor(st.clock * 120) + n;
            var size = (far ? 0.94 : 1.08) * (1.01 + 0.22 * sin(index * 14));
            C.save();
            C.translate(x, y);
            C.scale(size, size);
            C.globalAlpha = 0.68 * v + 0.27;
            C.globalCompositeOperation = 'lighter';
            light('#ff7c23', 42, 1, 250 * v + 123, 109 * v + 78, 0.95);
            light('#ffb235', 10, 0, 80 + 75 * v, 93, 0.92);
            plume(flames, index, 43, -1, 145, 72 * v, 0.05, 0.69 * v);
            var len = 74 + 140 * v;
            for (var fi = 0; fi < 13; fi++) {
                var h = sin(3 * fi + index * 2.8);
                var t = cos(fi * 15 + index * 0.7);
                var xx = fi < 9 ? len * (0.69 + t * 0.28) : 42 + 52 * t;
                var yy = h * (fi < 9 ? 34 : 76) * v;
                poly(C, fi % 3 ? '#ff7c21' : '#fdcd75', 1, h * 6, xx * 0.26, yy * 0.46 - 6, xx * 0.62, yy * 0.65 + 1, xx, yy, xx * 0.47, yy * 0.59 + 3, 10, h * 6 + 2);
            }
            poly(C, '#fff2c9', -5, 0, 32, -11, 67, -4, len * 0.82, 1, 45, 6, 21, 11);
            light('#fef5c8', 46, 1, len * 1.48, 46, 0.96);
            light('#ff7c23', -57, -3, 193, 86, 0.49);
            streak('#ffc872', 31, 2, 106, 2.8);
            C.restore();
        }

        function gunHardware(p, far, ghost) {
            var h = (far ? p.farHeat : p.nearHeat) || 0;
            var y = far ? 79 : 177;
            var f = (p.rods != null ? p.rods : (p.spin || 0)) + (far ? 6 : 0);
            var recoil = h * (far ? 5.2 : 6.4);
            C.save();
            C.translate(0, y);
            if (far) { C.translate(1, 0); C.scale(1, 0.94); }
            C.drawImage(detailArt(cannon.base), 650, -50, 188, 104);
            C.save();
            C.translate(-recoil, 0);
            var k = ((floor(f * 0.75) % 24) + 24) % 24;
            C.drawImage(detailArt(cannon.rotors[k]), 821, -24, 132, 48);
            C.drawImage(detailArt(cannon.receiver), 657, -52, 185, 96);
            if (!ghost) {
                var spin = p.turbine || 0;
                if (spin > 0.16) {
                    C.save();
                    C.globalAlpha *= spin * 0.31;
                    C.drawImage(detailArt(cannon.rotors[(k + 23) % 24]), 821, -24, 132, 48);
                    C.restore();
                }
                if (!far) {
                    ink(C, 'M688 30 Q699 20 701 10 L716 6 Q715 29 702 34Z', '#060a0d', '#121821', 2);
                    for (var n = 0; n < 6; n++) {
                        var a = (n + ((f * 0.17) % 1)) / 6;
                        var x = 698 + 11 * (1 - a * a);
                        var yy = 11 + a * 20;
                        line(C, '#bd8646', 2.4, x - 6, yy - 2, x + 4, yy + 1);
                        line(C, '#ffe1a0', 0.75, x - 6, yy - 2.5, x, yy - 0.8);
                        line(C, '#31333a', 2.8, x - 1, yy - 0.6, x + 1.4, yy + 0.23);
                    }
                }
                if (st.streams.hot > 0.06 && !(st.scene && st.scene.breakTime)) {
                    C.save();
                    C.globalCompositeOperation = 'lighter';
                    C.globalAlpha = st.streams.hot * 0.53;
                    line(C, '#ba3c16', 2, 836, -8, 915, -8);
                    line(C, '#f7822f', 1.35, 881, 7, 916, 7);
                    light('#ff7c23', 917, 0, 109, 45, 0.55);
                    C.restore();
                }
                if (h > 0.04) {
                    C.globalCompositeOperation = 'lighter';
                    light('#ff7c23', 920, 0, 134, 41, h * 0.76);
                    line(C, '#ffdf96af', 1.75, 883, -10, 938, -10);
                }
            }
            C.restore();
            C.restore();
        }

        function cabinPart(key, x, y, angle, sx, sy) {
            sy = sy == null ? sx : sy;
            C.save();
            C.translate(x, y);
            C.rotate(angle);
            C.scale(sx, sy);
            draw(key);
            C.restore();
        }

        function armSegment(k, x0, y0, x1, y1, span, width) {
            var dx = x1 - x0;
            var dy = y1 - y0;
            cabinPart(k, (x0 + x1) * 0.5, (y0 + y1) * 0.5, Math.atan2(-dx, dy), width, Math.hypot(dx, dy) / span);
        }

        function occupants(p, title, ghost) {
            var motion = st.cfg.motion;
            var yaw = p.pose || 0;
            var a = p.squash || 0;
            var rail = !title && st.scene && st.scene.tank && st.scene.tank.onRail ? st.scene.tank.dir : 0;
            var shift = motion * ((p.brake || 0) * 7 - (p.lean || 0) * 4 + a * 6);
            var bounce = (sin(st.clock * 24) * 0.91 + sin(st.clock * 15) * 0.52) * motion;
            var look = !title && st.scene && st.scene.tank && st.scene.tank.sideLock ? st.scene.tank.dir : 0;
            var pen = function (d, f, s, w) { ink(C, d, f, s, w); };
            C.save();
            C.clip(cachedPath('M473-15 L633-15 L766 45 L780 155 L698 181 L474 176Z'));
            pen('M476 116 L476 48 Q478 24 487 23 L511 22 Q525 20 530 39 L550 116Z', '#10151e', '#060c12', 3);
            pen('M479 81 L480 43 L487 26 L513 24 L518 29 L497 30 L490 44 L489 96Z', '#303c4a');
            pen('M489 40 L497 29 L512 27 M489 45 L490 69', null, '#6a7881', 1.4);
            pen('M524 122 L600 110 L656 87 L753 106 L750 173 L548 174Z', '#121922', '#060a10', 2);
            pen('M624 118L691 98L715 113L692 159L645 173L622 169Z', '#16212b');
            pen('M650 112 L670 92 L711 98 L737 120 L735 130Z', '#27343e', '#090d13');
            var handX = 625 + yaw * 3;
            var handY = 92 - yaw * 10;
            var farX = 643 - yaw * 2;
            var farY = 77 + yaw * 8;
            var shoulder = 547 + shift;
            var sy = 94 + bounce;
            armSegment('sleeve', 567 + shift, sy, 609, 99, 111, 0.46);
            armSegment('armR', farX, farY, 609, 99, 92, 0.42);
            cabinPart('jacket', 548 + shift, 125 + bounce, -0.1, 0.48, 0.534);
            pen('M637 95L680 106', null, '#080b10', 10);
            pen('M637 92L678 103', null, '#52606a', 2.4);
            C.save();
            C.translate(636, 98);
            C.rotate(0.36);
            C.beginPath();
            C.ellipse(0, 0, 10.6, 27.5, 0, 0, TAU);
            C.strokeStyle = '#080d13'; C.lineWidth = 7.8; C.stroke();
            C.strokeStyle = '#43505c'; C.lineWidth = 3.9; C.stroke();
            C.strokeStyle = '#97a6ad'; C.lineWidth = 0.86; C.stroke();
            line(C, '#171e26', 5, -10, -5, 3, 2, 5, 22);
            oval(C, '#070b12', 0, 0, 6, 9);
            oval(C, '#636c70', 0, 0, 4, 6);
            C.restore();
            cabinPart('gloveR', farX, farY, -0.37, 0.356);
            C.save();
            C.translate(559 + shift, 45 + bounce + a * 3 + (1 - sizing.crew) * 51);
            C.rotate(0.035 + shift * 0.008 + 0.038 * yaw + 0.022 * rail);
            C.scale((0.87 * sizing.crew * 94.66) / 86, (0.87 * sizing.crew * 113) / 103);
            draw('collar');
            C.restore();
            var ex = 581 + shift * 0.72;
            var ey = 117 + bounce + yaw * 3;
            armSegment('sleeve', shoulder, sy, ex, ey, 105, 0.56);
            armSegment('arm', handX - 3, handY + 2, ex, ey, 94, 0.49);
            cabinPart('glove', handX, handY, -0.28, 0.373);
            pen('M531 91Q539 76 551 86', null, '#b4b582', 1.3);
            pen('M531 91Q540 80 546 84', null, '#42432c', 1.1);
            pen('M474 176L474 103Q476 86 490 87L517 87L533 100L547 176Z', '#151c25', '#080b10', 2.4);
            pen('M479 141 L478 102 Q480 88 498 90 L508 91 L493 96 L492 151Z', '#323c44');
            var wx = 523 + shift * 1.3;
            var wy = 131 + bounce * 1.34 + a * 3 + (1 - sizing.crew) * 16;
            var w = wx - 524;
            cabinPart('rose', 530 + w, 224 + bounce, -0.1, 0.57, 0.536);
            pen('M595 178L600 147L607 139L633 140L644 156L641 177Z', '#172129', '#080d15', 2.4);
            pen('M606 147L621 146L625 157L604 158Z', '#6b7377');
            line(C, '#070a0e', 10, 608, 168, 605, 140);
            line(C, '#58636a', 3, 607, 153, 605, 141);
            oval(C, '#141820', 605, 139, 6, 4);
            oval(C, '#dd652d', 605, 138, 3.7, 1.5);
            C.save();
            C.translate(w, bounce);
            pen('M500 175L500 148Q501 138 513 134L527 130L540 134L545 142L555 148L568 177Z', '#7c244d', '#200f1d', 2);
            pen('M504 170L507 145L515 137L540 138L543 148L550 150L559 171Z', '#ad3766');
            pen('M524 151L538 155L546 170L537 161L524 154Z M542 147L549 152L551 158Z', '#de6f97');
            pen('M512 136L516 132L541 132L544 142L531 145L515 142Z', '#591734', '#28111d');
            pen('M515 141L529 145L540 143 M531 146L541 168', null, '#ffc778', 1.2);
            pen('M495 130 L503 128 L549 175 L536 176Z', '#161420', '#080c10', 1.5);
            pen('M500 131L542 174', null, '#684054', 2.1);
            C.restore();
            var elbowX = 546 + w * 0.58;
            var elbowY = 171 + bounce * 0.67;
            cabinPart('upper', 505 + w, 146 + bounce, Math.atan2(505 + w - elbowX, elbowY - 146 - bounce), 0.73, 0.55);
            cabinPart('lower', elbowX, elbowY, Math.atan2(elbowX - 596, 152 - elbowY), 0.7, (53 - w * 0.53) / 90);
            cabinPart('hand', 593, 154, -0.18, 0.51);
            pen('M595 149L604 145Q611 144 612 149L611 157L605 160L597 159Z', '#671e3e', '#241324', 1.4);
            pen('M601 149L610 148 M602 152L610 151 M603 155L610 154', null, '#c26383', 1);
            C.save();
            C.translate(wx, wy);
            C.rotate(-0.03 + shift * 0.01 + 0.058 * yaw + 0.045 * look - 0.035 * rail);
            C.scale((0.84 + 0.035 * look) * sizing.crew, 0.81 * sizing.crew);
            C.drawImage(detailArt(crewHeads[(st.clock + 1.4) % 3.76 < 0.091 ? 1 : 0]), -56, -88, 112, 152);
            C.restore();
            pen('M637 134L647 126L688 130L677 153L636 151Z', '#121a21', '#070b11', 1.6);
            pen('M643 136L648 130L682 133L679 139Z', '#39444d');
            pen('M641 141L676 143', null, '#56616a', 1.5);
            for (var li = 0; li < 3; li++) oval(C, li === 2 ? '#e7aa47' : '#809c91', 648 + li * 7, 146 + li * 0.3, 1.9, 1.32);
            pen('M474 95L501 95L489 174L475 174Z M572 98L684 106L725 170L580 177Z', '#8db8d21a');
            pen('M478 98L485 98L479 153Z M570 164L598 114L604 114L581 164Z', '#cdf1ff24');
            pen('M600 30L624 31L801 70L777 154L687 132L646 113Q659 77 600 30Z', '#97b6c333', '#1b2a36', 2.3);
            pen('M603 30L626 33L796 70 M651 113L752 145', null, '#c6d9e1', 1.7);
            pen('M637 37L682 47L728 134L697 128Z M693 50L700 51L744 125Z', '#deefff23');
            pen('M475 172L641 177L656 182L476 178Z', '#080d13', '#0a1017', 1.8);
            pen('M475 172L637 177', null, '#91a3ae', 1.25);
            if (p.muzzle > 0 && !ghost) {
                C.globalCompositeOperation = 'lighter';
                light('#ffb235', 604, 111, 275, 169, 0.29 * p.muzzle);
            }
            C.restore();
        }

        function shadow(x, z, w) {
            oval(C, '#090e195e', x - 1, z - 4, w * 0.58, w * 0.071);
            oval(C, '#0609159c', x, z - 5, w * 0.51, w * 0.05);
            oval(C, '#080e19de', x, z - 6, w * 0.41, w * 0.035);
        }

        function paintTint(p) {
            var v = p.rev || 0;
            C.save();
            C.globalCompositeOperation = 'lighter';
            oval(C, '#003fff38', -23, -4, 399, 32);
            oval(C, '#112bcc45', -39, -12, 253, 10);
            streak('#2558ff', 177, -15, 403, 7);
            streak('#207bff', 87, -14, 328, 3);
            C.globalAlpha = 0.55 + 0.19 * v;
            light('#47dfff', -42, -13, 273, 13, 0.65);
            C.restore();
        }

        function coachLight(p) {
            if (!st.cfg.motion) return;
            var d = (st.drive + p.x + 437) % 1763;
            if (d > 848) return;
            var u = 1220 - d / playerSize(p);
            C.save();
            C.clip(cachedPath('M173 99L380 87L280 157L196 153ZM243 168L683 188L652 301L295 307ZM813 110L914 132L978 181L833 192Z'));
            C.globalCompositeOperation = 'lighter';
            C.globalAlpha = (0.19 + 0.18 * p.rev + 0.14 * p.speedPulse) * st.cfg.motion;
            var glowCol = st.cam && st.cam.boss > 0.5 ? '#ffd99d' : '#acdfff';
            poly(C, glowCol + '77', u - 75, 332, u + 67, 43, u + 116, 43, u - 26, 332);
            poly(C, glowCol, u + 5, 332, u + 147, 43, u + 161, 43, u + 19, 332);
            streak(glowCol, u + 109, 186, 394, 4);
            C.restore();
        }

        function wheelFrame(t) { return ((floor(t) % 32) + 32) % 32; }

        function player(p, title, ghost) {
            var s = title ? 0.825 : playerSize(p);
            var x = p.x;
            var z = p.z;
            var w = s * 984;
            var nos = p.dash > 0;
            var hot = p.gear === 3;
            var acc = p.thrust || 0;
            var slip = p.tail || 0;
            var bob = (sin(st.clock * 24) + sin(st.clock * 15) * 0.47) * (title ? 1.65 : 1);
            if (!ghost) {
                C.save();
                C.translate(x, z);
                C.rotate(steerAngle(p));
                shadow(0, 0, w);
                var hubs = [-318, 270];
                for (var hi = 0; hi < 2; hi++) {
                    oval(C, '#090d15b3', hubs[hi] * s, -3 * s, 128 * s, 15 * s);
                    oval(C, '#060b0fe3', hubs[hi] * s, -2 * s, 60 * s, 8 * s);
                }
                if (!title && abs(slip) > 0.22) {
                    var bite = abs(slip);
                    var tail = -318 * s;
                    C.globalAlpha = bite * 0.68;
                    for (var i = 0; i < 9; i++) {
                        var u = (i / 9 + st.clock * (3.1 + i * 0.17)) % 1;
                        streak(i % 3 ? '#ff9636' : '#fffade', tail - u * (76 + i * 18), -4 - u * (1 - u) * (i * 11 + 9), 12 + 26 * u, (1 - u) * 3);
                    }
                    light(hot ? '#ff7c23' : '#ffb235', tail - 11, -4, 154, 27, 0.72);
                }
                C.restore();
            }
            C.save();
            C.translate(x, z);
            C.rotate(steerAngle(p));
            C.scale(s * (1 - 0.016 * (p.squash || 0)), s * (1 + 0.022 * (p.squash || 0)));
            if (!ghost) paintTint(p);
            if (!ghost && (abs(slip) > 0.24 || p.brake > 0.45)) {
                light('#ff3521', -419, -80, 476, 152, 0.68);
                streak('#ff562b', -416, -155, 422 + abs(slip) * 364, 17);
                streak('#ffb34f', -416, -66, 248 + abs(slip) * 258, 8);
            }
            if (p.brake > 0.45) {
                light('#ff3521', -468, -136, 325, 150, 0.98);
                streak('#ff3521', -465, -150, 478, 20);
            }
            if (!ghost) {
                if (nos || hot) {
                    var fuel = hot ? '#ff7c23' : '#47dfff';
                    var gas = hot ? '#ff8a1c' : '#55abff';
                    C.save();
                    C.globalCompositeOperation = 'lighter';
                    light(fuel, -514, -63, 341, 133, 0.73);
                    light(fuel, -430, -26, 293, 64, 0.38);
                    for (var j = 0; j < 2; j++) {
                        var v = -57 - j * 23;
                        var length = 162 + 47 * sin(st.clock * 141 + j) + 41 * hot + 132 * acc;
                        for (var m = 0; m < 9; m++) {
                            var sh = sin(st.clock * 135 + m * 9 + j) * 13;
                            poly(C, m % 3 ? '#f9f4d233' : gas + 'e6',
                                -428, v + sh * 0.36, -493, v + sh, -428 - length * (0.68 + m * 0.067), v + sh * 0.57,
                                -534, v - sh * 0.69, -429, v - 2);
                        }
                        streak(gas, -420, v, 577 + length, 9);
                        streak('#fff9ce', -421, v, 128 + length * 0.27, 7);
                    }
                    C.restore();
                }
                streak('#ff3012', -459, -188, title ? 478 : 281, nos ? 17 : 9);
                streak('#ff5818', -463, -173, title ? 346 : 244, 3);
                if (nos) {
                    streak(hot ? '#ffb83c' : '#60f5ff', -130, -92, 836, 5);
                    streak(hot ? '#ffdf77' : '#c2ffff', -311, -263, 638, 5);
                }
                if (hot) {
                    light('#ff7c23', -74, -8, 830, 68, 0.77);
                    streak('#ffb342', 366, -39, 926, 6);
                }
                light('#ff3521', -467, -6, 200, 39, 0.37);
                light('#fef5c8', 620, 3, 664, 77, 0.25);
            }
            C.translate(-518, -356);
            draw('tire0');
            var rim = wheelFrame(p.roll);
            if (rim && !ghost) {
                draw('rear' + rim);
                draw('front' + rim);
            }
            if (!ghost && !title && (p.rev > 0.12 || p.brake > 0.3)) {
                C.save();
                C.globalAlpha = clamp((p.rev || 0) * 0.68 + (p.brake || 0) * 0.35, 0.12, 0.83);
                var wheelXs = [200, 788];
                for (var wi = 0; wi < 2; wi++) {
                    var hub = wheelXs[wi];
                    oval(C, '#2534426b', hub, 280, 63, 63);
                    for (var sj = 0; sj < 5; sj++) {
                        var start = p.roll * 0.17 + sj * 1.27;
                        C.beginPath();
                        C.arc(hub, 280, 61 - (sj % 3) * 11, start, start + 0.67 + sj * 0.132);
                        C.strokeStyle = (p.brake > 0.3 || hot) && sj % 2 ? '#ff9e43' : '#bcd5dec9';
                        C.lineWidth = sj % 2 ? 7 : 3;
                        C.stroke();
                    }
                    if (p.brake > 0.24) light('#ff3521', hub, 280, 144, 144, p.brake * 0.72);
                }
                C.restore();
            }
            C.translate(499, 274 + bob + (p.squash || 0) * 7 + 2 * abs(slip));
            C.rotate(title ? 0.0015 * sin(st.clock * 16) : pitchAngle(p));
            C.translate(-499, -274);
            draw('body0');
            gunHardware(p, true, ghost);
            if (!ghost) occupants(p, title, ghost);
            if (!title && !ghost && st.scene && !st.scene.breakTime && !st.scene.end) coachLight(p);
            draw('cap0');
            gunHardware(p, false, ghost);
            if (!ghost) {
                C.save();
                C.globalCompositeOperation = 'lighter';
                light('#ff3521', 53, 171, 126, 106, 0.95);
                light('#ff3521', 50, 164, 97, 36, 0.9);
                poly(C, '#ff6b42', 44, 176, 58, 146, 61, 164, 49, 184);
                light('#fef5c8', 960, 227, 157, 91, 0.96);
                light('#ffb235', 965, 229, 405, 14, 0.7);
                line(C, '#fffcf0', 5, 936, 221, 966, 229);
                light('#ffb235', 681, 42, 324, 37, title ? 0.42 : 0.17);
                light('#ffb235', 677, 48, 134, 5, 0.54);
                C.restore();
                if (hot) {
                    streak('#ffb544', 886, 289, 625, 5);
                    streak('#ffec92', 934, 254, 346, 3);
                    light('#ffb235', 682, 292, 507, 46, 0.56);
                }
                if (!title && st.scene && !st.scene.breakTime && !st.scene.end) {
                    muzzleJet(941, 79, p.farHeat || 0, true, 1);
                    muzzleJet(941, 177, p.nearHeat || 0, false, 0);
                    if (p.muzzle > 0.06) {
                        var mv = p.muzzle;
                        C.save();
                        C.globalCompositeOperation = 'lighter';
                        light('#ff7c23', 921, 204, 226, 146, 0.53 * mv);
                        light('#ffb235', 786, 106, 325, 181, 0.23 * mv);
                        light('#ffb235', 976, 359, 429, 89, 0.4 * mv);
                        line(C, '#ffebba91', 2.3, 675, 50, 797, 79, 787, 121);
                        C.restore();
                    }
                }
            }
            C.restore();
        }

        function wreckFire(x, y, r, id) {
            var u = (st.clock * 3.8 + id * 0.37) % 1;
            var t = st.clock * 8 + id;
            var t1 = floor(t);
            plume(soot, id, x - 40 * u, y - r * 3 * u, 5.4 * r, 5.4 * r, -0.5, (1 - u) * 0.77);
            plume(flames, t1, x, y - 0.56 * r, r * 3.39, r * (3.8 + sin(t) * 0.74), -0.43, 0.88);
            light('#ff7c23', x, y, 6.35 * r, 6 * r, 0.65);
            plume(flames, t1 + 2, x + 6, y - 3, 1.8 * r, 2.25 * r, -0.38, 0.9);
        }

        function armorDamage(e) {
            var n = e.phase;
            if (n >= 1) {
                poly(C, '#747d81', 4, 108, 31, 110, 37, 116, 54, 122, 50, 139, 66, 154, 46, 179, 2, 185);
                poly(C, '#101621', 4, 108, 21, 114, 33, 115, 52, 123, 44, 140, 61, 155, 41, 176, 2, 180);
                for (var j = 0; j < 4; j++) line(C, '#56525a', 3, 10 + j * 9, 125, 10 + j * 9, 164);
                line(C, '#fc6934', 2, 6, 122, 13, 143, 30, 146, 45, 168);
            }
            if (n >= 2) {
                poly(C, '#171924', 61, 108, 83, 100, 152, 108, 171, 124, 145, 150, 148, 177, 85, 176, 78, 148, 58, 141);
                line(C, '#75818a', 2, 62, 108, 83, 100, 152, 108, 171, 124);
                for (var x = 82; x < 147; x += 14) {
                    box(C, '#343b44', x, 112, 9, 54);
                    box(C, '#c8562b', x, 129, 9, 3);
                }
                light('#ff7c23', 123, 143, 144, 91, 0.53 + 0.22 * sin(st.clock * 20));
            }
            for (var si = 0; si < e.scars.length; si++) {
                var sc = e.scars[si];
                oval(C, '#87878a', sc[0] + 1, sc[1] + 1, sc[2], sc[2] * 0.8);
                oval(C, '#16141a', sc[0], sc[1], sc[2], sc[2] * 0.77);
                if (n >= 2) oval(C, '#da4b22', sc[0], sc[1], sc[2] * 0.43, sc[2] * 0.34);
            }
            if (n === 3) {
                for (var i = 0; i < 5; i++) wreckFire(42 + i * 23, 137 + (i % 2) * 18, 21 + sin(st.clock * 21 + i) * 5, i);
            }
        }

        function vehicle(e, corpse) {
            if (e.kind !== 4) { soldier(e); return; }
            var s = e.w / 371;
            shadow(e.x, e.z, e.w);
            C.save();
            if (corpse) {
                C.translate(e.x, e.z - e.support - e.lift);
                C.rotate(e.roll);
                C.translate(0, 91 * s);
            } else {
                C.translate(e.x, e.z);
                C.rotate(e.angle + (e.stun > 0 ? 0.039 * min(1, e.stun * 3) : e.phase >= 2 ? sin(st.clock * 25) * 0.008 * (e.phase - 1) : 0));
            }
            C.scale(s, s);
            C.translate(-185, -230);
            C.save();
            C.translate(0, sin(st.clock * 17) * 0.95);
            draw('armored-body');
            if (e.scars) armorDamage(e);
            if (!corpse) {
                oval(C, '#131c26', 66, 79, 37, 9);
                line(C, '#67717b', 2, 32, 78, 55, 73, 92, 75);
                C.save();
                C.beginPath();
                C.rect(-60, -114, 242, 262);
                C.clip();
                C.translate(64, 70);
                C.scale(-0.88 * sizing.gunner, 0.88 * sizing.gunner);
                dressed('gren' + (e.toss || 0), true);
                C.restore();
                poly(C, '#243039', 25, 79, 39, 83, 95, 82, 105, 78, 105, 87, 89, 91, 39, 91, 25, 87);
                line(C, '#67808b', 1.6, 25, 79, 42, 84, 92, 83, 105, 78);
            }
            var tails = [129, 157];
            for (var ti = 0; ti < 2; ti++) {
                box(C, '#842519', 9, tails[ti], 9, 5);
                light('#ff3521', 14, tails[ti], 43, 23, 0.77);
            }
            C.restore();
            var wheels = [[52, 209], [131, 210.5], [244.5, 210]];
            for (var wi = 0; wi < 3; wi++) {
                var wx = wheels[wi][0], wy = wheels[wi][1];
                C.save();
                C.translate(wx, wy);
                if (corpse && (wx === 131 || (wx === 244.5 && e.topple))) {
                    oval(C, '#11151a', 0, 0, 21, 20);
                    oval(C, '#495664', 0, 0, 8, 8);
                } else {
                    if (e.phase === 3 && wx === 52) C.scale(1, 0.79 + sin(st.clock * 16) * 0.08);
                    C.rotate(st.drive * 0.043);
                    draw('armored-wheel', -22.5, -22.5);
                }
                C.restore();
            }
            light('#ff3521', 119, 6, 17, 18, 0.7 + 0.3 * sin(st.clock * 11));
            light('#ffb235', 322, 165, 90, 38, 0.57);
            C.restore();
            if (e.hit > 0 && !corpse) {
                C.save();
                C.globalCompositeOperation = 'lighter';
                light('#ffb235', e.x - e.w * 0.29, e.z - 45, 190, 106, (0.48 * e.hit) / 0.1);
                C.restore();
            }
        }

        function prop(o) {
            C.save();
            C.translate(o.x, o.z);
            C.scale(depth(o.z), depth(o.z));
            shadow(0, 0, 96);
            poly(C, '#1b2222', -49, -79, -35, -94, 49, -94, 49, -13, 38, 0, -49, 0);
            poly(C, '#9e8a63', -47, -78, -33, -92, 47, -92, 35, -78);
            poly(C, '#4b4c3e', 34, -77, 48, -92, 48, -15, 34, -1);
            box(C, '#666350', -46, -77, 80, 74);
            box(C, '#333834', -38, -67, 64, 57);
            box(C, '#78725a', -36, -65, 60, 53);
            for (var j = 0; j < 5; j++) box(C, '#322e247c', -34 + j * 12, -64, 2, 51);
            var posts = [-43, 26];
            for (var pi = 0; pi < 2; pi++) {
                box(C, '#282e31', posts[pi], -77, 7, 74);
                box(C, '#a69d85', posts[pi], -76, 2, 71);
            }
            box(C, '#464039', -34, -53, 55, 28);
            label('C.T', -6, -37, 22, '#f3deaf', 'center', NUM);
            for (var x = -42; x <= 21; x += 16) poly(C, '#ffbe41', x, -75, x + 9, -75, x + 3, -68, x - 6, -68);
            if (o.hit > 0) light('#ffb235', -42, -51, 93, 78);
            C.restore();
        }

        function slide(lyr, dist, y, h, dx, interval) {
            h = h == null ? lyr.height : h;
            dx = dx || 0;
            interval = interval || lyr.width;
            var left = dx - (((dist % interval) + interval) % interval);
            while (left > -510) left -= interval;
            for (var x = round(left); x < W + 755; x += interval) {
                if (x + lyr.width >= -510) C.drawImage(lyr, x, y, lyr.width + 1, h);
            }
        }

        function gateBackdrop() {
            ensureGateArt();
            var x = st.scene.gate;
            var vis = progress(3100 - x, 0, 1300);
            if (x < 3820 && x > 934) {
                var u = x - 1798;
                C.drawImage(bg.approach, u, 137);
                var blink = 0.66 + 0.33 * sin(st.clock * 24);
                var lxs = [67, 753];
                for (var li = 0; li < 2; li++) {
                    light('#ff3521', u + lxs[li], 144, 212, 118, blink);
                    light('#ff3521', u + lxs[li], 144, 330, 16, blink);
                }
            }
            if (vis <= 0) return;
            C.save();
            var left = x - 290;
            if (left < 2000) {
                box(C, '#222b34', left, 0, 1690, 356);
                box(C, '#44505a', left + 28, 18, 1690, 296);
                for (var i = 0; i < 8; i++) {
                    steelPlate(C, left + 20 + i * 185, 24, 185, 260);
                    stripes(C, left + 19 + i * 185, 269, 185, 19, 49);
                }
                var rows = [126, 166, 211];
                for (var ri = 0; ri < 3; ri++) {
                    box(C, '#151f27', left + 32, rows[ri], 1517, 17);
                    box(C, '#6a716d', left + 32, rows[ri] + 2, 1517, 3);
                }
                box(C, '#101823', left, 304, 1400, 32);
                stripes(C, left, 313, 1400, 17, 48);
            }
            box(C, '#1c222a', x - 272, -250, 1460, 252);
            for (var ux = x - 260; ux < x + 860; ux += 189) steelPlate(C, ux, -153, 188, 150);
            C.drawImage(bg.gate, x, -6);
            var al = [43, 697];
            for (var ai = 0; ai < 2; ai++) {
                var f = 0.5 + 0.44 * sin(st.clock * 17);
                light('#ff3521', x + al[ai], 189, 171, 120, f);
                light('#ff3521', x + al[ai], 189, 183, 34, 0.89);
            }
            C.restore();
        }

        function scenery(title) {
            var edge = title ? 351 : 342;
            var move = st.drive;
            var look = title ? 0 : st.cam.x - 720;
            box(C, '#839bb6', -430, -400, 2560, 505);
            C.drawImage(bg.sky, -420, -75, 2460, edge + 75);
            slide(bg.river, move * 0.086 - look * 0.914, edge * 0.289, edge * 0.883, 62);
            slide(bg.arc, move * 0.542 - look * 0.458, -20, edge + 27, 12);
            if (!title && st.cam.boss > 0.01) {
                C.save();
                C.globalAlpha = st.cam.boss * 0.81;
                box(C, '#142235b0', -460, -270, 2700, 630);
                var b = move * 0.694 - look * 0.306;
                for (var x = -(b % 656) - 656; x < W + 650; x += 656) {
                    poly(C, '#161f2a', x - 164, edge, x - 80, edge, x + 142, 50, x + 40, 50);
                    poly(C, '#52606a', x - 160, edge, x - 149, edge, x + 54, 50, x + 43, 50);
                    box(C, '#111721', x + 80, 72, 117, edge - 65);
                    box(C, '#383f47', x + 85, 72, 101, edge - 65);
                    box(C, '#5e656a', x + 85, 72, 11, edge - 65);
                    stripes(C, x + 87, 264, 98, 69, 38);
                    light('#ff7c23', x + 295, 153, 510, 380, 0.58);
                    box(C, '#f9a442', x + 204, 137, 159, 14);
                    box(C, '#fff6d5', x + 209, 139, 149, 8);
                    streak('#ffb235', x + 269, 143, 238, 8);
                }
                box(C, '#101723', -455, -295, 2650, 414);
                var ribs = [67, 87, 110];
                for (var ri = 0; ri < 3; ri++) box(C, '#37404d', -455, ribs[ri], 2650, 5);
                C.restore();
            }
            if (!title && st.stage === 2 && st.scene.gate < 4450) {
                ensureGateArt();
                C.save();
                C.globalAlpha = smooth(progress(4450 - st.scene.gate, 0, 1770));
                slide(bg.wall, move * 0.84 - look * 0.16, edge - 361);
                C.restore();
            }
            slide(bg.asphalt, move, edge, H - edge);
            if (!title) {
                var blur = st.cfg.motion * smooth(progress(st.hero.rev, 0.12, 0.85)) * 0.82;
                if (blur > 0.015) {
                    C.save();
                    C.globalAlpha = blur;
                    slide(bg.rushRoad, move, edge, H - edge);
                    C.restore();
                }
                slide(blur > 0.44 ? bg.rushRoad : bg.asphalt, move, H - 1, H - edge);
            }
            C.drawImage(bg.light, -477, edge, 2630, H - edge + 32);
            slide(bg.band, move, edge - 7);
            for (var sx = -(move % 432) - 432; sx < W + 586; sx += 432) {
                poly(C, '#100d2117', sx - 25, edge, sx + 59, edge, sx + 7, edge + 94, sx - 108, edge + 109);
                poly(C, '#1b112113', sx, edge, sx + 40, edge, sx - 31, edge + 82, sx - 78, edge + 96);
                box(C, '#201c29', sx, 782, 432, 4);
                box(C, '#e3d5b9', sx, 781, 425, 2);
            }
            if (!title) {
                var v = st.hero.rev;
                C.save();
                C.globalAlpha = 0.28 + (0.37 * v + 0.18 * st.hero.speedPulse) * st.cfg.motion;
                for (var j = 0; j < 72; j++) {
                    var gx = 1840 - ((move + j * 1367) % 2280);
                    var gy = 358 + ((j * 457) % 419);
                    box(C, j % 4 ? '#c5b8a1a0' : '#120f21c9', gx, gy, (9 + (j % 21)) * (1 + v * 4.2), j % 3 ? 0.85 : 2);
                }
                C.restore();
                var edgeYs = [371, 773];
                for (var ei = 0; ei < 2; ei++) {
                    var ey = edgeYs[ei];
                    for (var ex = -(move % 530) - 530; ex < 2130; ex += 530) {
                        box(C, '#e4dbb59c', ex, ey, 169, 3);
                        for (var k = 0; k < 3; k++) {
                            poly(C, '#ffcc67c2', ex + 178 + k * 28, ey + 5, ex + 190 + k * 28, ey - 6, ex + 209 + k * 28, ey - 6, ex + 197 + k * 28, ey + 5);
                        }
                    }
                }
                if (st.stage === 2) gateBackdrop();
            }
        }

        function bridgeRail(d) {
            if (st.cam.boss < 0.015) return;
            var front = d > 0;
            var mark = st.scene.railMark;
            var dmg = mark && mark.dir === d ? mark : null;
            var y = front ? 739 : 326;
            var post = 218;
            C.save();
            C.globalAlpha = min(1, st.cam.boss * 1.32);
            for (var u = -floor(560 / post) * post - (st.drive % post) - post; u < W + 840; u += post) {
                var x = round(u);
                var a = x + st.drive;
                var overlap = dmg && a > dmg.a - 102 && a < dmg.b + 16;
                var tear = overlap ? smooth(progress(dmg.b - a, 0, 168)) : 0;
                var bend = (front ? 1 : -1) * tear * (21 + 9 * sin((a / post) * 5));
                C.save();
                C.translate(x, y + bend);
                C.rotate((front ? 1 : -1) * tear * 0.072);
                box(C, '#101722ab', -2, 22, post + 3, 9);
                var px = [12, 125];
                for (var pi = 0; pi < 2; pi++) {
                    box(C, '#0c1523', px[pi], 0, 17, front ? 64 : 44);
                    box(C, '#596270', px[pi] + 2, 9, 6, 31);
                }
                if (tear <= 0.87) {
                    box(C, '#101924', -2, -4, post + 4, 33);
                    box(C, '#707a87', 0, -2, post + 1, 24);
                    box(C, '#bdc9cf', 0, -2, post + 1, 3);
                    box(C, '#485463', 0, 7, post + 1, 12);
                    box(C, '#9fa7a8', 0, 14, post + 1, 4);
                    box(C, '#303946', 0, 22, post + 1, 2);
                    var bx = [14, 129];
                    for (var bi = 0; bi < 2; bi++) {
                        box(C, '#252d34', bx[bi], 1, 5, 20);
                        box(C, '#cfcbbf', bx[bi] + 1, 4, 3, 4);
                    }
                    poly(C, '#18212d', 46, -1, 98, -1, 89, 21, 37, 21);
                    for (var i = 0; i < 3; i++) {
                        var h = 47 + i * 18;
                        poly(C, '#ffc452', h, 1, h + 9, 1, h - 1, 19, h - 10, 19);
                    }
                    box(C, '#291b1e', 159, 1, 37, 17);
                    box(C, '#ff5628', 162, 4, 31, 10);
                    box(C, '#ffdd92', 163, 4, 29, 3);
                    streak('#fcaa65', 177, 6, 138, 3);
                } else {
                    poly(C, '#343a42', 0, 26, 6, -10, 67, -27, 54, -10, 92, -15, 42, 10, 76, 17, 65, 26);
                    line(C, '#ffb03f', 3, 7, -10, 65, -26, 54, -10, 83, -14);
                }
                C.restore();
            }
            C.restore();
        }

        function bridgeSign() {
            var truck = st.scene.tank;
            if (!((truck && truck.phase >= 2) || st.scene.hulk)) return;
            var k = truck ? clamp((3750 - truck.hp) / 1200, 0, 1) : 1 - smooth(progress(st.scene.travel, 0, 2840));
            // P1: 推近压栏时减弱路牌透明度并微调位置，避免与顶栏提示条/炮手重叠抢焦。
            k *= clamp((1.16 - st.cam.z) / 0.16, 0.22, 1);
            if (k < 0.01) return;
            var x = 1940 - ((st.drive * 0.73) % 2570);
            C.save();
            C.globalAlpha = k;
            C.translate(x, 248);
            box(C, '#111a26', -4, -4, 376, 78);
            box(C, '#798486', 0, 0, 368, 70);
            box(C, '#203345', 3, 3, 362, 64);
            box(C, '#b33d25', 6, 6, 72, 58);
            label('07', 42, 37, 42, WHITE, 'center', NUM, 0.14);
            label('研究所', 168, 35, 38, WHITE, 'center', CN, 0.09, 900);
            for (var i = 0; i < 3; i++) {
                var q = 247 + 32 * i;
                poly(C, YELLOW, q, 11, q + 18, 11, q + 44, 35, q + 18, 59, q, 59, q + 25, 35);
            }
            light('#ff3521', 26, -5, 171, 83, 0.63 + 0.28 * sin(st.clock * 18));
            C.restore();
        }

        function steelContact() {
            var e = st.scene.tank;
            var h = st.scene.hulk;
            if (h && !h.peel && h.age > 0.15) {
                var hx = st.hero.x + bumper(st.hero) - 18;
                var hy = st.hero.z - 54;
                C.save();
                C.globalCompositeOperation = 'lighter';
                light('#ff7c23', hx, hy, 205, 110, 0.69 + 0.1 * sin(st.clock * 53));
                light('#fef5c8', hx, hy, 74, 41, 0.74);
                streak('#ffc43e', hx + 12, hy, 153, 6);
                C.restore();
            }
            if (!e || e.move !== 'press') return;
            var d = e.dir;
            var t = st.clock * 89;
            var x = e.x + e.w * 0.29;
            var y = e.z - (d > 0 ? 21 : 67);
            C.save();
            C.globalCompositeOperation = 'lighter';
            if (e.onRail) {
                light('#ff7c23', x, y, 353, 131, 0.85);
                light('#fef5c8', x, y, 183, 51, 0.8);
                for (var j = 0; j < 27; j++) {
                    var f = (j * 2.09 + st.clock * 6.7) % 1;
                    var hh = sin(j * 2.15) * 132;
                    var q = x - f * (152 + ((j * 147) % 375));
                    var z = y + f * hh + 81 * f * f - 39 * f;
                    line(C, j % 3 ? '#ff9226' : '#fff597', (1 - f) * 4 + 0.33, q, z, q + 15 + 76 * (1 - f), z - hh * 0.13);
                }
                streak('#ff902b', x + 31, y, 331, 12);
                streak('#ffe492', x + 22, y - 5, 180, 6);
            }
            var hitX = st.hero.x + 170;
            var hitY = max(st.hero.z, e.z) - 104;
            light('#ff7c23', hitX, hitY, 190, 82, 0.53 + 0.12 * sin(t));
            for (var i = 0; i < 9; i++) {
                var u = (st.clock * 5.8 + i * 0.357) % 1;
                line(C, i % 2 ? '#ff8229' : '#ffde73', 3 * (1 - u) + 0.3,
                    hitX - u * 183, hitY + u * (i * 13 - 67), hitX - u * 183 + 36, hitY + (u - 0.17) * (i * 13 - 67));
            }
            C.restore();
        }

        function fragment(q) {
            C.save();
            C.globalAlpha = clamp(q.life * 4, 0, 1);
            C.translate(q.x, q.z - 9 - q.h);
            C.rotate(q.turn);
            C.scale(q.size, q.size);
            switch (q.kind) {
                case 'rail':
                    poly(C, '#212730', -42, -11, 39, -9, 52, -3, 35, 8, -43, 11);
                    poly(C, '#95a4ae', -42, -9, 37, -8, 40, 0, 27, 5, -39, 8);
                    line(C, '#e1dbbb', 2, -39, -7, 30, -7);
                    line(C, '#333b41', 1, -42, 4, 29, 2, 43, -2);
                    poly(C, '#d7922d', -9, -6, 11, -6, 6, 2, -14, 2);
                    break;
                case 'shield':
                    C.scale(1.25, 1.25);
                    draw('badge');
                    line(C, '#191e20', 2, 10, -43, -4, -19, 5, -17, -21, 24);
                    break;
                case 'rifle':
                    C.scale(0.315, 0.315);
                    draw('m4', -60, 12);
                    break;
                case 'wheel':
                    draw('armored-wheel', -22.5, -22.5);
                    break;
                case 'wood':
                    poly(C, '#31201a', -28, -5, 17, -10, 29, -5, 14, 3, -27, 8, -18, 1);
                    poly(C, '#b28143', -26, -3, 14, -8, 25, -5, 11, 1, -23, 6, -15, 1);
                    line(C, '#e7bb77', 1, -9, -4, 17, -6);
                    break;
                case 'armor':
                    poly(C, '#101a21', -26, -27, 47, -19, 52, 5, 29, 25, -41, 19, -53, -5);
                    poly(C, '#455461', -26, -24, 44, -17, 49, 3, 28, 21, -40, 16, -50, -5);
                    line(C, '#a6a9ac', 3, -27, -23, 44, -15);
                    break;
                default:
                    poly(C, '#141f25', -21, 1, -11, -11, 15, -5, 26, 8, -8, 4);
                    poly(C, q.kind === 'brace' ? '#c4984e' : '#96acb5', -19, 0, -11, -8, 15, -4, 22, 5, -4, 1);
            }
            C.restore();
        }

        function visibleStrike(a) {
            var f = clamp(a.t / 0.19, 0, 1);
            var d = 1 - f;
            C.save();
            C.translate(a.x, a.z);
            C.rotate(a.rotation);
            C.scale(a.size, a.size);
            plume(a.steel ? soot : sand, 3, -d * 51, -10 * d, 123 + 145 * d, 115 + 134 * d, -0.28, f * 0.63);
            C.globalCompositeOperation = 'lighter';
            light('#ff7c23', 0, 0, 172 + 136 * f, 124 + 117 * f, 0.93 * f);
            light('#fef5c8', -3, 0, 166 * f, 111 * f, 1);
            var count = a.main ? 24 : a.steel ? 18 : 10;
            for (var i = 0; i < count; i++) {
                var angle = sin(i * 31 + 1.8) * (a.steel ? 1.64 : 1.22);
                var len = (a.main ? 185 : 119) * (0.6 + 0.43 * cos(i * 51));
                var dx = len * cos(angle) * (i % 4 === 0 ? 1 : -1);
                var dy = len * sin(angle);
                var k = d + 0.27;
                var b = max(0, k - 0.44 * f);
                C.globalAlpha = sqrt(f);
                line(C, i % 3 ? '#ff9e37' : '#fff7c5', 0.44 + 2.14 * f, dx * k, dy * k + 28 * d * d, dx * b, dy * b + 9 * d * d);
            }
            C.restore();
        }

        function effects() {
            for (var i = 0; i < st.particles.length; i++) {
                var p = st.particles[i];
                var a = clamp(p.t / p.max, 0, 1);
                var f = 1 - a;
                var id = round(p.max * 672);
                if (p.blast) {
                    var r = p.sz * (0.64 + f * 0.49);
                    plume(soot, 2, p.x - 30 * f, p.y - 31 * f, r * 2.69, r * 2, 0, 0.63 * a);
                    plume(flames, 1, p.x, p.y - 19 * f, 2.78 * r, 1.97 * r, -0.2, min(1, a * 1.6));
                    light('#ff7c23', p.x, p.y, r * 5.2, r * 4, a);
                    light('#fef5c8', p.x, p.y, r * 3.4 * a, r * 2.82 * a, a);
                } else if (p.dust) {
                    plume(sand, id, p.x, p.y, p.sz * (4 + 5 * f), p.sz * (2.2 + 3 * f), -0.1, 0.51 * a);
                } else if (p.smoke) {
                    var sr = p.sz * (3.21 - 0.8 * a);
                    plume(soot, id, p.x, p.y, sr * 1.35, sr * 1.17, f - 0.4, a * (p.fire ? 0.84 : 0.68));
                    if (p.fire) {
                        plume(flames, id, p.x, p.y + sr * f * 0.22, sr, sr * 0.99, f - 0.5, clamp(a * 2.1 - 0.53, 0, 1));
                        light('#ff7c23', p.x, p.y, sr * 1.7, sr, a * 0.6);
                    }
                } else {
                    C.globalAlpha = min(1, a * 2);
                    var u = 0.021 + 0.032 * a;
                    line(C, p.col, p.sz * 0.69, p.x, p.y, p.x - p.vx * u, p.y - p.vy * u);
                    if (a > 0.49) {
                        line(C, '#fff2c3', 0.83, p.x, p.y, p.x - p.vx * 0.011, p.y - p.vy * 0.011);
                        light('#ffb235', p.x, p.y, 21, 10, 0.67);
                    }
                    C.globalAlpha = 1;
                }
            }
            for (var bi = 0; bi < st.banners.length; bi++) {
                var b = st.banners[bi];
                C.save();
                C.globalAlpha = clamp(b.t * 4, 0, 1);
                label(b.txt, b.x, b.z + 1, 22, '#120d0c', 'center', NUM);
                label(b.txt, b.x, b.z, 22, b.col, 'center', NUM);
                C.restore();
            }
        }

        function flyingLead() {
            var s = st.streams;
            C.save();
            C.globalCompositeOperation = 'lighter';
            for (var i = 0; i < s.rounds.length; i++) {
                var q = s.rounds[i];
                var len = min(q.x - q.origin, q.bright ? 98 + (q.id % 4) * 14 : 54);
                if (len < 3) continue;
                C.globalAlpha = (q.bright ? 0.88 : 0.54) * clamp((q.end - q.x) / 90, 0, 1);
                var alpha = clamp((q.x - q.origin) / 118, 0, 1);
                var y = q.y;
                poly(C, '#db641878', q.x - len, y, q.x, y - 3.7, q.x + 13, y, q.x, y + 3.7);
                line(C, '#ffb040', 2.8, q.x - len * 0.67, y, q.x + 3, y);
                line(C, '#fff6c4', 1.6, q.x - len * 0.31, y, q.x + 8, y);
                if (q.bright) light('#ffb235', q.x - 7, y, 101, 21, 0.68 * alpha);
            }
            for (var gi = 0; gi < s.glints.length; gi++) {
                var a = s.glints[gi];
                var k = a.t / a.max;
                C.globalAlpha = min(1, 2 * k);
                if (a.id === 0 && k > 0.47) light('#ffb235', a.x, a.y, 141 * k, 78 * k, 0.97);
                var t = 0.055 * k;
                line(C, a.id % 2 ? '#ffab4a' : '#ffefbf', k * 2.35 + 0.45, a.x, a.y, a.x - a.vx * t, a.y - a.vy * t);
            }
            C.restore();
            for (var bi = 0; bi < s.brass.length; bi++) {
                var br = s.brass[bi];
                C.save();
                C.translate(br.x, br.y);
                C.rotate(br.a);
                C.globalAlpha = min(0.92, br.t * 6);
                C.drawImage(caseSprite, -7, -3, 14, 6);
                C.restore();
            }
        }

        function tracer(x, y, right, hot) {
            var dir = right ? 1 : -1;
            var col = hot ? '#ff472b' : '#ffd448';
            C.save();
            C.translate(x, y);
            C.scale(dir, 1);
            streak(col, 0, 0, hot ? 102 : 77, hot ? 8 : 4);
            streak('#fff8c6', 1, 0, hot ? 52 : 47, hot ? 3.2 : 1.8);
            light(hot ? '#ff3521' : '#ffb235', 0, 0, hot ? 77 : 52, hot ? 44 : 24, 0.84);
            oval(C, hot ? '#fff6bb' : '#fffddd', 0, 0, hot ? 10 : 7, hot ? 4.5 : 2.7);
            C.restore();
        }

        function grenadeFloor(g) {
            if (g.age < 0) return;
            var a = g.age / g.life;
            C.save();
            C.translate(g.x, g.z);
            C.scale(1, g.d / g.r);
            C.globalAlpha = 0.88;
            oval(C, '#ff35213d', 0, 0, g.r, g.r);
            oval(C, '#fe241d3d', 0, 0, g.r * a, g.r * a);
            C.setLineDash([9, 5]);
            C.beginPath(); C.arc(0, 0, g.r, 0, TAU); C.lineWidth = 4; C.strokeStyle = '#ff704a'; C.stroke();
            C.setLineDash([]);
            C.beginPath(); C.arc(0, 0, g.r, -PI / 2, TAU * a - PI / 2); C.lineWidth = 5; C.strokeStyle = '#ffe2a3'; C.stroke();
            line(C, '#fff3c2', 2, -21, 0, 21, 0);
            line(C, '#fff3c2', 3, 0, -21, 0, 21);
            C.restore();
        }

        function grenadeFly(g) {
            if (g.age < 0) return;
            var a = g.age / g.life;
            var hand = function (t) { return 1 - smooth(progress(t, 0, 0.1)); };
            var hx = g.hand ? g.hand.x : g.sx;
            var hy = g.hand ? g.hand.y : g.sz;
            var X = function (t) { return mix(g.sx, g.x, t) + (hx - g.sx) * hand(t); };
            var Y = function (t) { return mix(g.sz, g.z - 11, t) - sin(t * PI) * 162 + (hy - g.sz) * hand(t); };
            for (var j = 1; j <= 7; j++) {
                var f = max(0, a - j * 0.017);
                oval(C, '#ff993ea3', X(f), Y(f), 8 - j, 8 - j);
            }
            var x = X(a), y = Y(a);
            light('#ff3521', x, y, 117, 96, 0.92);
            C.save();
            C.translate(x, y);
            C.rotate(12 * a);
            box(C, '#f8cc65', -5, -18, 9, 9);
            oval(C, '#ffb645', 0, 0, 13, 14);
            oval(C, '#1e2934', 0, 0, 10, 12);
            box(C, '#ff562a', -9, -4, 18, 5);
            C.restore();
            if (g.marked) {
                var tip = simApi.arcPoint(g);
                line(C, '#ffd95e', 6, g.fromX, g.fromY, tip.x, tip.y);
                line(C, '#ffffd5', 2, g.fromX, g.fromY, tip.x, tip.y);
            } else if (simApi.canCatch(g)) {
                C.save();
                C.translate(x, y);
                C.strokeStyle = YELLOW;
                C.lineWidth = 3;
                C.beginPath(); C.arc(0, 0, 26 + 2 * sin(st.clock * 20), 0, TAU); C.stroke();
                var lbl = bindings.labels.fire;
                var bw = max(28, lbl.length * 14 + 12);
                box(C, INK, -bw / 2, -61, bw, 28);
                label(lbl, 0, -45, 21, YELLOW, 'center', NUM);
                C.restore();
            }
            if (a < 0.84) {
                var ay = g.z - 84;
                poly(C, '#2b1914de', g.x - 13, ay - 14, g.x + 13, ay - 14, g.x + 13, ay + 11, g.x, ay + 21, g.x - 13, ay + 11);
                label('!', g.x, ay, 22, '#ff8755', 'center', NUM);
            }
        }

        function speedInk() {
            var p = st.hero;
            var heat = p.gear === 3;
            var gain = st.cfg.motion;
            var power = min(0.9, 0.08 + p.rev * 0.35 + st.burst * 0.29 + (heat ? 0.17 : 0) + p.speedPulse * 0.38) * gain;
            if (power <= 0.02) return;
            C.save();
            C.globalAlpha = power * 0.86;
            var pitch = st.cam.tilt * 1.25 - p.tail * 0.016;
            C.translate(720, 405); C.transform(1, pitch, 0, 1, 0, 0); C.translate(-720, -405);
            for (var n = 0; n < 36; n++) {
                var x = W + 322 - ((st.drive * (1.27 + n * 0.013) + n * 487) % 2140);
                var y = n % 2 ? 10 + ((n * 73) % 160) : H - ((n * 61) % 100);
                streak(n % 4 === 0 ? (heat ? '#ff9636' : '#aacbda') : '#f7f6dc', x, y, 98 + n * 4 + p.rev * 96, 0.67 + (n % 3) * 0.73);
            }
            if (p.speedPulse > 0.06 || st.burst > 0.15) {
                var tire = simApi.viewPoint(p.x, p.z);
                var thrust = max(p.speedPulse, st.burst);
                C.globalAlpha = gain * thrust * 0.65;
                for (var i = 0; i < 15; i++) {
                    var k = ((st.drive * 1.76 + i * 371) % 1290) / 1290;
                    var gx = tire.x + 504 - 985 * k;
                    var gy = tire.y + 19 + ((i * 103) % 101) - p.tail * k * 118;
                    var len = (121 + 47 * (i % 4)) * (0.57 + thrust);
                    poly(C, i % 3 ? '#fff5d8' : heat ? '#ff8a28' : '#a9c8d5', gx, gy, gx - len, gy - p.tail * 23, gx - 11, gy + 1 + (i % 4));
                }
            }
            if (heat || st.burst > 0.09 || st.cam.after > 0 || p.sling > 0.18) {
                C.globalAlpha = clamp((heat ? 0.51 : 0.14) + st.burst * 0.6 + st.cam.after, 0, 0.85) * gain;
                var a = clamp(0.45 + st.burst + 0.72 * st.cam.after, 0.5, 1);
                for (var j = 0; j < 26; j++) {
                    var kk = (j * 11.57 + st.drive * 0.002) % 1;
                    var rx = j % 2 ? W + 10 : -14;
                    var ry = (j * 171 + 175 * kk) % H;
                    var dx = (rx - 853) * (0.04 + kk * 0.26) * a;
                    var dy = (ry - 478) * (0.06 + kk * 0.17) * a;
                    var r = 1 + (j % 4);
                    poly(C, j % 3 ? '#fff1c4' : heat ? '#ff8a19' : '#c9e3ef', rx, ry - r, rx - dx, ry - dy, rx, ry + r);
                }
            }
            C.restore();
        }

        function roadside() {
            var v = st.hero.rev;
            var sc = st.drive + (st.cam.x - 720) * 0.75;
            var y = H - 39 - 3 * st.cam.boss;
            C.fillStyle = '#0e1420';
            C.fillRect(0, y + 18, W, 61);
            C.save();
            C.translate(0, y);
            C.transform(1, st.cam.tilt * 0.27, 0, 1, 0, -720 * st.cam.tilt * 0.27);
            slide(st.cfg.motion * v > 0.38 ? bg.rushRail : bg.fence, sc * 1.71, -6);
            for (var j = 0; j < 8; j++) {
                var x = 1690 - ((sc * 1.71 + j * 284) % 2272);
                streak('#edd7ad', x, 20, 145 + v * 139, 2);
                streak('#fd992c', x, 11, 148 + v * 209, 4);
            }
            C.restore();
            var post = 1990 - ((sc * 2.04) % 3570);
            if (post > -100 && post < 1810) {
                C.save();
                C.globalAlpha = 0.68 * st.cfg.motion;
                var ypost = 682 - v * 34;
                for (var pi = 1; pi <= 3; pi++) {
                    var u = post + pi * 23;
                    poly(C, '#111b2961', u - 94, 810, u - 12, ypost, u + 60, ypost, u, 810);
                }
                C.translate(0, ypost - 682);
                poly(C, '#131927', post - 94, 810, post - 12, 682, post + 60, 682, post, 810);
                streak('#ffcc62', post + 29, 700, 285, 10);
                light('#ffb235', post + 20, 702, 257, 54, 0.9);
                box(C, '#ffb143', post - 6, 695, 57, 17);
                C.restore();
            }
            C.drawImage(bg.shade, 0, 0);
        }

        function foregroundShield() {
            var q = st.scene.flying;
            if (!q || !st.cfg.motion) return;
            var u = clamp(q.age / 0.45, 0, 1);
            var t = u * u;
            var pt = simApi.viewPoint(q.x, q.z);
            var x = pt.x - 205 * u - 611 * t;
            var y = pt.y + q.dir * (149 * u + 344 * t);
            if (x < -235) return;
            C.save();
            C.translate(x, y);
            C.rotate(u * 4.5 * q.dir);
            var k = 1.15 + 4.3 * t * st.cfg.motion;
            C.scale(k, k);
            C.globalAlpha = st.cfg.motion * min(1, u * 6, (1 - u) * 6);
            draw('badge');
            line(C, '#151a22', 1.4, -12, -41, 5, -10, -9, -4, 7, 43);
            C.restore();
        }

        // ── Finale Comic Panel ──
        function eyeStrip(right, t) {
            var amount = smooth(progress(t, right ? 0.91 : 0.73, right ? 1.08 : 0.9));
            if (amount <= 0) return;
            var y = 634 + (1 - amount) * 185 * (st.cfg.motion * 0.8 + 0.2);
            var edge = right
                ? [642, y, 1418, y, 1418, y + 149, 450, y + 149]
                : [22, y, 624, y, 432, y + 149, 22, y + 149];
            C.save();
            poly.apply(null, [C, '#f2dfb6'].concat(edge));
            C.lineWidth = 9;
            C.strokeStyle = '#0b0a0c';
            C.stroke();
            C.clip();
            if (right) C.drawImage(images.panel, 407, 367, 424, 57, 311, y, 1108, 149);
            else C.drawImage(images.panel, 22, 387, 311, 75, 19, y, 618, 149);
            C.restore();
        }

        function slowBlast(x, y, scale, phase) {
            var g = sin(phase * 5) * 0.09 + 1;
            C.save();
            C.translate(x, y);
            C.scale(scale * g, scale * g);
            plume(soot, 1, -48, -48, 674, 570, -0.25, 0.86);
            plume(soot, 2, 90, 32, 583, 480, 0.4, 0.84);
            for (var j = 0; j < 9; j++) {
                var a = j * 2.4;
                var r = 87 + 23 * sin(j * 51 + phase * 4);
                plume(flames, j, cos(a) * r, sin(a) * r, 217, 206, a + phase * 0.18, 0.98);
            }
            C.globalCompositeOperation = 'lighter';
            light('#ff7c23', 0, 0, 744, 638, 0.93);
            light('#fef5c8', 0, 0, 314, 323, 0.96);
            plume(flames, 2, 8, 9, 313, 284, 0.19, 0.9);
            C.restore();
        }

        function finishPanel() {
            ensureGateArt();
            var t = st.scene.breakTime;
            var pan = smooth(progress(t, 1.25, 2.035));
            var m = st.cfg.motion;
            var a = (0.18 + 0.82 * m) * (0.46 * t + 0.19 * smooth(progress(t, 0, 0.36)) + 0.65 * pan);
            var u = smooth(progress(t, 0.72, 1.08));
            var dx = pan * 356 * m;
            C.save();
            C.drawImage(bg.ink, 0, 0);
            C.translate(720, 404 - u * 42 * m);
            var zoom = 1.08 + min(0.1, t * 0.09 * m);
            C.scale(zoom, zoom);
            C.rotate(st.cfg.shake ? sin(t * 53) * 0.015 * m * max(0, 1 - t * 2.8) : 0);
            C.translate(-720, -404);
            for (var i = 0; i < 11; i++) {
                plume(soot, i, 210 + ((i * 179) % 1193) - a * (143 + i * 21), 250 + sin(42 * i) * 268 + 36 * i, 641, 336, 0.23, 0.37 + 0.08 * cos(i));
            }
            C.save(); C.translate(978 - a * 378, -211 - 181 * a); C.rotate(0.105 + a * 0.27);
            C.drawImage(bg.gate, 0, 0, 780, 349, 0, 0, 780, 349); C.restore();
            C.save(); C.translate(1014 - a * 471, 565 + a * 182); C.rotate(-0.21 + a * 0.72);
            C.drawImage(bg.gate, 0, 670, 744, 255, 0, 0, 744, 255); C.restore();
            slowBlast(1156 - a * 111, 165 - 42 * a, 0.93 + 0.32 * a, a);
            slowBlast(176 - 197 * a, 639 - 52 * a, 0.79 + 0.17 * a, a + 4);
            var d = rng(83);
            for (var di = 0; di < 63; di++) {
                var dir = d() * TAU;
                var rr = 141 + d() * 393 + (120 + 215 * d()) * a;
                C.save();
                C.translate(1005 + cos(dir) * rr - dx, 404 + sin(dir) * rr + 63 * a * a);
                C.rotate(dir + a * (d() - 0.5) * 6);
                var k = 9 + d() * 25;
                if (di % 6 === 0 && k > 24) {
                    steelPlate(C, -k, -k * 0.3, k * 2, k * 0.6);
                    stripes(C, -k, -k * 0.14, k * 2, k * 0.29, 14);
                } else {
                    poly(C, ['#251d18', '#16181b', '#595d5b'][di % 3], -k, 4, k * 0.55, -k * 0.47, k, 6, k * 0.3, k * 0.4);
                    line(C, '#ffdf9899', 1.8, -k, 4, k * 0.55, -k * 0.47, k, 6);
                }
                C.restore();
            }
            for (var j = 0; j < 68; j++) {
                var sx = 1635 - ((d() * 1830 + a * (1100 + 155 * j)) % 1830);
                var sy = d() * H;
                var len = 40 + d() * 390;
                line(C, j % 3 ? '#fff8d198' : '#33221488', d() * 1.7 + 0.4, sx, sy, sx - len, sy - 0.185 * len);
            }
            for (var fi = 0; fi < 3; fi++) {
                C.save();
                C.translate(
                    [1056 + a * 268, 942 + a * 96, 852 + a * 314][fi] - dx,
                    [213 - 303 * a + 144 * a * a, 420 - 69 * a + 228 * a * a, 583 + 283 * a + 93 * a * a][fi]
                );
                C.rotate([-1.88 - 3.13 * a, 0.31 + 1.64 * a, -0.77 + a * 2.66][fi]);
                var sc = [2.02, 2.28, 2.74][fi] + a * 0.24;
                C.scale(-sc, sc);
                var r = rig(fi === 1 ? 'shield0' : 'suit0');
                C.translate(-r.hx, -r.hy);
                articulate(r, 0.17 + a * 0.51 + fi * 0.052, fi + 1, true);
                C.restore();
            }
            C.save();
            var px = 559 + min(t, 0.83) * 83 + pan * 1182 * m;
            C.translate(px, 502 + 25 * a);
            C.rotate(0.143 + 0.087 * min(a, 1.1));
            var car = 1.39 + 0.094 * smooth(progress(t, 0, 0.5));
            C.scale(car, car);
            C.translate(-px, -502);
            player(Object.assign({}, st.hero, {
                x: px, z: 502, roll: st.drive * 0.17 + 46 * a, flash: 0, recoil: 0,
                farHeat: 0, nearHeat: 0, muzzle: 0, dash: 1, vx: 200, vz: 0, pose: 0, tail: 0, flick: 0, brake: 0, squash: 0, lean: 0.12
            }), false, false);
            C.restore();
            // P1: 破门特写盾牌旋转角控制在正读范围内，避免 CT 倒转/反读观感。
            var props = [
                ['shield', 953 + a * 141, 557 + a * 215, 0.24 + a * 0.42, 1.6],
                ['rifle', 1208 + a * 57, 378 + a * 138, -1.19 + a * 4, 2],
                ['rail', 962 - a * 179, 218 - a * 201, 1.2 + a * 3.7, 1.83],
                ['rifle', 948 - a * 142, 199 - a * 166, -0.76 - a * 2, 1.14],
                ['shield', 365 - a * 616, 582 + a * 171, -0.22 - a * 0.48, 1.78],
                ['rail', 1179 - a * 153, 562 + a * 145, -0.41 + a * 2.6, 2.45]
            ];
            for (var pi = 0; pi < props.length; pi++) {
                var pr = props[pi];
                fragment({ kind: pr[0], x: pr[1] - dx, z: pr[2], h: 0, turn: pr[3], size: pr[4], life: 1 });
            }
            C.restore();
            box(C, '#101011', 0, 0, W, 15);
            box(C, '#101011', 0, 795, W, 15);
            if (u > 0) box(C, '#111112', 0, 810 - 192 * u, W, 193 * u);
            eyeStrip(false, t);
            eyeStrip(true, t);
            if (st.productionMode && t > 0.96 && t < 1.98) {
                var tagA = min(1, progress(t, 0.96, 1.16)) * (1 - progress(t, 1.72, 1.98));
                if (tagA > 0.01) {
                    C.save();
                    C.globalAlpha = tagA;
                    box(C, '#101610de', 36, 36, 356, 40);
                    box(C, '#cbb579', 36, 36, 3, 40);
                    label('A07 · 冲破封锁线 — 地下研究所入口', 54, 56, 18, '#e8dfc5', 'left');
                    C.restore();
                }
            }
            if (t < 0.115) {
                C.save(); C.globalAlpha = 0.84 * (1 - t / 0.115); box(C, '#fff3ce', 0, 0, W, H); C.restore();
            }
            if (t > 1.66) {
                var fadeA = st.productionMode ? progress(t, 1.66, 2.06) : 0.88 * progress(t, 1.66, 2.065);
                C.save(); C.globalAlpha = fadeA; box(C, '#080c09', 0, 0, W, H); C.restore();
            }
        }

        // ── HUD & Instruments ──
        function bezel(x, y, w, h) {
            C.save();
            C.translate(x, y);
            poly(C, '#0c0c0ddb', -1, 0, w + 2, 0, w + 2, h - 6, w - 6, h + 2, -1, h + 2);
            poly(C, '#1e2123eb', 0, 0, w, 0, w, h - 8, w - 8, h, 0, h);
            box(C, '#35383ad8', 0, 0, w, 4);
            line(C, '#c9c9c4a8', 1, 0, h, 0, 0.5, w, 0.5);
            line(C, '#87898991', 1, w - 1, 0.5, w - 1, h - 8, w - 8, h - 1, 0, h - 1);
            C.restore();
        }

        function gauge(x, y, w, h, value, inkCol, divisions) {
            var px = w * clamp(value, 0, 1);
            box(C, '#42413f', x - 2, y - 2, w + 4, h + 5);
            box(C, '#090b0c', x - 2, y - 2, w + 4, h + 4);
            box(C, '#302f2e', x, y, w, h);
            box(C, inkCol, x, y, px, h);
            box(C, '#fff8dc66', x, y, px, 1.55);
            box(C, '#110a0440', x, y + h * 0.61, px, h * 0.39);
            for (var i = 1; i < (divisions || 0); i++) box(C, '#090b0cc7', round(x + (i * w) / divisions), y, 2, h);
        }

        function commandStrip(text, color) {
            C.save();
            C.font = '700 20px ' + CN;
            var w = max(220, C.measureText(text).width + 53);
            var left = 720 - w / 2;
            box(C, '#131517df', left, 103, w, 39);
            box(C, '#c64c35', left, 103, 4, 39);
            label(text, 720, 123, 20, color || WHITE, 'center');
            C.restore();
            return w;
        }

        function duelHud(note, touch) {
            var e = st.scene.tank;
            if (!e) { if (note) commandStrip(note); return; }
            var windowOpen = e.move === 'flank' && e.sideLock && armorGap(e, st.hero) < -58;
            var L = bindings.labels;
            var text = '';
            if (e.onRail) text = '护栏摩擦  ' + (floor(e.rail * 10) / 10).toFixed(1) + ' s';
            else if (windowOpen || e.move === 'press') {
                text = (e.dir < 0 ? (touch ? '向上' : L.up + ' ↑') : (touch ? '向下' : L.down + ' ↓'))
                    + (e.move === 'press' ? '   按住压向护栏' : '   切入侧撞');
            } else if (st.mines.some(simApi.canCatch)) {
                text = touch ? '轻触截雷' : '重按 ' + L.fire + ' 截雷';
            } else if (e.move === 'brake' || e.move === 'escape') {
                text = touch ? '氮气冲撞后甲' : L.boost + '   冲撞后甲';
            }
            if (text || note) {
                var w = commandStrip(text || note, e.onRail ? AMBER : windowOpen ? CYAN : WHITE);
                if (e.onRail) box(C, AMBER, 720 - w / 2, 140, w * min(1, e.rail / 0.72), 3);
            }
            if (windowOpen) {
                var pt = simApi.viewPoint(e.x + e.w * 0.55, e.z - 101);
                var x = min(W - 87, pt.x + 21);
                var y = clamp(pt.y, 292, 684);
                C.save();
                C.translate(x, y + 7 * sin(st.clock * 12));
                C.scale(1, e.dir);
                for (var i = 0; i < 2; i++) {
                    var v = i * 20;
                    poly(C, '#081927', -30, -21 + v, 0, -8 + v, 30, -21 + v, 30, -3 + v, 0, 14 + v, -30, -3 + v);
                    poly(C, CYAN, -25, -15 + v, 0, -4 + v, 25, -15 + v, 25, -6 + v, 0, 8 + v, -25, -6 + v);
                }
                C.restore();
            }
        }

        function hud(touch) {
            var p = st.hero;
            var s = st.scene;
            var g = p.gear;
            bezel(32, 29, 376, 89);
            box(C, '#0b0b0b', 43, 40, 64, 66);
            box(C, '#d8d5c7', 45, 42, 60, 62);
            box(C, '#181a1d', 45, 83, 60, 21);
            label('83', 75, 65, 38, INK, 'center', NUM, 0.09, 900);
            label('GEAR', 68, 95, 12, BONE, 'center', NUM);
            label(String(g), 94, 95, 17, g === 3 ? AMBER : WHITE, 'center', NUM);
            for (var i = 0; i < 3; i++) box(C, i < g ? (g === 3 ? '#ef673d' : AMBER) : '#4c4a47', 45 + i * 21, 109, 18, 4);
            label('耐久', 138, 55, 18, BONE, 'center');
            label('氮气', 138, 87, 18, BONE, 'center');
            gauge(171, 48, 164, 14, p.hp / 100, p.hp <= 30 ? '#f43823' : '#c74732', 10);
            gauge(171, 81, 164, 12, p.dash ? 1 : p.charge, p.dash ? '#b0e7f3' : '#538fb5', 5);
            label(p.hp, 392, 56, 24, p.hp <= 30 ? RED : WHITE, 'right', NUM);
            label(p.dash ? '冲刺' : p.charge >= 1 ? '就绪' : round(p.charge * 100) + '%', 392, 88, 17, CYAN, 'right', CN);
            if (g) box(C, g === 3 ? AMBER : CYAN, 117, 110, 269 * clamp(p.holdHeat / 3.38, 0, 1), 2);

            var boss = st.stage === 1;
            var last = st.stage === 2;
            var hp = max(0, s.tank ? s.tank.hp : (s.spawn ? 0 : 5000));
            var end = p.x + bumper(p);
            var v = boss ? hp / 5000 : last ? 1 - (s.gate - end) / max(1, s.distance - end) : s.travel / ROAD_END;
            bezel(508, 29, 424, 66);
            label('0' + (1 + st.stage), 538, 58, 25, AMBER, 'center', NUM, 0.06);
            box(C, '#797a7899', 562, 42, 1, 27);
            label(s.name, 580, 56, 22, WHITE);
            if (boss) label(hp ? round(hp) + '  /  5000' : '击破', 911, 57, hp ? 23 : 19, AMBER, 'right', hp ? NUM : CN);
            else if (last) label(s.hulk && !s.hulk.peel ? '残骸开路' : s.lines ? '突破 ' + s.lines + ' 排' : '冲进研究所', 911, 57, 19, AMBER, 'right');
            else {
                label('击破', 777, 56, 17, ALLOY);
                label(pad(st.run.roadHits) + (st.run.roadHits >= 30 ? '' : ' / 30'), 912, 57, 24, AMBER, 'right', NUM);
            }
            gauge(525, 77, 388, 6, v, boss ? '#df603d' : '#e7c287', boss ? 10 : 0);

            bezel(993, 29, 217, 66);
            if (st.productionMode) {
                label('用时', 1030, 51, 16, ALLOY, 'center');
                label(timeText(st.run.elapsed), 1194, 53, 31, WHITE, 'right', NUM, 0.04, 800);
                line(C, '#6d706f98', 1, 1015, 71, 1194, 71);
                var subStat = '击破 ' + pad(st.run.kills) + (st.run.retries ? '  ·  重试 ' + st.run.retries : '');
                label(subStat, 1194, 82, 16, ALLOY, 'right', CN);
            } else {
                label('得分', 1030, 51, 16, ALLOY, 'center');
                label(String(round(s.points)).padStart(6, '0'), 1194, 53, 31, WHITE, 'right', NUM, 0.05, 800);
                line(C, '#6d706f98', 1, 1015, 71, 1125, 71);
                label(timeText(st.run.elapsed), 1194, 81, 18, ALLOY, 'right', NUM);
            }

            var y = 124;
            if (st.run.combo > 1) {
                C.save();
                C.globalAlpha = clamp(st.run.comboTime * 4, 0, 1);
                var hot = st.run.combo >= 10;
                var u = clamp(s.comboPop / 0.24, 0, 1);
                C.translate(1407, 135);
                box(C, '#141415e6', -160, -31, 160, 55);
                label(pad(st.run.combo), -75, -1, 43 + 7 * u, hot ? AMBER : WHITE, 'right', NUM, 0.1, 900);
                label('连撞', -18, -2, 20, BONE, 'right');
                box(C, hot ? '#da6038' : AMBER, -151, 24, (151 * st.run.comboTime) / CHAIN_TIME, 3);
                C.restore();
                y = 187;
            }
            var note = s.callout > 0 ? s.award : '';
            if (s.clashTime > 0 && s.clash) note = s.clash;
            if (note) {
                C.save();
                C.globalAlpha = min(1, max(s.callout, s.clashTime || 0) * 6);
                C.font = '700 19px ' + CN;
                var nw = C.measureText(note).width + 46;
                box(C, '#151517dd', 1407 - nw, y - 18, nw, 35);
                box(C, '#db6a41', 1404, y - 18, 3, 35);
                label(note, 1390, y, 19, AMBER, 'right');
                C.restore();
            }
            var cmdNote = s.advice > 0 ? s.adviceText : '';
            var L = bindings.labels;
            if (!cmdNote && !s.end) {
                if (!st.stage) {
                    if (s.time < 1.89) cmdNote = touch ? '拖动连射，撞开保安' : '按住 ' + L.fire + ' + ' + L.boost + '　扫射突围';
                    else if (s.time < 4.28) cmdNote = touch ? '侧撞保安，连撞补充氮气' : L.up + ' / ' + L.down + ' 切入队列　连续侧撞升档';
                    else if (!st.productionMode && s.travel > 18400 && s.travel < 20600 && st.run.roadHits < 30) cmdNote = '击破 30 人可得额外加分';
                } else if (st.stage === 2 && s.time < 1.5 && !s.triggered) {
                    cmdNote = touch ? '氮气冲过封锁线' : '按住 ' + L.boost + '　冲过封锁线';
                }
            }
            if (st.stage === 1) duelHud(cmdNote, touch);
            else if (cmdNote) commandStrip(cmdNote);
        }

        function forecast() {
            var front = st.hero.x + bumper(st.hero);
            var pace = st.scene.roadSpeed + max(0, st.hero.vx);
            var out = [];
            var all = st.enemies.concat(st.road);
            for (var i = 0; i < all.length; i++) {
                var o = all[i];
                if (o.dead) continue;
                var t = (o.x - front - o.w * 0.45) / (pace + (o.sprinting ? 93 : o.walking ? 27 : 0));
                if (t < 0 || t > WARNING_TIME) continue;
                var a = simApi.viewPoint(o.x, o.z - 43);
                if (a.x < W + 6) continue;
                var y = clamp(a.y - (a.x - W) * Math.tan(st.cam.tilt), 246, 737);
                out.push({ o: o, t: t, y: y, x: a.x });
            }
            out.sort(function (a, b) { return a.t - b.t; });
            var row = [];
            for (var ri = 0; ri < out.length; ri++) {
                var item = out[ri];
                if (row.length && item.t - row[0].t > 0.225) break;
                if (!row.some(function (k) { return abs(k.y - item.y) < 38; })) row.push(item);
            }
            for (var wi = 0; wi < row.length; wi++) {
                var it = row[wi];
                var isBox = it.o.kind === 'box';
                var col = it.o.kind === 2 ? CYAN : isBox ? '#ff9445' : YELLOW;
                var len = 48 + clamp((0.59 - it.t) * 94, 0, 35);
                C.save();
                C.translate(W, it.y);
                C.globalAlpha = min(0.95, (WARNING_TIME - it.t) * 11, (it.x - W) / 50);
                if (isBox) {
                    skewBox(-115, -18, 123, 36, '#101822ef', 8);
                    label('路障', -96, 0, 19, col);
                } else {
                    poly(C, '#0f141fe5', 0, -14, -43, -14, -54, 0, -43, 14, 0, 14);
                    poly(C, col, -len - 34, 0, -40, -2, -40, 2);
                }
                var offs = [0, 16];
                for (var oi = 0; oi < 2; oi++) {
                    var offset = offs[oi];
                    poly(C, col, -10 - offset, -9, -18 - offset, -9, -26 - offset, 0, -18 - offset, 9, -10 - offset, 9, -18 - offset, 0);
                }
                C.restore();
            }
        }

        function homeScene() {
            scenery(true);
            vehicle({ x: 1184 + sin(st.clock * 0.8) * 16, z: 387, w: 407, kind: 4, id: 0, toss: 17, hit: 0, angle: 0, phase: 0 }, false);
            soldier({ x: 884, z: 391, kind: 2, hit: 0, id: 2 });
            soldier({ x: 704, z: 398, kind: 1, hit: 0, id: 1, guard: true, walking: true });
            var p = { x: 974, z: 674, dash: 0, roll: st.drive * 0.09, spin: 0, flash: 0 };
            for (var i = 0; i < 24; i++) {
                var x = 1440 - ((st.drive * (1.4 + (i % 5) * 0.12) + i * 557) % 1640);
                var y = 445 + ((i * 53) % 238);
                streak(i % 3 === 0 ? '#fc873e' : '#e4e6dd', x, y, 60 + i * 6, i % 3 === 0 ? 1.2 : 0.45);
            }
            player(p, true, false);
            for (var j = 0; j < 15; j++) {
                var a = (st.clock * (1.25 + (j % 4) * 0.15) + j * 0.277) % 1;
                var sx = 755 - a * (263 + (j % 7) * 33);
                var sy = 645 - a * (1 - a) * ((j * 57) % 151);
                C.globalAlpha = (1 - a) * 0.85;
                streak('#ff8b2d', sx, sy, 29, 1 + (j % 2));
                light('#ff7c23', sx, sy, 21, 8);
            }
            C.globalAlpha = 1;
        }

        function paintScene() {
            var p = st.hero;
            var c = st.cam;
            C.save();
            var shakeAmount = st.cfg.shake ? st.shake * st.cfg.motion : 0;
            C.translate(720 + c.kx + shakeAmount * sin(st.clock * 139) * 0.54, 405 + c.ky + shakeAmount * cos(st.clock * 178) * 0.44);
            C.rotate(c.tilt + c.twist);
            C.scale(c.z, c.z);
            C.translate(-c.x, -c.y);

            scenery(false);
            bridgeSign();
            bridgeRail(-1);
            for (var mi = 0; mi < st.marks.length; mi++) {
                var m = st.marks[mi];
                var mk = m.t / 0.61;
                line(C, 'rgba(24,18,18,' + mk * 0.61 + ')', 8, m.x, m.y, m.x + m.dx, m.y + m.dy);
                line(C, 'rgba(24,18,18,' + mk * 0.33 + ')', 5, m.x, m.y - 17, m.x + m.dx, m.y - 17 + m.dy);
                if (m.hot && mk > 0.65) line(C, 'rgba(255,165,60,' + (mk - 0.65) + ')', 3, m.x, m.y - 4, m.x + m.dx, m.y + m.dy - 4);
            }
            for (var ei = 0; ei < st.enemies.length; ei++) {
                var en = st.enemies[ei];
                if (!en.alert) continue;
                var mz = sentryMuzzle(en);
                C.save(); C.globalAlpha = 0.63 + 0.2 * sin(st.clock * 23); C.setLineDash([10, 12]);
                line(C, '#ff5d36', 2, mz.x, mz.y, 0, en.z - 42 - (en.x - 70) * en.slope); C.restore();
            }
            for (var gi = 0; gi < st.mines.length; gi++) grenadeFloor(st.mines[gi]);
            if (!st.scene.end) {
                var ax = p.x + bumper(p);
                var cand = st.enemies.filter(function (e) { return abs(p.z - e.z) < (e.kind === 4 ? 63 : 45) && e.x > ax; })
                    .sort(function (a, b) { return a.x - b.x; })[0];
                var ay = mount(p, 941, 177, true).y;
                var alen = cand ? max(0, cand.x - cand.w / 2 - ax) : 196;
                C.save(); C.setLineDash([11, 12]); line(C, cand ? '#ffdf688e' : '#d4ebfa63', 1.6, ax, ay, ax + alen, ay); C.restore();
                if (cand && cand.x < W + 50 && alen > 32) line(C, '#ffd34e', 3, ax + alen - 14, ay - 10, ax + alen - 4, ay, ax + alen - 14, ay + 10);
            }
            var order = [p].concat(st.enemies, st.road, st.wrecks, st.scene.hulk ? [st.scene.hulk] : []);
            order.sort(function (a, b) {
                return (a.z + (a.flyBy && a.age > 0.11 && st.cfg.motion > 0 ? 580 : 0))
                    - (b.z + (b.flyBy && b.age > 0.11 && st.cfg.motion > 0 ? 580 : 0));
            });
            for (var oi = 0; oi < order.length; oi++) {
                var obj = order[oi];
                if (p === obj) {
                    for (var ti = 0; ti < p.trail.length; ti++) {
                        var tr = p.trail[ti];
                        C.globalAlpha = clamp((1 - (st.clock - tr.time) / 0.123) * (p.gear === 3 ? 0.205 : 0.118) * st.cfg.motion, 0, 1);
                        player(Object.assign({}, tr, { x: tr.x - (st.drive - tr.roadAt) * (0.47 + 0.23 * p.speedPulse) }), false, true);
                    }
                    C.globalAlpha = 1;
                    if (st.scene.end !== 0 && p.hp <= 0) {
                        C.save(); C.translate(p.x, p.z); C.rotate(-0.075); C.translate(-p.x, -p.z); player(p, false, false); C.restore();
                    } else {
                        if (p.recover > 0 && st.hurt > 0 && sin(p.recover * 49) > 0 && !p.dash) C.globalAlpha = 0.61;
                        player(p, false, false);
                        C.globalAlpha = 1;
                    }
                } else if (typeof obj.kind === 'string') {
                    prop(obj);
                } else {
                    vehicle(obj, obj.dead);
                }
            }
            bridgeRail(1);
            steelContact();
            for (var ai = 0; ai < st.enemies.length; ai++) {
                var ae = st.enemies[ai];
                if (ae.alert > 0) {
                    var mx = ae.x, my = ae.z - 140 * infantrySize(ae);
                    poly(C, '#22252c', mx - 17, my, mx, my - 30, mx + 17, my);
                    poly(C, '#ffaf31', mx - 14, my - 2, mx, my - 27, mx + 14, my - 2);
                    label('!', mx, my - 11, 18, INK, 'center', NUM);
                }
            }
            flyingLead();
            for (var bi = 0; bi < st.incoming.length; bi++) {
                var inc = st.incoming[bi];
                var ia = min(1, inc.age / 0.24);
                C.save();
                var idx = (inc.muzzle.x - (inc.x - inc.vx * inc.age)) * (1 - ia);
                C.translate(inc.x + idx, inc.z - mix(inc.z - inc.vx * inc.age * inc.slope - inc.muzzle.y, 42, ia));
                C.rotate(Math.atan(inc.slope));
                tracer(0, 0, false, true);
                C.restore();
            }
            for (var gf = 0; gf < st.mines.length; gf++) grenadeFly(st.mines[gf]);
            for (var pi = 0; pi < st.pieces.length; pi++) {
                var pq = st.pieces[pi];
                if (pq.kind !== 'shield' && pq.kind !== 'rifle') fragment(pq);
            }
            for (var si = 0; si < st.strikes.length; si++) visibleStrike(st.strikes[si]);
            effects();
            if (!(st.stage === 2 && st.scene.gate < 2800)) {
                var gx = 2140 - (st.drive % 3170);
                if (gx >= -560) {
                    C.save();
                    C.globalAlpha = (0.56 + 0.23 * st.cam.boss) * (0.38 + 0.62 * st.cfg.motion);
                    var goffs = [0, 97, 267];
                    for (var goi = 0; goi < 3; goi++) {
                        var gu = gx + goffs[goi];
                        poly(C, '#0c16296b', gu, 343, gu + 61, 343, gu - 178, 931, gu - 237, 931);
                    }
                    C.restore();
                }
            }
            C.restore();
            roadside();
            speedInk();
            if (st.stage === 2) foregroundShield();
            if (st.flash > 0) box(C, 'rgba(255,187,74,' + st.flash * 0.58 + ')', 0, 0, W, H);
            if (st.hurt > 0 || p.hp <= 25) {
                var amount = max(st.hurt, 0.07 + 0.052 * sin(st.clock * 5));
                box(C, 'rgba(255,35,10,' + amount * 0.65 + ')', 0, 0, 140, H);
                box(C, 'rgba(255,35,10,' + amount * 0.65 + ')', W - 140, 0, 140, H);
            }
            if (!st.stage) forecast();
        }

        function setPixelDensity(scaleFactor) {
            var next = clamp((scaleFactor || 1) * (window.devicePixelRatio || 1), 0.65, 1.5);
            if (abs(next - pixel) < 0.02 && canvas.width > 0) return;
            pixel = next;
            canvas.width = round(W * pixel);
            canvas.height = round(H * pixel);
            C.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
        }

        function init() {
            prepareWorld();
            bakeCoach();
            cacheRaceArt();
            bakeEmbers();
            simApi.setResolvers({
                groundPose: groundPose,
                sentryMuzzle: sentryMuzzle,
                throwPin: throwPin
            });
        }

        function paint(touch) {
            if (disposed || st.mode === 'loading') return;
            inRace = true;
            if (st.mode === 'home') homeScene();
            else if (st.scene && st.scene.breakTime) finishPanel();
            else if (st.scene && st.hero && st.cam) {
                paintScene();
                hud(!!touch);
            }
            inRace = false;
        }

        function shrinkCanvas(c) {
            if (c && typeof c.width === 'number') { c.width = 0; c.height = 0; }
        }

        function dispose() {
            if (disposed) return;
            disposed = true;
            Object.keys(bg).forEach(function (k) { shrinkCanvas(bg[k]); delete bg[k]; });
            Object.keys(glow).forEach(function (k) { shrinkCanvas(glow[k]); delete glow[k]; });
            Object.keys(playArt).forEach(function (k) { if (playArt[k] !== images[k]) shrinkCanvas(playArt[k]); delete playArt[k]; });
            crewHeads.forEach(function (c) { shrinkCanvas(c.mini); shrinkCanvas(c); });
            crewHeads.length = 0;
            [cannon.base, cannon.receiver].concat(cannon.rotors).forEach(function (c) {
                if (c) { shrinkCanvas(c.mini); shrinkCanvas(c); }
            });
            cannon.base = cannon.receiver = null;
            cannon.rotors.length = 0;
            [soot, flames, sand].forEach(function (arr) { arr.forEach(shrinkCanvas); arr.length = 0; });
            shrinkCanvas(caseSprite); caseSprite = null;
            Object.keys(streakCache).forEach(function (k) { shrinkCanvas(streakCache[k]); delete streakCache[k]; });
            pathCache = Object.create(null);
            poseCache.clear();
            shrinkCanvas(canvas);
        }

        return {
            init: init,
            paint: paint,
            setPixelDensity: setPixelDensity,
            dispose: dispose
        };
    }

    return { createRenderer: createRenderer };
});
