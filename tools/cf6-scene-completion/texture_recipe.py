"""Keep the exact CS6 import recipe that produced an existing texture seed."""
import hashlib
import json
import re
from pathlib import PureWindowsPath


def archived_recipe(generated, root, target, archived, receipt):
    """Replay only the original checkout prefix. Never access the archived paths."""
    if (len(archived) != receipt['bytes'] or
            hashlib.sha256(archived).hexdigest() != receipt['sha256']):
        raise ValueError('Changed texture import recipe')
    if archived == generated:
        return archived

    # The seed, receipt and every PNG must share one Windows checkout. Compare
    # the complete program, including the action code and all path suffixes.
    match = re.search(rb'^var target = FLfile\.platformPathToURI\((.+)\);$', archived, re.M)
    if not match:
        raise ValueError('Missing texture import target')
    old_target = PureWindowsPath(json.loads(match.group(1)))
    suffix = PureWindowsPath(target.relative_to(root))
    if (not re.fullmatch('[a-zA-Z]:', old_target.drive) or not old_target.is_absolute()
            or '..' in old_target.parts or old_target.parts[-len(suffix.parts):] != suffix.parts):
        raise ValueError('Unexpected texture import target')
    old_root = old_target.parents[len(suffix.parts) - 1]
    def prefix(base):
        return json.dumps(str(base), ensure_ascii=False)[:-1].encode('utf8') + b'\\\\'
    local = prefix(PureWindowsPath(root))
    if local not in generated or generated.replace(local, prefix(old_root)) != archived:
        raise ValueError('Texture recipe differs beyond its original checkout')
    return archived
