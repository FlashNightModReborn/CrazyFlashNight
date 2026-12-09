#!/usr/bin/env node
'use strict';

/**
 * 玩家反馈文案门：生产 Web 模块中玩家可见的中文字面量不得包含内部架构/协议词汇，
 * 反馈出口不得把原始错误码拼进正文。词表唯一来源是 launcher/web/modules/player-feedback-copy.js。
 *
 * 用法：node tools/lint-player-feedback-copy.js [--json]
 * 合同：agentsDoc/workbench-ui-system.md §5.7。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MODULES = path.join(ROOT, 'launcher', 'web', 'modules');
const PlayerCopy = require(path.join(MODULES, 'player-feedback-copy.js'));

// 不面向玩家的作者/开发工具与参考快照；新增条目必须写明理由。
const ALLOW_PATHS = [
    {re:/(^|\/)dev\//, why:'dev harness / QA'},
    {re:/(^|\/)reference\//, why:'历史参考快照'},
    {re:/^minigames\//, why:'小游戏各自的文案门'},
    {re:/^lut-lab\//, why:'LUT 调色实验室（开发工具）'},
    {re:/^map\/authoring\//, why:'地图作者模式'},
    {re:/^map-workbench\.js$/, why:'地图作者工作台'},
    {re:/^map-authoring[^/]*\.js$/, why:'地图作者工具'},
    {re:/^asset-workbench[^/]*\.js$/, why:'美术资产工作台'},
    {re:/^archive-(editor|schema)\.js$/, why:'存档编辑器（开发工具）'},
    {re:/^portrait-pilot-review\//, why:'头像评审工具'},
    {re:/^equipment-inspector-review\//, why:'检视评审工具'},
    {re:/^dressup\//, why:'换装资源调试面板'},
    {re:/^player-feedback-copy\.js$/, why:'词典本身'},
    {re:/(-data|-presets|-rosters|-manifest)\.js$/, why:'生成数据表，不含反馈出口'}
];

const SKIP_LINE = /console\.|new Error\(|throw |assert|reportContract|debugLog|logger\./;
const SINK = /\b(?:toast|_toast|Toast\.add|showActionNotice|setStatus|setNotice|notice|status)\s*\(|\.textContent\s*=/;
const RAW_FALLBACK = [
    /\]\s*\|\|\s*(?:String\(\s*)?(?:err|error|code|reason)\b/,
    /\+\s*(?:[A-Za-z_$][\w$]{0,40}\.){0,4}(?:error|err|code|reason)\b(?!\s*[(.\[])/,
    /\|\|\s*(?:[A-Za-z_$][\w$]{0,40}\.){1,4}error\s*\|\|/
];

function rel(file) { return path.relative(MODULES, file).replace(/\\/g, '/'); }
// 错误码字典未命中时把原始码当文案返回：`}[error] || String(error)`、`[err] || err`。
const DICT_FALLBACK = /\[\s*(err|error|code)\s*\]\s*\|\|\s*(?:String\(\s*)?\1\b/;
function allowed(relPath) { return ALLOW_PATHS.some(entry => entry.re.test(relPath)); }

function walk(dir, out) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) walk(full, out);
        else if (/\.js$/.test(name)) out.push(full);
    }
    return out;
}

function stringLiterals(source) {
    const literals = [];
    let index = 0;
    while (index < source.length) {
        const ch = source[index];
        if (ch === '/' && source[index + 1] === '/') {
            index = source.indexOf('\n', index + 2);
            if (index < 0) break;
            continue;
        }
        if (ch === '/' && source[index + 1] === '*') {
            index = source.indexOf('*/', index + 2);
            if (index < 0) break;
            index += 2;
            continue;
        }
        if (ch !== '\'' && ch !== '"' && ch !== '`') { index++; continue; }
        const start = index++;
        let value = '';
        while (index < source.length) {
            const current = source[index++];
            if (current === '\\') { value += current + (source[index++] || ''); continue; }
            if (current === ch) break;
            if (current === '\n' && ch !== '`') break;
            value += current;
        }
        literals.push({value, start});
    }
    return literals;
}

function lineIndex(source) {
    const starts = [0];
    for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
    return starts;
}

function lineAt(source, starts, offset) {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    const lineEnd = source.indexOf('\n', starts[lo]);
    return {lineNo:lo + 1, text:source.slice(starts[lo], lineEnd < 0 ? source.length : lineEnd)};
}

function lintFile(file) {
    const relPath = rel(file);
    const source = fs.readFileSync(file, 'utf8');
    const violations = [];
    const starts = lineIndex(source);
    for (const literal of stringLiterals(source)) {
        if (!/[\u3400-\u9fff]/.test(literal.value)) continue;
        const line = lineAt(source, starts, literal.start);
        if (SKIP_LINE.test(line.text)) continue;
        // 模板字面量里的标签与属性名（如 data-*-mount）不是玩家文案，只检查标签之间的文字。
        const visible = literal.value.replace(/<[^>]*>/g, ' ');
        for (const rule of PlayerCopy.BANNED) {
            const match = rule.pattern.exec(visible);
            if (match) violations.push({file:relPath, line:line.lineNo, rule:rule.label, match:match[0], text:visible.trim().slice(0, 120)});
        }
    }
    source.split(/\r?\n/).forEach((text, i) => {
        if (text.length <= 600 && DICT_FALLBACK.test(text) && !SKIP_LINE.test(text)) {
            violations.push({file:relPath, line:i + 1, rule:'原始错误码直出', match:(text.match(DICT_FALLBACK) || [''])[0], text:text.trim().slice(0, 120)});
            return;
        }
        if (text.length > 600 || !SINK.test(text) || SKIP_LINE.test(text)) return;
        // 'session_' + reason 这类纯 ASCII 前缀拼接是在组装内部状态码，不是玩家正文。
        if (!/[\u3400-\u9fff]/.test(text) && /['"][A-Za-z0-9_.-]*['"]\s*\+\s*(?:[A-Za-z_$][\w$]{0,40}\.){0,4}(?:error|err|code|reason)\b/.test(text)) return;
        for (const pattern of RAW_FALLBACK) {
            if (pattern.test(text)) {
                violations.push({file:relPath, line:i + 1, rule:'原始错误码直出', match:(text.match(pattern) || [''])[0], text:text.trim().slice(0, 120)});
                break;
            }
        }
    });
    return violations;
}

function run() {
    const files = walk(MODULES, []).filter(file => !allowed(rel(file)));
    const violations = [];
    for (const file of files) violations.push(...lintFile(file));
    return {checkedFiles:files.length, violations};
}

if (require.main === module) {
    const result = run();
    if (process.argv.includes('--json')) {
        console.log(JSON.stringify(result, null, 2));
    } else if (result.violations.length) {
        for (const v of result.violations) console.log(`${v.file}:${v.line}  [${v.rule}] ${v.match}  ⟶ ${v.text}`);
        console.log(`\n玩家文案门失败：${result.violations.length} 处（${result.checkedFiles} 个文件）`);
    } else {
        console.log(`玩家文案门通过：${result.checkedFiles} 个生产模块，0 处内部词汇或原始错误码直出`);
    }
    process.exit(result.violations.length ? 1 : 0);
}

module.exports = {run, lintFile, ALLOW_PATHS};
