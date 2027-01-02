(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwayKeys = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var DEFAULTS = Object.freeze({
        up: 87,    // W
        down: 83,  // S
        left: 65,  // A
        right: 68, // D
        fire: 74,  // J (A键)
        boost: 75  // K (B键)
    });

    var ACTIONS = ['up', 'down', 'left', 'right', 'fire', 'boost'];

    var SPECIAL_VK = {
        8: { codes: ['Backspace'], label: 'BS' },
        9: { codes: ['Tab'], label: 'TAB' },
        13: { codes: ['Enter', 'NumpadEnter'], label: 'ENTER' },
        16: { codes: ['ShiftLeft', 'ShiftRight'], label: 'SHIFT' },
        17: { codes: ['ControlLeft', 'ControlRight'], label: 'CTRL' },
        18: { codes: ['AltLeft', 'AltRight'], label: 'ALT' },
        32: { codes: ['Space'], label: 'SPACE' },
        33: { codes: ['PageUp'], label: 'PGUP' },
        34: { codes: ['PageDown'], label: 'PGDN' },
        35: { codes: ['End'], label: 'END' },
        36: { codes: ['Home'], label: 'HOME' },
        37: { codes: ['ArrowLeft'], label: '←' },
        38: { codes: ['ArrowUp'], label: '↑' },
        39: { codes: ['ArrowRight'], label: '→' },
        40: { codes: ['ArrowDown'], label: '↓' },
        45: { codes: ['Insert'], label: 'INS' },
        46: { codes: ['Delete'], label: 'DEL' },
        106: { codes: ['NumpadMultiply'], label: 'NUM*' },
        107: { codes: ['NumpadAdd'], label: 'NUM+' },
        109: { codes: ['NumpadSubtract'], label: 'NUM-' },
        110: { codes: ['NumpadDecimal'], label: 'NUM.' },
        111: { codes: ['NumpadDivide'], label: 'NUM/' },
        186: { codes: ['Semicolon'], label: ';' },
        187: { codes: ['Equal'], label: '=' },
        188: { codes: ['Comma'], label: ',' },
        189: { codes: ['Minus'], label: '-' },
        190: { codes: ['Period'], label: '.' },
        191: { codes: ['Slash'], label: '/' },
        192: { codes: ['Backquote'], label: '`' },
        219: { codes: ['BracketLeft'], label: '[' },
        220: { codes: ['Backslash'], label: '\\' },
        221: { codes: ['BracketRight'], label: ']' },
        222: { codes: ['Quote'], label: '\'' }
    };

    function vkToDescriptor(vk) {
        if (typeof vk !== 'number' || !isFinite(vk) || Math.floor(vk) !== vk) return null;
        if (vk >= 65 && vk <= 90) {
            var letter = String.fromCharCode(vk);
            return { codes: ['Key' + letter], label: letter };
        }
        if (vk >= 48 && vk <= 57) {
            var digit = String.fromCharCode(vk);
            return { codes: ['Digit' + digit], label: digit };
        }
        if (vk >= 96 && vk <= 105) {
            var num = String(vk - 96);
            return { codes: ['Numpad' + num], label: 'N' + num };
        }
        if (SPECIAL_VK[vk]) {
            return {
                codes: SPECIAL_VK[vk].codes.slice(),
                label: SPECIAL_VK[vk].label
            };
        }
        return null;
    }

    function sanitizeVk(raw, fallback) {
        var n = Number(raw);
        if (!isFinite(n) || Math.floor(n) !== n || n < 8 || n > 222 || !vkToDescriptor(n)) {
            return fallback;
        }
        return n;
    }

    function buildBindings(rawKeys) {
        var input = rawKeys && typeof rawKeys === 'object' ? rawKeys : {};
        var primaryVk = {};
        var primaryCodes = {};
        var labels = {};
        var claimed = {};

        for (var i = 0; i < ACTIONS.length; i++) {
            var action = ACTIONS[i];
            var vk = sanitizeVk(input[action], DEFAULTS[action]);
            var desc = vkToDescriptor(vk) || vkToDescriptor(DEFAULTS[action]);
            primaryVk[action] = vk;
            primaryCodes[action] = desc.codes.slice();
            labels[action] = desc.label;
            for (var c = 0; c < desc.codes.length; c++) {
                claimed[desc.codes[c]] = action;
            }
        }

        // Non-conflicting ergonomic secondary fallbacks (arrows for steering, Z for fire, Space for boost)
        var fallbacks = {
            up: ['ArrowUp'],
            down: ['ArrowDown'],
            left: ['ArrowLeft'],
            right: ['ArrowRight'],
            fire: ['KeyZ'],
            boost: ['Space']
        };

        var actionCodes = {};
        var tracked = {};
        for (var j = 0; j < ACTIONS.length; j++) {
            var act = ACTIONS[j];
            var list = primaryCodes[act].slice();
            var fb = fallbacks[act];
            for (var f = 0; f < fb.length; f++) {
                if (!claimed[fb[f]] && list.indexOf(fb[f]) < 0) {
                    list.push(fb[f]);
                }
            }
            actionCodes[act] = list;
            for (var k = 0; k < list.length; k++) {
                tracked[list[k]] = true;
            }
        }

        var systemCodes = ['KeyM', 'KeyP', 'KeyR', 'Enter', 'NumpadEnter', 'Escape'];
        for (var s = 0; s < systemCodes.length; s++) {
            tracked[systemCodes[s]] = true;
        }

        return {
            vk: primaryVk,
            labels: labels,
            actionCodes: actionCodes,
            isActionCode: function (action, code) {
                var arr = actionCodes[action];
                return !!arr && arr.indexOf(code) >= 0;
            },
            isTrackedCode: function (code) {
                return tracked[code] === true;
            },
            isActionHeld: function (action, pressedSet) {
                var arr = actionCodes[action];
                if (!arr || !pressedSet) return false;
                for (var idx = 0; idx < arr.length; idx++) {
                    if (pressedSet.has(arr[idx])) return true;
                }
                return false;
            }
        };
    }

    return {
        DEFAULTS: DEFAULTS,
        ACTIONS: ACTIONS,
        vkToDescriptor: vkToDescriptor,
        buildBindings: buildBindings
    };
});
