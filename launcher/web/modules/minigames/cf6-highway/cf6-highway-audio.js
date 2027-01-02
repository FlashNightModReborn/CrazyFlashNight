/* global window */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwayAudio = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var min = Math.min;
    var sin = Math.sin;

    function randomRange(l, h) {
        return l + (h - l) * Math.random();
    }

    function makeGuns(ac, output, banks) {
        var rotors = [];
        var round = 0;

        function playCut(buffer, level, rate, offset, pan, delay, len) {
            if (!buffer) return;
            len = len || 0;
            var t = ac.currentTime + delay;
            var source = ac.createBufferSource();
            var gain = ac.createGain();
            source.buffer = buffer;
            source.playbackRate.value = rate;
            source.loop = !len;
            var filter = ac.createBiquadFilter();
            filter.type = 'highpass';
            filter.frequency.value = !len ? (pan < 0 ? 88 : 124) : 65;
            source.connect(filter).connect(gain);
            if (ac.createStereoPanner) {
                var side = ac.createStereoPanner();
                side.pan.value = pan;
                gain.connect(side).connect(output);
            } else {
                gain.connect(output);
            }
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.linearRampToValueAtTime(level, t + (len ? 0.002 : 0.026));
            if (len) {
                gain.gain.setValueAtTime(level, t + len * 0.62);
                gain.gain.linearRampToValueAtTime(0.0001, t + len);
            } else {
                rotors.push({ source: source, gain: gain });
            }
            try {
                source.start(t, offset);
                if (len) source.stop(t + len + 0.002);
            } catch (ignore) {}
        }

        function fire() {
            var first = !rotors.length;
            if (first) {
                playCut(banks.loop, 0.218, 0.984, 0, -0.26, 0, 0);
                playCut(banks.loop, 0.152, 1.035, 0.462, 0.26, 0.014, 0);
            }
            playCut(banks.main, first ? 0.59 : 0.41, 0.964 + 0.023 * (round % 4), 0.144, -0.24, 0, 0.1);
            playCut(banks.main, first ? 0.42 : 0.31, 1.11 + 0.025 * (round % 5), 0.145, 0.24, 0.054, 0.083);
            round++;
        }

        function release(tail) {
            if (!rotors.length) return;
            var t = ac.currentTime;
            for (var i = 0; i < rotors.length; i++) {
                var item = rotors[i];
                try {
                    item.gain.gain.setTargetAtTime(0.0001, t + 0.018, 0.013);
                    item.source.stop(t + 0.083);
                } catch (ignore) {}
            }
            rotors.length = 0;
            if (tail) playCut(banks.tail, 0.42, 1.08, 0, -0.07, 0, 1.12);
        }

        return { fire: fire, release: release };
    }

    /**
     * 车战独立 SFX 音频控制器（纯 Web Audio；BGM 继续由宿主 Native Audio v2 / AS2 播放，不播 file://）。
     * 必须配对调用 dispose() 释放 AudioContext 和持续振荡器。
     */
    function createAudio(sfxBuffersPromiseMap, initialHostSfxEnabled) {
        var banks = {};
        var lastSample = {};
        var guns = null;
        var metalIndex = 0;
        var ac = null;
        var output = null;
        var noise = null;
        var engine = null;
        var engine2 = null;
        var air = null;
        var motor = null;
        var wind = null;
        var windTone = null;
        var low = null;
        var userEnabled = true;
        var hostSfxEnabled = initialHostSfxEnabled !== false;
        var fxLevel = 0.8;
        var disposed = false;
        var rawBuffers = sfxBuffersPromiseMap || {};

        function isAudible() {
            return !disposed && userEnabled && hostSfxEnabled;
        }

        function applyOutputGain() {
            if (!ac || !output || disposed) return;
            var target = isAudible() ? (0.55 * fxLevel) / 0.8 : 0;
            try {
                output.gain.setTargetAtTime(target, ac.currentTime, 0.025);
            } catch (ignore) {}
        }

        function decodeRawBanks() {
            if (!ac || disposed) return;
            var names = Object.keys(rawBuffers);
            for (var i = 0; i < names.length; i++) {
                (function (name) {
                    var ab = rawBuffers[name];
                    if (!ab || banks[name]) return;
                    // slice(0) avoids detached ArrayBuffer if reopened
                    var copy = ab.slice ? ab.slice(0) : ab;
                    try {
                        ac.decodeAudioData(copy).then(function (decoded) {
                            if (!disposed) banks[name] = decoded;
                        }).catch(function () {});
                    } catch (ignore) {}
                })(names[i]);
            }
        }

        function wake() {
            if (disposed || !isAudible()) return;
            var AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
            if (!AC) return;
            try {
                if (!ac) {
                    ac = new AC();
                    output = ac.createGain();
                    output.gain.value = (0.55 * fxLevel) / 0.8;
                    guns = makeGuns(ac, output, banks);
                    var limiter = ac.createDynamicsCompressor();
                    limiter.threshold.value = -12;
                    limiter.knee.value = 10;
                    limiter.ratio.value = 6;
                    limiter.release.value = 0.13;
                    limiter.attack.value = 0.004;
                    var bus = ac.createGain();
                    bus.gain.value = 0.83;
                    output.connect(limiter).connect(bus).connect(ac.destination);

                    decodeRawBanks();

                    noise = ac.createBuffer(1, Math.floor(ac.sampleRate * 1.2), ac.sampleRate);
                    var a = noise.getChannelData(0);
                    for (var j = 0; j < a.length; j++) a[j] = Math.random() * 2 - 1;

                    low = ac.createBiquadFilter();
                    low.frequency.value = 235;
                    low.Q.value = 1;
                    motor = ac.createGain();
                    motor.gain.value = 0;
                    low.connect(motor).connect(output);

                    air = ac.createBufferSource();
                    air.buffer = noise;
                    air.loop = true;
                    wind = ac.createGain();
                    wind.gain.value = 0;
                    windTone = ac.createBiquadFilter();
                    windTone.type = 'bandpass';
                    windTone.Q.value = 0.64;
                    air.connect(windTone).connect(wind).connect(output);
                    air.start();

                    engine = ac.createOscillator();
                    engine.type = 'sawtooth';
                    engine2 = ac.createOscillator();
                    engine2.type = 'triangle';
                    engine.connect(low);
                    engine2.connect(low);
                    engine.start();
                    engine2.start();
                }
                if (ac.state === 'suspended' && ac.resume) {
                    ac.resume().catch(function () {});
                }
            } catch (ignore) {
                ac = null;
            }
        }

        function setRawBuffers(map) {
            rawBuffers = map || {};
            if (ac && !disposed) decodeRawBanks();
        }

        function play(f0, f1, len, vol, type, delay) {
            if (!isAudible() || !ac) return;
            type = type || 'sine';
            delay = delay || 0;
            var n = ac.currentTime + delay;
            var g = ac.createGain();
            var voice, freqParam;
            if (type === 'noise' || type === 'wind') {
                voice = ac.createBufferSource();
                voice.buffer = noise;
                var b = ac.createBiquadFilter();
                b.type = type === 'noise' ? 'lowpass' : 'bandpass';
                b.Q.value = type === 'noise' ? 0.75 : 1.8;
                voice.connect(b).connect(g);
                freqParam = b.frequency;
            } else {
                voice = ac.createOscillator();
                voice.type = type;
                voice.connect(g);
                freqParam = voice.frequency;
            }
            freqParam.setValueAtTime(f0, n);
            freqParam.exponentialRampToValueAtTime(Math.max(10, f1), n + len);
            g.gain.setValueAtTime(0.0001, n);
            g.gain.linearRampToValueAtTime(vol, n + 0.004);
            g.gain.exponentialRampToValueAtTime(0.0001, n + len);
            g.connect(output);
            voice.start(n);
            voice.stop(n + len + 0.01);
        }

        function sample(name, vol, rate, cut, cooldown) {
            if (!isAudible() || !ac || !banks[name]) return;
            rate = rate || 1;
            cut = cut || 0.8;
            cooldown = cooldown == null ? 0.09 : cooldown;
            var n = ac.currentTime;
            if (n - (lastSample[name] == null ? -1 : lastSample[name]) < cooldown) return;
            lastSample[name] = n;
            var v = ac.createBufferSource();
            var g = ac.createGain();
            v.buffer = banks[name];
            v.playbackRate.value = rate;
            var len = min(v.buffer.duration / rate, cut);
            g.gain.setValueAtTime(vol, n);
            g.gain.setValueAtTime(vol, n + len * 0.72);
            g.gain.linearRampToValueAtTime(0.0001, n + len);
            v.connect(g).connect(output);
            v.start(n);
            v.stop(n + len);
        }

        var api = {
            wake: wake,
            setRawBuffers: setRawBuffers,
            setFxLevel: function (v) {
                fxLevel = Math.max(0, Math.min(1, Number(v) || 0));
                applyOutputGain();
            },
            setHostSfxEnabled: function (enabled) {
                hostSfxEnabled = enabled !== false;
                applyOutputGain();
                if (!isAudible() && guns) guns.release(false);
            },
            isUserEnabled: function () { return userEnabled; },
            isAudible: isAudible,
            toggle: function () {
                userEnabled = !userEnabled;
                if (isAudible()) wake();
                applyOutputGain();
                if (!isAudible() && guns) guns.release(false);
                if (isAudible()) api.click();
                return userEnabled;
            },
            tick: function (live, state) {
                if (disposed || !ac || !motor) return;
                var hero = state && state.hero;
                var clock = state ? state.clock : 0;
                var drive = state ? state.drive : 0;
                var active = isAudible() && live && !!hero;
                if (!active || clock - (hero.lastVolley == null ? -1 : hero.lastVolley) > 0.158) {
                    if (guns) guns.release(active);
                }
                var v = active ? hero.rev : 0;
                var high = active && hero.dash > 0;
                var gear = active ? hero.gear : 0;
                var pull = active ? hero.speedPulse : 0;
                var f = (high ? 84 : 58) + v * 78 + gear * 4 + sin(clock * 2.4) * 2 + sin(drive * 0.0031) * 2
                    + (active ? hero.thrust * 44 - hero.shift * 133 + pull * 39 - hero.brake * 13 : 0);
                var now = ac.currentTime;
                windTone.frequency.setTargetAtTime(380 + v * 1280 + pull * 830, now, 0.048);
                wind.gain.setTargetAtTime(active ? 0.026 + 0.082 * v + 0.067 * pull : 0, now, 0.058);
                low.frequency.setTargetAtTime(258 + v * 310 + gear * 49 + pull * 187, now, 0.04);
                engine.frequency.setTargetAtTime(Math.max(20, f), now, 0.048);
                engine2.frequency.setTargetAtTime(Math.max(40, f * 2.017), now, 0.041);
                motor.gain.setTargetAtTime(
                    active ? (high ? 0.083 : 0.056 + v * 0.018) + 0.021 * pull : 0,
                    now,
                    0.04
                );
            },
            silence: function () {
                if (guns) guns.release(false);
                if (ac && motor && wind) {
                    var now = ac.currentTime;
                    try {
                        motor.gain.setTargetAtTime(0, now, 0.02);
                        wind.gain.setTargetAtTime(0, now, 0.02);
                    } catch (ignore) {}
                }
            },
            dispose: function () {
                if (disposed) return;
                disposed = true;
                if (guns) guns.release(false);
                guns = null;
                try { if (engine) engine.stop(); } catch (ignore) {}
                try { if (engine2) engine2.stop(); } catch (ignore) {}
                try { if (air) air.stop(); } catch (ignore) {}
                if (ac && typeof ac.close === 'function') {
                    ac.close().catch(function () {});
                }
                ac = null;
                output = null;
                noise = null;
                engine = null;
                engine2 = null;
                air = null;
                motor = null;
                wind = null;
                windTone = null;
                low = null;
                banks = {};
                rawBuffers = {};
            },
            body: function (n) {
                n = n || 0;
                play(132 + n * 2, 37, 0.16, 0.69);
                play(2000, 350, 0.128, 0.38, 'noise');
                play(290, 61, 0.11, 0.28, 'triangle', 0.024);
            },
            steel: function () {
                sample('metal' + (metalIndex++ % 4), 0.55, randomRange(1.04, 1.3), 0.42);
                play(780, 132, 0.147, 0.19, 'triangle');
                play(970, 115, 0.107, 0.51, 'noise');
            },
            box: function () {
                sample(Math.random() < 0.5 ? 'crate1' : 'crate2', 0.77, randomRange(0.86, 1.18), 0.51);
                play(760, 64, 0.24, 0.46, 'noise');
                play(157, 48, 0.12, 0.3);
            },
            gate: function () {
                sample('gate', 0.82, 0.91, 2.3);
                play(98, 26, 0.81, 0.92);
                play(6400, 112, 0.7, 0.55, 'noise');
                play(87, 34, 0.8, 0.58, 'triangle', 0.18);
            },
            link: function (n) {
                sample('metal3', 0.23, 1.28 + min(n, 24) * 0.006, 0.16, 0.18);
                play(3270, 800, 0.19, 0.14, 'wind');
            },
            grind: function (v) {
                sample('scrape', 0.65, randomRange(0.88, 1.12), 0.81, 0.64);
                play(2250 + min(1, v) * 1620, 641, 0.27, 0.28, 'wind');
                play(557, 87, 0.21, 0.34, 'noise');
                play(847 + randomRange(-78, 141), 335, 0.165, 0.017, 'sawtooth');
                sample('metal', 0.23, randomRange(0.8, 1.15), 0.19, 0.178);
            },
            skid: function () {
                play(896, 467, 0.37, 0.19, 'wind');
                play(1280, 710, 0.21, 0.05, 'triangle');
            },
            pass: function () {
                play(690, 4030, 0.225, 0.21, 'wind', 0.032);
                play(2610, 208, 0.365, 0.39, 'wind', 0.13);
                play(130, 49, 0.21, 0.27, 'triangle', 0.09);
            },
            byRoad: function (v) {
                play(620 + v * 370, 156, 0.19, 0.063 + 0.06 * v, 'wind');
                play(152, 58, 0.125, 0.047 + 0.05 * v, 'noise');
            },
            shoot: function () {
                if (!isAudible() || !ac) return;
                if (guns) guns.fire();
                play(168, 48, 0.098, 0.28, 'triangle');
                if (!banks.loop) play(4700, 250, 0.1, 0.32, 'noise');
            },
            ping: function () {
                sample('metal' + (metalIndex++ % 4), 0.3, randomRange(1.02, 1.29), 0.25, 0.145);
                play(3250, 950, 0.067, 0.14, 'noise');
            },
            blast: function () {
                sample('boom', 0.56, randomRange(0.9, 1.15), 1.6, 0.18);
                play(115, 28, 0.52, 0.63);
                play(2350, 160, 0.68, 0.7, 'noise');
                play(680, 84, 0.69, 0.52, 'wind', 0.08);
            },
            hit: function () {
                play(160, 51, 0.26, 0.4, 'triangle');
                play(3500, 170, 0.26, 0.55, 'noise');
            },
            rival: function () {
                play(1940, 160, 0.155, 0.26, 'noise');
                play(285, 65, 0.115, 0.2, 'sawtooth');
            },
            warn: function () {
                play(760, 490, 0.115, 0.11, 'triangle');
                play(760, 490, 0.13, 0.09, 'triangle', 0.13);
            },
            slice: function (n) {
                play(620, 5700, 0.185, 0.32, 'wind');
                play(2460, 430, 0.33, 0.29, 'noise', 0.025);
                play(112 + n * 9, 39, 0.23, 0.5, 'triangle');
                play(415 + n * 50, 102, 0.11, 0.04, 'sawtooth');
            },
            slam: function () {
                sample('metal', 0.65, 0.86, 0.58);
                play(139, 24, 0.42, 0.82);
                play(2300, 89, 0.41, 0.56, 'noise');
            },
            change: function () {
                play(317, 74, 0.107, 0.185, 'sawtooth');
                play(133, 45, 0.134, 0.38, 'triangle', 0.06);
                play(1200, 114, 0.19, 0.39, 'wind', 0.045);
            },
            boost: function () {
                play(85, 285, 0.44, 0.26, 'triangle');
                play(420, 3600, 0.65, 0.6, 'wind');
                play(3400, 175, 0.45, 0.36, 'wind', 0.18);
            },
            go: function () {
                play(52, 158, 0.38, 0.24, 'sawtooth');
                play(520, 2200, 0.44, 0.37, 'wind');
            },
            click: function () {
                play(480, 202, 0.1, 0.16, 'triangle');
            }
        };

        return api;
    }

    return { createAudio: createAudio };
});
