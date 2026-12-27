#!/usr/bin/env node
import { readFileSync, writeFileSync, realpathSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { decodeImage } from '@swf2es/native/image';
import { engine, hash, withMovie } from './offline.mjs';

const usage = 'node frames.mjs --swf FILE.swf --frames 1,10,30 --out NEW_DIR [--against PREVIOUS_DIR] [--tolerance 0..255] [--aot]';
const schema = 'cf7.avm1.stage.v1';
const filename = n => 'frame-' + String(n).padStart(5, '0') + '.png';

function options(args) {
    const { values: v } = parseArgs({ args, options: {
        swf: { type: 'string' }, frames: { type: 'string' }, out: { type: 'string' },
        against: { type: 'string' }, tolerance: { type: 'string' }, aot: { type: 'boolean' }
    } });
    if (!v.swf || !v.out || !/^[1-9]\d*(,[1-9]\d*)*$/.test(v.frames ?? '')) throw Error(usage);
    const frames = v.frames.split(',').map(Number);
    if (frames.some((n, i) => n > 65535 || (i && n <= frames[i-1]))) throw Error('帧号需严格递增且不超过 65535');
    if (v.tolerance !== undefined && (!v.against || !/^\d+$/.test(v.tolerance) || Number(v.tolerance) > 255)) throw Error(usage);
    return { ...v, frames, tolerance: Number(v.tolerance ?? 0) };
}

function freshOutput(name) {
    const dir = path.resolve(name);
    const parent = realpathSync(path.dirname(dir));
    const repo = realpathSync(path.resolve(import.meta.dirname, '../..'));
    const rel = path.relative(repo, parent);
    if (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)) throw Error('输出目录请放在游戏仓库外');
    mkdirSync(dir); // Parent must exist. Never merge with stale captures or overwrite an old run.
    return dir;
}

function readReference(folder, report) {
    const ref = JSON.parse(readFileSync(path.join(folder, 'report.json'), 'utf8'));
    if (ref.schema !== schema || ref.width !== report.width || ref.height !== report.height || ref.fps !== report.fps) {
        throw Error('对照报告格式、舞台尺寸或帧率不匹配');
    }
    report.reference = { swfSha256: ref.swfSha256, engine: ref.engine };
    return n => {
        const row = ref.frames.find(r => r.step === n);
        if (!row) throw Error('对照缺少采样 ' + n);
        const png = readFileSync(path.join(folder, filename(n)));
        if (hash(png) !== row.pngSha256) throw Error('对照 PNG 摘要不符，采样 ' + n);
        return { png, root: row.root };
    };
}

function pixels(png, frame) {
    const image = decodeImage(png, 'png');
    if (!image || image.width !== frame.width || image.height !== frame.height) throw Error('PNG 无法解码或尺寸不符');
    return image.rgba;
}

// Compare the actual exported images. The frame owns its pixels, so reuse them for the heat map.
export function difference(frame, before, after, tolerance) {
    const a = pixels(before, frame), b = pixels(after, frame);
    let changed = 0, maxDelta = 0, left = frame.width, top = frame.height, right = -1, bottom = -1;
    for (let i = 0; i < frame.pixels.length; i++) {
        const p = 4 * i;
        const delta = Math.max(Math.abs(a[p]-b[p]), Math.abs(a[p+1]-b[p+1]),
            Math.abs(a[p+2]-b[p+2]), Math.abs(a[p+3]-b[p+3]));
        maxDelta = Math.max(maxDelta, delta);
        frame.pixels[i] = 0;
        if (delta <= tolerance) continue;
        const x = i % frame.width, y = Math.floor(i / frame.width);
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
        frame.pixels[i] = 0xffff007f;
        changed++;
    }
    const bounds = changed ? { x: left, y: top, width: right-left+1, height: bottom-top+1 } : null;
    return { changed, maxDelta, bounds };
}

function gallery(report) {
    const title = report.reference ? '过场逐帧对照' : '过场抽帧';
    const rows = report.frames.map(f => {
        const file = filename(f.step);
        const image = (label, prefix) => '<figure><figcaption>' + label + '</figcaption><a href="' + prefix + file +
            '"><img src="' + prefix + file + '" alt="' + label + '"></a></figure>';
        const caption = f.diff ? '　变化 ' + f.diff.changed + ' 像素，最大通道差 ' + f.diff.maxDelta : '';
        const root = f.rootChanged ? '　根帧不同' : '';
        return '<h2>采样 ' + f.step + ' · 根帧 ' + f.root + caption + root + '</h2><section>' +
            (f.diff ? image('原图', 'before-') : '') + image('当前', '') + (f.diff ? image('变化区域', 'diff-') : '') + '</section>';
    });
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' + title + '</title>' +
        '<style>body{background:#17191e;color:#eee;font:16px system-ui;margin:3%}section{display:flex;gap:12px;flex-wrap:wrap}' +
        'h2{margin-top:2em;font-size:18px}figure{flex:1;min-width:280px;margin:0}img{width:100%;margin-top:6px;' +
        'background:conic-gradient(#aaa 25%,#ddd 0 50%,#aaa 0 75%,#ddd 0) 0/20px 20px}</style><h1>' + title +
        '</h1><p>' + report.width + ' × ' + report.height + ' · ' + report.fps + ' fps · 点击查看原图' +
        (report.reference ? ' · 品红标记任一通道差大于 ' + report.tolerance + ' 的像素' : '') + '</p>' + rows.join('\n') + '</html>';
}

export async function capture(args) {
    const opt = options(args);
    const bytes = new Uint8Array(readFileSync(opt.swf));
    const report = { schema, engine, swfSha256: hash(bytes), mode: opt.aot ? 'AOT' : 'JIT',
        tolerance: opt.tolerance, frames: [], different: false };
    const dir = freshOutput(opt.out);
    const write = (name, data) => writeFileSync(path.join(dir, name), data, { flag: 'wx' });
    await withMovie(bytes, opt, async ({ player, vm, drawer, errors, denied, cache, codegen }) => {
        Object.assign(report, { width: player.width, height: player.height, fps: player.frameRate });
        const reference = opt.against && readReference(opt.against, report);
        let step = 0;
        for (const target of opt.frames) {
            while (step < target) {
                // start() already ran the first frame. Do not seek across frame scripts.
                if (step > 0) {
                    player.tick();
                    await vm.settled();
                }
                step++;
                // An SWF can unload itself on its last frame. Two empty stages are not a match.
                if (player.destroyed || vm.halted || !player.root.currentFrame) {
                    throw Error('推进到第 ' + step + ' 步时播放器已停止或根时间轴已退出');
                }
            }
            const frame = drawer.render(player, { transparent: true });
            if (!frame || frame.missingDeviceText || drawer.refused || drawer.unsupported || errors.length || denied.length) {
                throw Error('采样 ' + step + ' 不完整。脚本异常 ' + errors.length + '，外部请求 ' + denied.length +
                    '，缺设备字体 ' + !!frame?.missingDeviceText + '，拒绝 ' + drawer.refused + '，未支持 ' + drawer.unsupported);
            }
            const png = frame.png();
            const row = { step, root: player.root.currentFrame, pngSha256: hash(png) };
            write(filename(step), png);
            if (reference) {
                const old = reference(step);
                row.referenceRoot = old.root;
                row.rootChanged = old.root !== row.root;
                row.diff = difference(frame, old.png, png, opt.tolerance);
                write('before-' + filename(step), old.png);
                write('diff-' + filename(step), frame.png());
                if (row.diff.changed || row.rootChanged) report.different = true;
            }
            report.frames.push(row);
        }
        report.aotHits = cache?.hits ?? 0;
        report.heldActions = codegen.heldActions().held;
    });
    write('index.html', gallery(report));
    write('report.json', JSON.stringify(report, null, 2) + '\n');
    return report;
}

if (import.meta.main) {
    try {
        if (process.argv.includes('--help')) console.log(usage);
        else {
            const report = await capture(process.argv.slice(2));
            console.log(report.frames.length + ' 个采样，' + (report.reference ? report.different ? '发现差异' : '对照一致' : '抽帧完成'));
            process.exitCode = report.different ? 1 : 0;
        }
    } catch (error) {
        console.error('抽帧失败', error.message);
        process.exitCode = 2;
    }
}
