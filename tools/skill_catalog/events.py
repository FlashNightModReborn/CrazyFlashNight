"""Read top-level AS2 timeline calls, never execute code or infer hit frames from skill names."""
import re

# Audited call targets in 单位函数_lsy_主角技能.as. Names select semantics, never frame numbers.
_ATTACK = {
    '寸拳': ('寸拳攻击',), '气动波': ('气动波攻击',), '踩人': ('踩人中心攻击', '踩人攻击'),
    '日字冲拳': ('日字冲拳攻击', '日字冲拳重击'), '组合拳': ('组合拳攻击', '组合拳重击'),
    '震地': ('震地攻击',), '地震': ('地震攻击',), '瞬步斩': ('瞬步斩攻击',),
    '凶斩': ('凶斩攻击',), '拔刀术': ('拔刀术攻击',), '龙斩': ('龙斩气伤', '龙斩刀伤'),
}
_BUFF = {'兴奋剂': '兴奋剂释放', '铁布衫': '铁布衫释放', '霸体': '霸体减伤', '觉醒霸体': '霸体减伤',
         '能量盾': '能量盾释放', '新能量盾': '新能量盾释放'}
_ACTION = {symbol: 'attack' for names in _ATTACK.values() for symbol in names}
_ACTION.update(dict.fromkeys(_BUFF.values(), 'buff'))
_ACTION.update({'位移技能移动': 'evade', '位移技能起手': 'branch', '翻滚换弹': 'reload',
                '震血攻击': 'secondaryAttack', '授予翻滚威力': 'buff', '铁布衫护盾释放': 'buff'})
_PRIMARY = {**_ATTACK, **{k: (v,) for k, v in _BUFF.items()}, '虎拳': ('子弹区域shoot传递',),
            '闪现': ('位移技能移动',), '小跳': ('位移技能移动',), '翻滚换弹': ('翻滚换弹',)}
_PROFILES = {'技能容器-' + k: k for k in _PRIMARY}
_PROFILES.update({'火凤套装_冷兵器_' + k: k for k in ('凶斩', '瞬步斩', '拔刀术')})
# These helpers can decline to apply the effect. Keep the logic in AS2, not copied thresholds.
_GATED = {'震血攻击', '铁布衫护盾释放', '能量盾释放', '新能量盾释放', '霸体减伤', '兴奋剂释放', '铁布衫释放', '位移技能移动'}
_MOVES = {'_parent.攻击时移动', '_parent.攻击时按键四向移动', '_parent.攻击时可改变移动方向',
          '_parent.攻击时可斜向改变移动方向', '_root.空中控制器.启用快速下落', '_root.空中控制器.设置源'}
_NON_EFFECTS = {
    'Key.isDown', 'Math.abs', 'Number', '_parent.attachMovie', '_parent.getNextHighestDepth',
    '_parent.localToGlobal', '_parent.冷兵器攻击搓招', '_parent.刀.刀.装扮.localToGlobal',
    '_parent.攻击呐喊', '_parent.联机2015发送角色数据', '_parent.觉醒霸体特效.removeMovieClip',
    '_root.gameworld.globalToLocal', '_root.子弹属性初始化', '_root.技能函数.小跳移动距离计算',
    '_root.播放音效', '_root.消弹属性初始化', '_root.火凤套装接口.冻结子弹', '_root.火凤套装接口.空手补项',
    '_root.火凤套装接口.锋利度', '_root.空中控制器._hasAnySource', '_root.空中控制器.停止',
    '_root.空中控制器.启用自然落地', '_root.空中控制器.确保', '_root.空中控制器.震地仍需下落',
    'prevUnload.apply', 'this.__quakeWait',
}
_EFFECTS = {'attack', 'secondaryAttack', 'buff', 'move', 'evade', 'reload'}
_TOKEN = re.compile(r'''//[^\r\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|'''
                    r'''[\w$]+|[=!]==|[=!<>]=|&&|\|\||\S''', re.S)
_NAME = re.compile(r'[\w$]+')
_CONTROL = {'if', 'while', 'for', 'onClipEvent', 'on'}
_JUMP = {'gotoAndStop', 'gotoAndPlay', 'play', 'stop', 'nextFrame', 'prevFrame'}


def _statements(body, dynamic):
    """Yield calls and simple alias assignments with lexical conditions and trigger.

    Only control forms present in the audited symbols are supported. Treat helper function
    declarations, including anonymous callbacks, as deferred code, never an immediate effect.
    """
    words, lines = [], []
    offset, line = 0, 1
    for match in _TOKEN.finditer(body):
        token = match[0]
        if not token.startswith(('//', '/*')):
            words.append(token)
            line += body.count('\n', offset, match.start())
            offset = match.start()
            lines.append(line)
    end = len(words)
    words.extend([''] * 8)  # lookahead through local = _root . 技能函数 . helper ;
    pairs, stack = {}, []
    closes = {')': '(', '}': '{', ']': '['}
    for i in range(end):
        if words[i] in ('(', '{', '['):
            stack.append(i)
        elif words[i] in closes:
            if not stack or words[stack[-1]] != closes[words[i]]:
                dynamic(lines[i], 'unbalanced')
                return
            pairs[stack.pop()] = i
    if stack:
        dynamic(lines[stack[-1]], 'unbalanced')
        return

    def walk(i, limit, guard=None, trigger=None, single=False):
        conditional_expression = False
        while i < limit:
            word = words[i]
            if word == 'function':
                # AS2 permits a return type between the parameter list and body.
                while i < limit and words[i] != '{':
                    i += 1
                i = pairs.get(i, limit) + 1
            elif word == '{' and i in pairs:
                yield from walk(i + 1, pairs[i], guard, trigger)
                i = pairs[i] + 1
                if single:
                    return i
            elif word in _CONTROL and words[i + 1] == '(' and i + 1 in pairs:
                close = pairs[i + 1]
                expr = ''.join(words[i + 2:close])
                if word in ('onClipEvent', 'on'):
                    i = yield from walk(close + 1, limit, guard, expr, True)
                else:
                    yield from walk(i + 2, close, guard, trigger)
                    i = yield from walk(close + 1, limit, _and(guard, expr), trigger, True)
                    if word == 'if' and words[i] == 'else':
                        i = yield from walk(i + 1, limit, _and(guard, '!(' + expr + ')'), trigger, True)
                if single:
                    return i
            elif word in ('switch', 'with', '?') or (word == ']' and words[i + 1] == '('):
                dynamic(lines[i], 'computedCall' if word == ']' else word)
                conditional_expression = True
                i += 1
            elif _NAME.fullmatch(word):
                start = i
                while words[i + 1] == '.' and _NAME.fullmatch(words[i + 2]):
                    i += 2
                path = ''.join(words[start:i + 1])
                if start and words[start - 1] == 'var' and words[i + 1] == ':' and words[i + 3] == '=':
                    i += 2  # var alias:Function = _root.技能函数.foo;
                if words[i + 1] == '(' and i + 1 in pairs:
                    args = words[i + 2:pairs[i + 1]]
                    if conditional_expression:
                        dynamic(lines[start], 'conditionalCall')
                    call_guard = _and(guard, 'dynamic') if conditional_expression else guard
                    yield path, args, lines[start], call_guard, trigger, None
                elif words[i + 1] == '=':
                    alias = None
                    follows_newline = (i + 7 < end and lines[i + 7] > lines[i + 6]
                                       and _NAME.fullmatch(words[i + 7]))
                    if (words[i + 2:i + 6] == ['_root', '.', '技能函数', '.']
                            and (words[i + 7] in (';', '', '}') or follows_newline)):
                        alias = words[i + 6]
                    yield path, None, lines[start], guard, trigger, alias
                i += 1
            else:
                i += 1
                if word in ('&&', '||'):
                    conditional_expression = True
                elif word == ';':
                    conditional_expression = False
                if single and word == ';':
                    return i
        return i

    yield from walk(0, end)


def _and(a, b):
    return f'({a})&&({b})' if a and b else a or b


def _target(args):
    if len(args) == 1:
        if args[0].isdigit():
            return int(args[0])
        if args[0].startswith(('"', "'")):
            return args[0][1:-1]
    return None


def analyze(linkage: str, scripts: list[dict]) -> dict:
    """Map XFL calls to source events (one-based parent timeline positions, not elapsed ticks)."""
    profile = _PROFILES.get(linkage)
    expected = _PRIMARY.get(profile, ())
    events, jumps, aliases, unknown, dynamic_sites = [], [], {}, set(), []
    for row in sorted(scripts, key=lambda s: s['frame']):
        source, frame = row['kind'], row['frame']
        if type(frame) is not int or frame < 1 or source not in ('script', 'clip'):
            raise ValueError(f'{linkage} 无效帧或脚本类型 {frame} {source}')
        def dynamic(line, reason):
            dynamic_sites.append(dict(frame=frame, source=source, line=line, reason=reason))

        # A placed clip has a different this from the container. Never borrow its aliases.
        scope = aliases if source == 'script' else {}
        for path, args, line, guard, trigger, alias in _statements(row['body'], dynamic):
            local = path.removeprefix('this.')
            if args is None:
                if '.' not in local:
                    if alias and not guard:
                        scope[local] = alias
                    else:
                        scope.pop(local, None)
                continue
            symbol = path.rsplit('.', 1)[-1]
            event = dict(frame=frame, source=source, line=line, layer=row.get('layer', ''),
                         symbol=symbol, conditional=bool(guard), guard=guard, primary=False)
            if source == 'clip':
                event.update(trigger=trigger, libraryItemName=row.get('libraryItemName', ''),
                             instanceName=row.get('instanceName', ''))
            jump = path.removeprefix('_parent.') if source == 'clip' else local
            if jump in _JUMP and (source == 'script' or path.startswith('_parent.')):
                target = _target(args)
                if jump.startswith('goto') and target is None:
                    dynamic(line, 'jumpTarget')
                jumps.append(dict(event, kind=jump, target=target, expression=''.join(args)))
                continue
            helper = symbol if path == '_root.技能函数.' + symbol else scope.get(local)
            if helper in _ACTION:
                kind = _ACTION[helper]
                event.update(primary=helper in expected, helper=helper)
                if helper in _GATED:
                    event.update(conditional=True, requires='_root.技能函数.' + helper)
                if helper == '位移技能起手':
                    # MovementSkillDirection.begin jumps on the container, not the placed clip.
                    if (len(args) == 5 and args[1::2] == [',', ',']
                            and all(a.startswith(('"', "'")) for a in args[2::2])):
                        for branch, label in zip(('side', 'forward'), args[2::2]):
                            branch_guard = _and(guard, f'intent.branch=="{branch}"')
                            jumps.append(dict(event, kind='gotoAndPlay', target=label[1:-1], guard=branch_guard,
                                              conditional=True, via='MovementSkillDirection.begin'))
                    else:
                        dynamic(line, 'branchLabels')
                if kind == 'attack' and profile and not event['primary']:
                    unknown.add(path)
                    kind = 'secondaryAttack'
            elif path in ('_root.子弹区域shoot', '_root.子弹区域shoot传递'):
                event['primary'] = symbol in expected and source == 'clip' and trigger == 'load'
                kind = 'attack' if event['primary'] else 'secondaryAttack'
            elif path in ('_root.技能路由.动画完毕', '_root.战技路由.动画完毕'):
                kind = 'complete'
            elif path == '_parent.动画完毕':
                kind = 'abort'
            elif path in ('消弹', 'this.消弹', '_root.消除子弹'):
                kind = 'cancelProjectile'
            elif path in _MOVES:
                kind = 'move'
            elif path in ('_parent.UpdateBigSmallState', '_parent.UpdateSmallState'):
                kind = 'stage'
                event['expression'] = ''.join(args)
            elif path in ('_parent.刚体控制器.gotoAndPlay', '_parent.刚体控制器.gotoAndStop'):
                # Builtin opcodes need not emit the method's name, but the controller is explicit.
                kind = 'controller'
                event.update(symbol='刚体控制器', action=symbol, target=_target(args))
            elif path in _NON_EFFECTS or path in ('return', 'switch', 'with', 'catch'):
                continue
            elif local in _ACTION:
                kind = 'unresolved'
                # Known unbound call in 霸体. It is not evidence of startup damage.
                if (profile, path) != ('霸体', '寸拳攻击'):
                    unknown.add(path)
            else:
                unknown.add(path)
                continue
            if source == 'clip' and trigger not in ('load', 'enterFrame'):
                event.update(primary=False, conditional=True, deferredKind=kind)
                kind = 'deferred'
                unknown.add(path)
            events.append(dict(event, kind=kind))

    def frames(kind):
        return sorted({e['frame'] for e in events if e['kind'] == kind})

    effects = [e for e in events if e['kind'] in _EFFECTS]
    primary = [e for e in effects if e['primary']]
    attacks = [e for e in primary if e['kind'] == 'attack']
    completion = frames('complete')
    present = {e.get('helper', e['symbol']) for e in primary}
    if profile and not unknown and not dynamic_sites and completion and present.issuperset(expected):
        coverage = 'reviewed'
    elif profile or effects:
        coverage = 'partial'
    else:
        coverage = 'unsupported'
    return {
        'profile': profile, 'knownProfile': profile is not None, 'coverage': coverage,
        'unknownSymbols': sorted(unknown), 'dynamicSites': dynamic_sites, 'events': events, 'jumps': jumps,
        'effectKinds': sorted({e['kind'] for e in effects}),
        'firstEffectFrame': primary[0]['frame'] if primary else None,
        'firstAnyEffectFrame': effects[0]['frame'] if effects else None,
        'firstAttackFrame': attacks[0]['frame'] if attacks else None,
        'lastAttackFrame': attacks[-1]['frame'] if attacks else None,
        'hasConditionalAttack': any(e['conditional'] for e in attacks),
        'completionFrames': completion, 'abortFrames': frames('abort'),
    }
