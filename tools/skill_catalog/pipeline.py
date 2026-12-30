"""Deterministic source-only generation. Never return a stale database on a failed refresh."""
import json
import os
from pathlib import Path
import tempfile

from .catalog import build, SCHEMA
from .dependencies import root_scripts
from .xfl import LIBRARIES, fingerprint

ROOT = Path(__file__).resolve().parents[2]
DEFAULT = Path('tmp/skill-catalog/skills.v1.json')


def serialize(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)
            + '\n').encode('utf8')


def read_snapshot(path):
    value = json.loads(path.read_text(encoding='utf8'))
    if not isinstance(value, dict) or value.get('schema') != SCHEMA:
        raise ValueError(f'不是兼容的技能库 {path}')
    signed = value.pop('catalogHash', None)
    if signed != fingerprint(value):
        raise ValueError(f'技能库摘要不匹配 {path}')
    if not isinstance(value.get('dependencies'), list) or not isinstance(value.get('containers'), dict):
        raise ValueError(f'旧的依赖索引格式，请在对应源码上重新生成 {path}')
    value['catalogHash'] = signed
    return value


def atomic_write(path, blob):
    path.parent.mkdir(parents=True, exist_ok=True)
    staged = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            staged = Path(stream.name)
            stream.write(blob)
        staged.replace(path)
    finally:
        if staged is not None:
            staged.unlink(missing_ok=True)


def inputs(root):
    """Only a concurrent-edit / watch guard. File times are never part of the database."""
    state = {}
    for script in root_scripts(root):
        stat = script.stat()
        state[script] = stat.st_mtime_ns, stat.st_size
    for base, ext in [('scripts/类定义', '.as'), ('scripts/逻辑', '.as'), ('scripts/引擎', '.as'),
                      ('scripts/通信', '.as'), ('scripts/展现', '.as'), ('data/skills', ('.xml', '.json')),
                      ('data/items', '.xml'), ('tools/skill_catalog', '.py'), *((p, '.xml') for p in LIBRARIES)]:
        for directory, _, files in os.walk(root / base):
            for filename in files:
                if filename.endswith(ext) and not (ext == '.py' and filename.startswith('test_')):
                    name = os.path.join(directory, filename)
                    stat = os.stat(name)
                    state[name] = stat.st_mtime_ns, stat.st_size
    for name in ('tools/things0/modules.json', 'tools/things0/layout.py'):
        if (root / name).is_file():
            stat = (root / name).stat()
            state[name] = stat.st_mtime_ns, stat.st_size
    for lib in LIBRARIES:
        stat = (root / (lib + '.swf')).stat()
        state[lib] = stat.st_mtime_ns, stat.st_size
    return state


def refresh(root, target=None, *, check=False, previous=None):
    from .changes import changes
    path = target or root / DEFAULT
    if path.suffix != '.json' or path.resolve().is_relative_to((root / 'data').resolve()):
        raise ValueError('派生库请使用 data/ 以外的独立 .json 输出位置')
    original = path.read_bytes() if path.is_file() else None
    baseline = previous
    if original is not None:
        try:
            installed = read_snapshot(path)
            if baseline is None:
                baseline = installed
        except (ValueError, UnicodeError) as exc:
            # Never overwrite a foreign file supplied as an explicit destination.
            if path.resolve() != (root / DEFAULT).resolve():
                raise
            if check:
                raise ValueError('本地缓存损坏，请重新生成') from exc
    state = inputs(root)
    current = build(root)
    blob = serialize(current)
    delta = changes(baseline, current) if baseline is not None else None
    if state != inputs(root):
        raise ValueError('扫描期间输入发生变化，已丢弃本次结果，请重试')
    if check and blob != original:
        raise ValueError(f'技能库缺失或过期 {path}，请重新生成')
    if original != blob and not check:
        if (path.read_bytes() if path.exists() else None) != original:
            raise ValueError('另一进程已更新目标，请重试')
        if delta and path.resolve() == (root / DEFAULT).resolve():
            # Write history first. A reader can check "to" before attributing it to the active db.
            atomic_write(path.with_suffix('.changes.json'), serialize(delta))
        atomic_write(path, blob)
    return current, delta
