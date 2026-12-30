"""Static AS2 dependencies of container actions, without executing any game code.

A catalog covers the visible gameplay dispatch chain, not a Flash linker closure.
The source code of the shared engine beyond the action API is deliberately outside
the per-action cache key. See dependencies.md for boundaries and examples.
"""
from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
import re


# AS2 identifiers may contain Chinese characters and '$'. Mask quoted text and
# comments before scanning braces or names, retaining offsets for exact hashing.
_ID = r'(?:[^\W\d]|\$)[\w$]*'
_CHAIN = _ID + r'(?:\s*\.\s*' + _ID + r')*'
_LITERAL = re.compile(r'''//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*' ''', re.S | re.X)
_PATH = re.compile(r'(?<![\w$.])' + _CHAIN)
_ROOT_ASSIGN = re.compile(r'(?<![\w$.])(_root(?:\s*\.\s*' + _ID + r')+)\s*=(?![=>])')
_FUNC = re.compile(r'\bfunction(?:\s+(?:get|set))?\s+(' + _ID + r')\s*\(')
_ASSIGNED_FN = re.compile(r'\bvar\s+(' + _ID + r')(?:\s*:\s*\w+)?\s*=\s*function\s*\(')
_LOCAL = re.compile(r'\bvar\s+(' + _ID + r')(?:\s*:\s*\w+)?\s*=\s*(' + _CHAIN + r')(?=\s*;)')
_DYNAMIC = re.compile(r'(?<![\w$.])(' + _CHAIN + r')\s*\[[^\]\n]+\]\s*\(')
_FIELD = re.compile(r'\b(?:public|private)\s+(?:static\s+)?var\s+(' + _ID + r')\s*(?::\s*\w+)?\s*=')
_BRACKET = re.compile(r'''\[\s*(['"])([\w$]+)\1\s*\]''')
_IMPORT = re.compile(r'\bimport\s+([\w$.]+)(\*)?\s*;')
_SOURCES = ('逻辑', '引擎', '通信', '展现')
_ROOT_ROUTES = ('_root.技能函数.', '_root.主动战技函数.', '_root.技能路由.', '_root.战技路由.',
                '_root.空中控制器.', '_root.火凤套装接口.', '_root.摇滚女皇战技.')
# Event bus and frame scheduler, pooled rendering and collision, etc. are
# independent system-level contracts, not action-specific implementations.
_SYSTEM = ('_root.gameworld', '_root.帧计时器', '_root.服务器', '_root.server',
           '_root.主角hp显示界面', '_root.主角mp显示界面', '_root.玩家信息界面',
           '_root.淡出动画', '_root.soundEffectManager', '_root.发布消息')
_CLASS_BOUNDARY = (
    'org.flashNight.arki.bullet.', 'org.flashNight.arki.component.Damage.',
    'org.flashNight.arki.render.', 'org.flashNight.arki.hud.', 'org.flashNight.arki.ui.',
    'org.flashNight.arki.scene.', 'org.flashNight.arki.unit.UnitAI.',
    'org.flashNight.neur.', 'org.flashNight.gesh.', 'org.flashNight.naki.',
)
# Object members reached through an instance, not through a static class name.
_OBJECTS = {'__titaniumType61': 'TitaniumSetRuntime'}
_MEMBERS = {'烬灭裁决_完成变形': '_root.装备生命周期函数.烬灭裁决初始化'}
_LATE_FIELDS = {'Mover.directions2D': 'Mover.init', 'Mover.directions25D': 'Mover.init'}
# Track the entry contract, not the player's entire input, inventory, UI or
# subsequent action-selection implementation. Lower-level engine changes use
# the existing runtime/source fingerprint, not the per-skill timing cache.
_TERMINAL = ('QuickSkillInputService.', 'SkillLoadoutService.', 'ManualCooldownService.',
             'ItemUtil.', 'EffectSystem.', '_root.主角函数.状态改变',
             '_root.技能函数._末帧空手技能搓招', '_root.技能函数._末帧技能容器搓招')
_INSTALLERS = {
    '_root.火凤套装接口': 'HuofengNative.install',
    '_root.摇滚女皇战技': 'RockQueenBattleSkill.install',
    '_root.主动战技函数.长枪.特勤盾冲': 'SheriffShieldRush.install',
}
_ROUTE_KIND = {'技能容器-': '技能', '战技容器-': '战技', '火凤套装_冷兵器_': '技能'}


def _mask(s: str) -> str:
    return _LITERAL.sub(lambda m: ' ' * len(m[0]), s)


def _chain(name: str) -> str:
    return re.sub(r'\s+', '', name)


def _hash(text: str) -> str:
    return sha256(text.encode('utf-8')).hexdigest()


def _code(s: str) -> str:
    """Expand static bracket keys only outside literals or comments."""
    masked = _mask(s)
    if '[' not in masked:
        return masked
    return _mask(_BRACKET.sub(lambda m: '.' + m[2] if masked[m.start()] == '[' else m[0], s))


def _balances(s: str) -> dict[int, int]:
    ends = {}
    stack = []
    for item in re.finditer(r'[{}]', s):
        if item[0] == '{':
            stack.append(item.start())
        elif stack:
            ends[stack.pop()] = item.end()
    return ends


@dataclass(frozen=True)
class _Def:
    path: str
    name: str
    owner: str = ''


# These generated test entries live beside real root sources during a CS6 run.
# Match exact filenames so an unrelated new production script is still indexed.
_TEST_ENTRIES = frozenset(name.casefold() for name in (
    'TestLoader.as',
    'IronGuardMergedFunctionalEntry.as', 'IronGuardMergedTwoDogsEntry.as',
    'IronGuardFinalFunctionalEntry.as', 'IronGuardFinalTwoDogsEntry.as',
))


def root_scripts(root: Path):
    """Root AS2 inputs shared by dependency discovery and the watch guard."""
    for path in sorted((root / 'scripts').glob('*.as')):
        if path.name.casefold() not in _TEST_ENTRIES and path.is_file():
            yield path


class _Index:
    def __init__(self, root: Path):
        self.root = root
        self.files = {}
        self.classes = defaultdict(list)
        self.defs = defaultdict(set)
        self.source = defaultdict(list)
        self.fallback = set()
        self.aliases = {}
        self.cache = {}
        self.loaded = set()
        self.imports = {}
        scripts = root / 'scripts'
        for p in root_scripts(root):
            self._load(p.relative_to(root).as_posix())
        for folder in [scripts / x for x in _SOURCES]:
            for p in sorted(folder.rglob('*.as')):
                self._load(p.relative_to(root).as_posix())
        class_root = scripts / '类定义'
        for p in sorted(class_root.rglob('*.as')):
            if p.name.endswith('Test.as') or p.name.endswith('Fixture.as'):
                continue
            fqn = '.'.join(p.relative_to(class_root).with_suffix('').parts)
            self.classes[p.stem].append((fqn, p.relative_to(root).as_posix()))
        self._load_fields()
        for action in _INSTALLERS.values():
            self._load_class(action.split('.')[0], '')
        self._load_class('ContainerAttachAction', '')
        self.huofeng = self._huofeng_eligibility()

    def _huofeng_eligibility(self):
        """Recognize the stock literal allowlist. Unknown expression means all
        skills may be affected and all must inherit this predicate."""
        records = self.defs.get('HuofengNative.isSkill', ())
        if not records:
            return set()
        methods = [body for record in records for body in self.source[record]]
        if len(methods) != 1:
            return None
        expr = re.sub(r'//[^\n]*|/\*.*?\*/', '', methods[0], flags=re.S)
        if not re.fullmatch(r'[^{}]*\{\s*return\s+name\s*===?\s*"[^"]+"(?:\s*\|\|\s*name\s*===?\s*"[^"]+")*\s*;?\s*\}\s*', expr):
            return None
        return set(re.findall(r'"([^"]+)"', expr))

    def _load_fields(self):
        # This table is a runtime binding, not an arbitrary quoted identifier.
        for _, p in self.classes.get('RoutingFieldMap', []):
            self._load(p, 'RoutingFieldMap')
            symbol = 'RoutingFieldMap.PUBLIC_FIELDS'
            for key in self.defs[symbol]:
                body = '\n'.join(self.source[key])
                for dst, obj, method in re.findall(r'\[\s*"(\w+)"\s*,\s*"(\w+)"\s*,\s*"(\w+)"', body):
                    self.aliases[dst] = '_root.' + obj + '.' + method

    def _add(self, path, name, owner, text):
        item = _Def(path, name, owner)
        self.defs[name].add(item)
        self.source[item].append(text)

    def _load(self, path: str, owner: str = ''):
        if path in self.loaded:
            return
        self.loaded.add(path)
        raw = (self.root / path).read_text(encoding='utf-8-sig')
        self.files[path] = raw
        code = _mask(raw)
        ends = _balances(code)
        self.imports[path] = [a + b for a, b in _IMPORT.findall(code)]

        def define(name, i, j, block):
            if block:
                brace = code.find('{', j)
                end = ends.get(brace)
            else:
                # Scalar, static alias or array. Object literals use the
                # matched closing brace in the branch above.
                end = code.find(';', j)
                if end < 0:
                    end = code.find('\n', j)
                end = end + 1 if end >= 0 else len(code)
            if end is None:
                self.fallback.add(_Def(path, name, owner))
                end = len(code)
            self._add(path, name, owner, raw[i:end])

        if owner:
            for m in _FUNC.finditer(code):
                define(owner + '.' + m[1], m.start(), m.end(), True)
            for m in _FIELD.finditer(code):
                define(owner + '.' + m[1], m.start(), m.end(), code[m.end():].lstrip().startswith('{'))
        else:
            for m in _ROOT_ASSIGN.finditer(code):
                name = _chain(m[1])
                lead = code[m.end():m.end() + 180].lstrip()
                if lead.startswith(('function', '{')):
                    define(name, m.start(), m.end(), True)
                elif name.startswith(_ROOT_ROUTES) or re.match(r'(?:_root\.|org\.|[A-Z]\w+\.|\w+\s*;)', lead):
                    define(name, m.start(), m.end(), False)
            for pattern in (_ASSIGNED_FN, _FUNC):
                for m in pattern.finditer(code):
                    define(m[1], m.start(), m.end(), True)

    def _load_class(self, name, caller):
        short = name.rsplit('.', 1)[-1]
        choices = self.classes.get(short, [])
        if '.' in name:
            choices = [(f, p) for f, p in choices if f == name]
        if len(choices) > 1:
            imports = self.imports.get(caller, [])
            selected = [(f, p) for f, p in choices if f in imports or f.rsplit('.', 1)[0] + '.*' in imports]
            choices = selected or choices
        active = []
        for f, p in choices:
            if f.startswith(_CLASS_BOUNDARY):
                continue
            self._load(p, short)
            active.append(p)
        return active

    def _resolve(self, name: str, item: _Def):
        if name.endswith('[]'):
            scope = name[:-2]
            if scope.startswith('_root.'):
                paths = {source.path for symbol, records in self.defs.items()
                         if symbol.startswith(scope + '.') for source in records}
            else:
                paths = self._load_class(scope, item.path)
            return [_Def(p, '*') for p in paths], [name]
        name = _LATE_FIELDS.get(name, name)
        parts = name.split('.')
        if parts[-1] in ('call', 'apply'):
            name = name.rsplit('.', 1)[0]
            parts = name.split('.')
        if name.startswith('_root.'):
            if name.startswith(_SYSTEM):
                return [], []
            for prefix, dispatch in _INSTALLERS.items():
                if name.startswith(prefix + '.') or name == prefix:
                    return self._resolve(dispatch, item)
            # A global property may expose an entire class, e.g. GroundTargetMotion.
            for end in range(len(parts), 1, -1):
                base = '.'.join(parts[:end])
                entries = self.defs.get(base)
                if not entries:
                    continue
                found = set(entries)
                issues = set()
                if end < len(parts):
                    for key in entries:
                        for body in self.source[key]:
                            alias = re.search(r'=\s*((?:org\.flashNight\.)?[\w.]+)\s*;', _mask(body))
                            if alias and alias[1].rsplit('.', 1)[-1] in self.classes:
                                extra, missing = self._resolve(alias[1] + '.' + '.'.join(parts[end:]), item)
                                found.update(extra)
                                issues.update(missing)
                return found, issues
            return [], [name] if name.startswith(_ROOT_ROUTES) or not item.path else []
        if len(parts) == 1:
            local = item.owner + '.' + name if item.owner else name
            return self.defs.get(local, ()), []
        if len(parts) >= 3 and parts[-2] in _OBJECTS:
            return self._resolve(_OBJECTS[parts[-2]] + '.' + parts[-1], item)
        if name.startswith('org.flashNight.') or parts[0] in self.classes:
            cls = name.rsplit('.', 1)[0]
            short = parts[-2]
            if name.startswith(_CLASS_BOUNDARY) or (len(parts) > 2 and parts[0] in self.classes):
                return [], []
            if name.rsplit('.', 1)[-1] in self.classes and name.startswith('org.'):
                return [], []  # type alias itself, resolved with the member at the call site
            paths = self._load_class(cls, item.path)
            if not paths:
                return [], [name] if name.startswith('org.flashNight.') else []
            keys = {k for k in self.defs.get(short + '.' + parts[-1], ()) if k.path in paths}
            if not keys:
                # Some classes expose late-bound functions or initialise them
                # via a static table. Keep the containing file if available.
                return [_Def(p, '*') for p in paths], [name]
            return keys, []
        return [], []

    def references(self, body: str, item: _Def):
        code = _code(body)
        aliases = {a: _chain(b) for a, b in _LOCAL.findall(code)}
        names = set()
        for m in _DYNAMIC.finditer(code):
            ref = _chain(m[1])
            ref = aliases.get(ref, ref)
            if ref.startswith(('_root.技能函数', '_root.主动战技函数')) or ref in self.classes:
                names.add(ref + '[]')
        for m in _PATH.finditer(code):
            ref = _chain(m[0])
            left, _, right = ref.partition('.')
            leaf = ref.rsplit('.', 1)[-1]
            called = code[m.end():m.end() + 32].lstrip().startswith('(')
            if left in aliases:
                ref = aliases[left] + (('.' + right) if right else '')
            if ref == item.name:
                continue
            if '.' not in ref:
                if item.owner and item.owner + '.' + ref in self.defs:
                    names.add(item.owner + '.' + ref)
                elif ref in self.defs and any(x.path == item.path for x in self.defs[ref]):
                    names.add(ref)
                elif called and leaf in self.aliases:
                    names.update(['RoutingFieldMap.PUBLIC_FIELDS', self.aliases[leaf]])
            elif left == 'this' and item.owner and item.owner + '.' + right in self.defs:
                names.add(item.owner + '.' + right)
            elif ref.startswith(('_root.', 'org.flashNight.')) or ref.partition('.')[0] in self.classes:
                if ref.startswith('_root.') and not (called or ref.startswith(_ROOT_ROUTES)):
                    continue
                if item.name == 'ContainerAttachAction.attach' and ref.endswith(('HuofengNative.linkage', 'HuofengNative.snapshot')):
                    continue  # linkage-specific roots are selected in inputs()
                names.add(ref)
            elif called:
                if leaf in self.aliases:
                    names.update(['RoutingFieldMap.PUBLIC_FIELDS', self.aliases[leaf]])
                elif '_root.主角函数.' + leaf in self.defs:
                    names.add('_root.主角函数.' + leaf)
                elif '_root.技能函数.' + leaf in self.defs:
                    names.add('_root.技能函数.' + leaf)
                elif len(ref.split('.')) >= 3 and ref.split('.')[-2] in _OBJECTS:
                    names.add(ref)
                elif leaf in _MEMBERS:
                    names.add(_MEMBERS[leaf])
        return names

    def inputs(self, linkage):
        # The loader calls these before the asset's own first frame executes.
        for prefix, kind in _ROUTE_KIND.items():
            if not linkage.startswith(prefix):
                continue
            name = linkage[len(prefix):]
            if prefix.startswith('火凤') and self.huofeng is not None and name not in self.huofeng:
                if name == '跳跃':
                    yield 'HuofengNative.attachJump'
                else:
                    yield 'HuofengNative.linkage'
                break
            route = '_root.' + kind + '路由.' + kind + '标签跳转_旧'
            if route in self.defs:
                yield route
            if kind == '技能':
                if self.huofeng is None or name in self.huofeng or prefix.startswith('火凤'):
                    for method in ('HuofengNative.linkage', 'HuofengNative.snapshot', 'HuofengNative.isSkill'):
                        if method in self.defs:
                            yield method
                for field in ('释放条件', '释放行为'):
                    base = '_root.技能函数.' + field + '.'
                    if base + name in self.defs:
                        yield base + name
                    elif base + '默认' in self.defs:
                        yield base + '默认'
            else:
                for key in list(self.defs):
                    if key.startswith('_root.主动战技函数.') and key.rsplit('.', 1)[-1] == name:
                        yield key
            break

    def trace(self, linkage, actions):
        start = _Def('', linkage)
        direct = set(self.inputs(linkage))
        for action in actions:
            direct.update(self.references(action['body'], start))
        unresolved = set()
        pending = deque()
        seen = set()
        fallback = set()
        deps = {}
        for name in sorted(direct):
            refs, issues = self._resolve(name, start)
            pending.extend(refs)
            unresolved.update(issues)
        while pending:
            item = pending.popleft()
            if item in seen:
                continue
            seen.add(item)
            if item.name == '*' or item in self.fallback:
                fallback.add(item.path)
                deps[item.path + '#*'] = _hash(self.files[item.path])
                continue
            if item not in self.cache:
                bodies = self.source[item]
                edges = set()
                missing = set()
                if not item.name.startswith(_TERMINAL):
                    for body in bodies:
                        for name in sorted(self.references(body, item)):
                            refs, issues = self._resolve(name, item)
                            edges.update(refs)
                            missing.update(issues)
                self.cache[item] = (_hash('\n'.join(bodies)), edges, missing)
            fingerprint, edges, missing = self.cache[item]
            deps[item.path + '#' + item.name] = fingerprint
            unresolved.update(missing)
            pending.extend(edges - seen)
        return dict(dependencies=dict(sorted(deps.items())), unresolved=sorted(unresolved), fallbackFiles=sorted(fallback))


def analyze_dependencies(root: Path, scripts_by_linkage: dict[str, list[dict]]) -> dict[str, dict]:
    """Return stable function digests and unresolved static dispatch candidates.

    The index is scoped to one analysis, so repeated calls see edited sources.
    AS2 literals, assignments and identifiers are read only, never evaluated.
    """
    index = _Index(Path(root))
    return {name: index.trace(name, scripts_by_linkage[name]) for name in sorted(scripts_by_linkage)}
