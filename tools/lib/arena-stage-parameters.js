'use strict';

// 剧情焦点与第六间的单车联队覆盖只在原关卡生效，斗兽保留正常的同阵营支援判定。
const stageOnlyKeys = new Set(['focusHudRole', 'focusHudLabel', 'focusHudSuccessor', 'motoIndependent']);

// Drop a container only if removing stage metadata emptied it. Other authored
// values, including false, zero, null and deliberately empty containers, survive.
function withoutStageMetadata(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        const kept = value.map(withoutStageMetadata).filter(item => item !== undefined);
        return value.length && !kept.length ? undefined : kept;
    }
    const entries = Object.entries(value);
    const kept = [];
    for (const [key, child] of entries) {
        if (stageOnlyKeys.has(key)) continue;
        const filtered = withoutStageMetadata(child);
        if (filtered !== undefined) kept.push([key, filtered]);
    }
    return entries.length && !kept.length ? undefined : Object.fromEntries(kept);
}

function arenaStageParameters(parameters) {
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)
            || !Object.keys(parameters).length) return undefined;
    return withoutStageMetadata(parameters);
}

module.exports = { arenaStageParameters };
