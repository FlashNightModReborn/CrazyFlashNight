"""python -B -X utf8 -m tools.skill_catalog"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
from xml.etree.ElementTree import ParseError

from .pipeline import DEFAULT, ROOT, inputs, read_snapshot, refresh, serialize


def watch(target, interval):
    """A separate build process picks up edits to the generator itself."""
    state = None
    while True:
        try:
            now = inputs(ROOT)
            if now != state or not target.is_file():
                job = [sys.executable, '-B', '-X', 'utf8', '-m', 'tools.skill_catalog', '--out', str(target)]
                result = subprocess.run(job, cwd=ROOT, check=False)
                # A locked file, partial save or concurrent edit must not acknowledge
                # a revision the child did not publish. Retry even with the same mtime.
                state = now if result.returncode == 0 else None
        except OSError as exc:
            print(exc, file=sys.stderr)
        time.sleep(interval)


def main():
    parser = argparse.ArgumentParser(description='从 XFL、已发布 SWF 和 AS2 生成技能库，默认仅写 tmp/')
    parser.add_argument('--out', type=Path, default=ROOT / DEFAULT, help='本地技能库路径')
    parser.add_argument('--check', action='store_true', help='重算并逐字节核验，不写入任何文件')
    parser.add_argument('--against', type=Path, help='对比已归档的旧版技能库')
    parser.add_argument('--watch', action='store_true', help='监视美术和代码变更，直到 Ctrl+C')
    parser.add_argument('--interval', type=int, default=5)
    view = parser.add_mutually_exclusive_group()
    view.add_argument('--show', metavar='名称或导出名')
    view.add_argument('--diff', action='store_true', help='打印本次重建相对旧库的 JSON 变化')
    args = parser.parse_args()
    if args.watch:
        if args.check or args.against or args.show or args.diff or args.interval < 1:
            parser.error('--watch 仅可配合 --out 与正整数 --interval')
        return watch(args.out.resolve(), args.interval)
    start = time.monotonic()
    old = read_snapshot(args.against) if args.against else None
    current, delta = refresh(ROOT, args.out, check=args.check, previous=old)
    if args.show:
        rows = current['containers']
        name = args.show if args.show in rows else '技能容器-' + args.show
        if name not in rows:
            raise ValueError('未找到导出名 ' + args.show)
        row = rows[name]
        dependencies = [current['dependencies'][n] for n in row['logic']['dependencyIds']]
        profiles = {k: current['profiles'][k].get(row['name']) for k in ('mercenary', 'player', 'tigerGround')
                    if row['kind'] in ('skill', 'skillVariant')}
        gear = current['equipment'].get(row['name'], {}) if row['kind'] == 'skill' else {}
        print(json.dumps(dict(container=row, profiles=profiles, dependencies=dependencies,
                              equipment=gear), ensure_ascii=False, indent=2))
    elif args.diff:
        print(json.dumps(delta, ensure_ascii=False, indent=2))
    else:
        s = current['summary']
        print(f"{'核验' if args.check else '生成'} {args.out}  {current['catalogHash'][:16]}  "
              f"{len(serialize(current)):,} B  {time.monotonic()-start:.2f} s")
        print(f"容器 {s['containers']}，两原始目录 {s['originalFolders']}，"
              f"佣兵首效入口 {s['withFirstEffect']}/{s['mercenary']}，可复核事件 {s['markersChecked']}")
        if s['mercenaryNeedsReview']:
            print('部分识别或待评审', '、'.join(s['mercenaryNeedsReview']))
        if delta and delta['from'] != delta['to']:
            print('新增', len(delta['added']), '移除', len(delta['removed']), '更新', len(delta['updated']),
                  '重测候选', len(delta['needsCalibration']), '佣兵参数', delta['profileChanges']['mercenary'])
            if delta['checkPublication']:
                print('XFL 脚本改变但编译行为未变，请确认发布情况', delta['checkPublication'])


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, ParseError) as exc:
        print(f'技能库未更新，请核对输入后重试。{exc}', file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
