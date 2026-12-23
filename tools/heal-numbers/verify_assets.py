"""Check canonical healing asset calls and reject newly added direct positive HP writes.

Standard library only; does not edit archives or rely on installed Flash.
"""
from pathlib import Path
import argparse
import ast
from collections import Counter
import io
import json
import math
import re
import struct
import subprocess
import zipfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = json.loads((Path(__file__).parent / 'asset-contract.json').read_text('utf-8-sig'))
archives = {}


def open_archive(data):
    # Some Adobe archives have an incorrect directory length. Adjust RAM only.
    data = bytearray(data)
    end = data.rfind(b'PK\x05\x06')
    if end < 0:
        raise ValueError('Not an XFL ZIP archive')
    central = struct.unpack_from('<I', data, end + 16)[0]
    if data[central:central + 4] != b'PK\x01\x02':
        raise ValueError('Invalid central directory offset')
    struct.pack_into('<I', data, end + 12, end - central)
    return zipfile.ZipFile(io.BytesIO(data))


def member_text(source, member=None):
    if source.endswith('.fla'):
        if source not in archives:
            archives[source] = open_archive((ROOT / source).read_bytes())
        return archives[source].read(member).decode('utf-8-sig')
    return (ROOT / (member or source)).read_text('utf-8-sig')


def code_only(text):
    token = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|/\*[\s\S]*?\*/|//[^\r\n]*'
    return re.sub(token, lambda m: re.sub(r'[^\r\n]', ' ', m.group()), text)


def scripts(text):
    root = ET.fromstring(text)
    return '\n'.join(''.join(x.itertext()) for x in root.iter()
                     if x.tag.split('}')[-1] == 'script')


class Code:
    """Bounded lexical evidence, not an AS2 evaluator or a whole-program proof."""
    token = re.compile(r'/\*[\s\S]*?\*/|//[^\r\n]*|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|'
                       r'(?:[^\W\d]|\$)[\w$]*|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|'
                       r'===|!==|\+=|-=|\+\+|--|<=|>=|==|!=|&&|\|\||\S')

    def __init__(self, source):
        self.source = source
        self.matches = [m for m in self.token.finditer(source) if not m.group().startswith(('//', '/*'))]
        self.t = [m.group() for m in self.matches]
        self.pairs, stack = {}, []
        for i, token in enumerate(self.t):
            if token in ('(', '[', '{'):
                stack.append(i)
            elif token in (')', ']', '}'):
                if not stack or self.t[stack[-1]] != {')': '(', ']': '[', '}': '{'}[token]:
                    raise ValueError('HP_SCAN_SYNTAX: unbalanced ActionScript delimiter')
                start = stack.pop()
                self.pairs[start], self.pairs[i] = i, start
        if stack:
            raise ValueError('HP_SCAN_SYNTAX: unclosed ActionScript delimiter')
        self.locals, self.functions = [], []
        for i, token in enumerate(self.t):
            if token != 'function':
                continue
            if i + 1 >= len(self.t):
                continue
            begin, name = i + 1, None
            if self.t[begin] != '(':
                # AS2 accessors use function get/set property(...), while a
                # function literally named get/set still has just one name.
                if (self.t[begin] in ('get', 'set') and begin + 2 < len(self.t)
                        and self.t[begin + 2] == '('):
                    begin += 1
                name, begin = self.t[begin], begin + 1
            if begin >= len(self.t) or self.t[begin] != '(':
                continue
            end = self.pairs[begin]
            body = end + 1
            while body < len(self.t) and self.t[body] not in ('{', ';'):
                body += 1
            if body == len(self.t) or self.t[body] != '{':
                continue
            params = [self.t[j] for j in range(begin + 1, end) if j == begin + 1 or self.t[j - 1] == ',']
            self.locals.append([body, self.pairs[body], 'hp' in params])
            self.functions.append((name, body, self.pairs[body]))
        for i, token in enumerate(self.t):
            if token != 'var':
                continue
            owners = [s for s in self.locals if s[0] < i < s[1]]
            if not owners:
                continue  # Timeline/class variables are not proven function locals.
            owner = max(owners, key=lambda s: s[0])
            j, declaration = i + 1, True
            while j < owner[1] and self.t[j] != ';':
                if declaration:
                    owner[2] |= self.t[j] == 'hp'
                    declaration = False
                if self.t[j] in ('(', '[', '{'):
                    j = self.pairs[j]
                elif self.t[j] == ',':
                    declaration = True
                j += 1
        self.controls = []
        for i, token in enumerate(self.t[:-1]):
            if token in ('with', 'for', 'while', 'switch') and self.t[i + 1] == '(':
                body = self.pairs[i + 1] + 1
            elif token == 'do':
                body = i + 1
            else:
                continue
            self.controls.append((token, body, self.body_end(body)))

    def compact(self, start, end):
        return ''.join(self.t[start:end])

    def owner(self, index):
        return max((a for a, b in self.pairs.items() if a < index < b and self.t[a] == '{'), default=-1)

    def reference_start(self, end):
        start = end
        if self.t[start] in (']', ')'):
            start = self.pairs[start]
            if start and (self.t[start - 1] not in ('=', ';', '{', '}', ',', 'return')):
                start = self.reference_start(start - 1)
        if start > 1 and self.t[start - 1] == '.':
            start = self.reference_start(start - 2)
        return start

    def statement_end(self, start):
        i = start
        while i < len(self.t) and self.t[i] not in (';', '}'):
            if self.t[i] in ('(', '[', '{'):
                i = self.pairs[i]
            i += 1
        return i

    def body_end(self, start):
        """Exclusive end of a braced or single control body; no expression AST."""
        if start >= len(self.t): return len(self.t)
        token = self.t[start]
        if token == '{': return self.pairs[start] + 1
        if (token in ('if', 'for', 'while', 'with', 'switch')
                and self.t[start + 1:start + 2] == ['(']):
            end = self.body_end(self.pairs[start + 1] + 1)
            if token == 'if' and self.t[end:end + 1] == ['else']:
                end = self.body_end(end + 1)
            return end
        if token == 'do':
            end = self.body_end(start + 1)
            if self.t[end:end + 2] == ['while', '(']:
                end = self.pairs[end + 1] + 1
                if self.t[end:end + 1] == [';']: end += 1
            return end
        end = self.statement_end(start)
        return end + 1 if self.t[end:end + 1] == [';'] else end

    def function_owner(self, index):
        return max((a for _, a, b in self.functions if a < index < b), default=-1)

    def direct_statement(self, index):
        block = self.owner(index)
        return ((index == 0 or self.t[index - 1] in (';', '{', '}'))
                and not any(block < a < index < b and self.t[a] in ('(', '[')
                            for a, b in self.pairs.items()))

    def exits_before(self, start, end):
        """Explicit returns/jumps that can skip cleanup; nested functions are separate."""
        function = self.function_owner(start)
        for i in range(start + 1, end):
            if self.function_owner(i) != function: continue
            if self.t[i] == 'return': return True
            if self.t[i] not in ('break', 'continue'): continue
            targets = [(a, b) for kind, a, b in self.controls if a <= i < b
                       and kind in (('for', 'while', 'do', 'switch') if self.t[i] == 'break'
                                    else ('for', 'while', 'do'))]
            # A jump in an inner loop ending before cleanup does not skip it.
            if not targets or max(targets)[1] > end: return True
        return False

    def local_hp(self, index):
        bindings = [a for a, b, local in self.locals if a < index < b and local]
        if not bindings: return False
        binding = max(bindings)
        # A with-scope can redirect a bare property even when a local is declared.
        # An inner function's own parameter/var outranks a captured outer with.
        return not any(kind == 'with' and binding < body <= index < end
                       for kind, body, end in self.controls)

    def in_function(self, index, name):
        return any(n == name and a < index < b for n, a, b in self.functions)


def constant_number(expression):
    """Only pure finite literal arithmetic proves a non-positive increment."""
    def value(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return float(node.value)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            n = value(node.operand)
            return -n if isinstance(node.op, ast.USub) else n
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
            a, b = value(node.left), value(node.right)
            if isinstance(node.op, ast.Add): return a + b
            if isinstance(node.op, ast.Sub): return a - b
            if isinstance(node.op, ast.Mult): return a * b
            return a / b
        raise ValueError('not literal arithmetic')
    try:
        if len(expression) > 2048:
            return None
        result = value(ast.parse(expression, mode='eval').body)
        return result if math.isfinite(result) else None
    except (ValueError, SyntaxError, TypeError, OverflowError, ZeroDivisionError, RecursionError):
        return None


def hp_writes(source):
    code, findings = Code(source), []
    for i, token in enumerate(code.t):
        bracket = token in ('"hp"', "'hp'") and i > 1 and code.t[i - 1] == '[' and code.t[i + 1:i + 2] == [']']
        if token != 'hp' and not bracket:
            continue
        end = i + 1 if bracket else i
        qualified = bracket or i > 0 and code.t[i - 1] == '.'
        start = code.reference_start(end)
        if not qualified and code.local_hp(i):
            continue
        op = code.t[end + 1] if end + 1 < len(code.t) else ''
        stop, definite = end + 2, True
        if op == '++' or start > 0 and code.t[start - 1] == '++':
            if op != '++': start -= 1
        elif op in ('+=', '-=', '='):
            stop = code.statement_end(end + 2)
            rhs = code.compact(end + 2, stop)
            if op == '=':
                target = code.compact(start, end + 1)
                if rhs.startswith(target + '+') or rhs.startswith(target + '-'):
                    op, rhs = rhs[len(target)] + '=', rhs[len(target) + 1:]
                elif 'hp' in code.t[end + 2:stop] and '+' in code.t[end + 2:stop]:
                    op, rhs = '+=', 'unknown'
                else:
                    continue
            number = constant_number(rhs)
            if op == '-=':
                if number is None or number >= 0: continue
            elif number is not None and number <= 0:
                continue
            definite = number is not None
        else:
            continue
        findings.append({'signature': code.compact(start, stop),
                         'line': source.count('\n', 0, code.matches[i].start()) + 1,
                         'kind': 'positive' if definite else 'unresolved increment'})
    return findings


def direct_heals(code):
    return [row['signature'] for row in hp_writes(code)]


def call_arguments(code, begin):
    end, start, i, result = code.pairs[begin], begin + 1, begin + 1, []
    while i < end:
        if code.t[i] in ('(', '[', '{'):
            i = code.pairs[i]
        elif code.t[i] == ',':
            result.append(code.compact(start, i))
            start = i + 1
        i += 1
    result.append(code.compact(start, end))
    return result


def bridge_calls(code, bridge):
    prefix = ['_root', '.', '加血动作', '.', bridge, '(']
    result = []
    for i in range(len(code.t) - len(prefix) + 1):
        if code.t[i:i + len(prefix)] != prefix:
            continue
        begin, end = i + 5, code.pairs[i + 5]
        result.append({'start': i, 'end': end, 'target': call_arguments(code, begin)[0], 'block': code.owner(i)})
    return result


def healing_effect_in(code, body, target):
    # These are recognisable healing presentation markers, not required artwork
    # names. Replacing/removing an effect is allowed; a plain low-HP predicate,
    # ordinary sound or retreat action never acquires a healing requirement.
    names = {'药剂动画', '药剂动画-2', '翠绿增幅'}
    for i in range(body + 1, code.pairs[body] - 3):
        if code.t[i:i + 4] != ['_root', '.', '效果', '(']:
            continue
        if code.function_owner(i) != code.function_owner(body):
            continue
        args = call_arguments(code, i + 3)
        literal = args[0]
        if (len(args) >= 3 and len(literal) >= 2 and literal[0] in ('"', "'")
                and literal[-1] == literal[0] and literal[1:-1] in names
                and args[1:3] == [target + '._x', target + '._y']):
            return True
    return False


def verify_member(text, bridge, where):
    """Registered healing markers retain their seam; no frozen frame count."""
    total = 0
    for script in script_blocks(text):
        writes = hp_writes(script)
        if writes:
            raise ValueError(f"HEAL_DIRECT_WRITE: {where} line {writes[0]['line']} ({writes[0]['kind']}): {writes[0]['signature']}")
        code = Code(script)
        calls = bridge_calls(code, bridge)
        previous = None
        for call in calls:
            signature = code.compact(call['start'], call['end'] + 1)
            if (previous and call['block'] == previous['block']
                    and code.direct_statement(previous['start']) and code.direct_statement(call['start'])
                    and signature == code.compact(previous['start'], previous['end'] + 1)
                    and all(t == ';' for t in code.t[previous['end'] + 1:call['start']])):
                raise ValueError(f"HEAL_DUPLICATE: {where}: adjacent identical bridge invocation for {call['target']}")
            previous = call
        for i, token in enumerate(code.t[:-1]):
            if token != 'if' or code.t[i + 1] != '(':
                continue
            end = code.pairs[i + 1]
            body = end + 1
            if body == len(code.t) or code.t[body] != '{':
                continue
            condition = code.compact(i + 2, end)
            for hp in range(i + 2, end - 1):
                if code.t[hp] != 'hp': continue
                target = code.compact(code.reference_start(hp), hp - 1) if hp > 0 and code.t[hp - 1] == '.' else 'this'
                capped = code.t[hp + 1] in ('<', '<=') and 'hp满血值' in condition
                group_heal = (capped and code.in_function(hp, '集体加血')
                              and healing_effect_in(code, body, target))
                periodic = '全场帧回血' in code.t[i + 2:end]
                if not group_heal and not periodic: continue
                if not any(body < c['start'] < code.pairs[body] and c['target'] == target
                           and code.function_owner(c['start']) == code.function_owner(hp) for c in calls):
                    raise ValueError(f'HEAL_SEAM_MISSING: {where}: retained healing marker for {target} has no {bridge} bridge')
        total += len(calls)
    if not total:
        raise ValueError(f'HEAL_SEAM_MISSING: {where}: required asset member has no {bridge} bridge')
    return total


def script_blocks(text):
    return [''.join(node.itertext()) for node in ET.fromstring(text).iter() if node.tag.split('}')[-1] == 'script']


def verify_display_resets(text, where):
    count = 0
    for script in script_blocks(text):
        code = Code(script)
        calls = bridge_calls(code, '失效治疗显示')
        for i, token in enumerate(code.t[:-2]):
            if token != 'hp' or code.t[i + 1] != '=':
                continue
            if (i == 0 or code.t[i - 1] != '.') and code.local_hp(i):
                continue
            start, end = code.reference_start(i), code.statement_end(i + 2)
            target = code.compact(start, i - 1) if i > 0 and code.t[i - 1] == '.' else 'this'
            full = target + '.hp满血值' if target != 'this' else 'hp满血值'
            if code.compact(i + 2, end) not in (full, 'this.hp满血值' if target == 'this' else full):
                continue
            # The call must be a direct statement, not the unbraced body of
            # if/while/for or a short-circuit/ternary expression.
            if not any(c['start'] > end and c['block'] == code.owner(i) and c['target'] == target
                       and code.direct_statement(c['start']) and not code.exits_before(end, c['start']) for c in calls):
                raise ValueError(f'DISPLAY_RESET_MISSING: {where}: {target}.hp full reset needs a later unconditional display invalidation in the same block')
            count += 1
    if not count:
        raise ValueError(f'DISPLAY_RESET_MISSING: {where}: required restoration member has no reset/display pair')
    return count


def git_bytes(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, stderr=subprocess.DEVNULL)


def reject_added_writes(current, previous, where):
    old = Counter(previous)
    for signature, count in Counter(current).items():
        if count > old[signature]:
            raise ValueError('HEAL_ADDED_WRITE: ' + where + ' :: ' + signature
                             + ' (positive or unresolved HP increment; use the healing authority; rerun verify_assets.py --base <SHA>)')


def compare_diff(base):
    if not base or set(base) == {'0'}:
        return 0
    changed = git_bytes('diff', '--name-only', '-z', base, '--', 'scripts', 'flashswf').decode('utf-8').split('\0')
    for rel in filter(None, changed):
        if 'Test' in rel or '/test' in rel or '/unused/' in rel or not (ROOT / rel).is_file():
            continue
        if rel.endswith('.as'):
            # The authority is allowed to write HP; callers must delegate to it.
            if rel.endswith('/HealApplier.as'):
                continue
            current = direct_heals((ROOT / rel).read_text('utf-8-sig'))
            try:
                previous = direct_heals(git_bytes('show', base + ':' + rel).decode('utf-8-sig'))
            except subprocess.CalledProcessError:
                previous = []
            reject_added_writes(current, previous, rel)
        elif rel.endswith('.xml'):
            try:
                current = direct_heals(scripts((ROOT / rel).read_text('utf-8-sig')))
            except (ET.ParseError, UnicodeDecodeError):
                continue
            try:
                previous = direct_heals(scripts(git_bytes('show', base + ':' + rel).decode('utf-8-sig')))
            except (subprocess.CalledProcessError, ET.ParseError):
                previous = []
            reject_added_writes(current, previous, rel)
        elif rel.endswith('.fla'):
            with open_archive((ROOT / rel).read_bytes()) as current:
                try:
                    previous = open_archive(git_bytes('show', base + ':' + rel))
                except (subprocess.CalledProcessError, ValueError, zipfile.BadZipFile):
                    previous = None
                try:
                    for name in current.namelist():
                        if not name.endswith('.xml'):
                            continue
                        raw = current.read(name)
                        if b'<script' not in raw or b'hp' not in raw:
                            continue
                        positives = direct_heals(scripts(raw.decode('utf-8-sig')))
                        before = [] if previous is None or name not in previous.namelist() else direct_heals(
                            scripts(previous.read(name).decode('utf-8-sig')))
                        reject_added_writes(positives, before, rel + ' :: ' + name)
                finally:
                    if previous is not None:
                        previous.close()
    return len(list(filter(None, changed)))


def validate_assets():
    count = 0
    for source in CONTRACT['sources']:
        if not (ROOT / source['source']).is_file():
            raise ValueError('Missing source: ' + source['source'])
        for member in source['members']:
            text = member_text(source['source'], member['path'])
            count += verify_member(text, member['bridge'], source['source'] + ' :: ' + member['path'])
    resets = 0
    for reset in CONTRACT['displayResets']:
        text = member_text(reset['source'], reset.get('member'))
        resets += verify_display_resets(text, reset['source'] + ' :: ' + reset.get('member', ''))
    return {'healingBranches': count, 'projects': len(CONTRACT['sources']), 'displayResets': resets}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', help='Optional git base for added healing writes')
    args = parser.parse_args()
    result = validate_assets()
    changed = compare_diff(args.base)
    print(json.dumps({**result, 'diffFilesChecked': changed, 'passed': True,
                      'scope': 'lexical increments and registered healing markers; not AVM1 execution or arbitrary call-path proof'}))


if __name__ == '__main__':
    try:
        main()
    finally:
        for archive in archives.values():
            archive.close()
