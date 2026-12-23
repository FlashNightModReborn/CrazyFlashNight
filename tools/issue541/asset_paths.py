"""Repository/XFL names use '/', independently of the execution host.

These helpers operate on names, not on the current Windows drive. File-system
access still uses pathlib at the boundary. No case folding or Unicode rewrite.
"""
from pathlib import PurePosixPath
import posixpath
import re


def relative_name(value):
    value = str(value).replace('\\', '/')
    if not value or any(ord(ch)<32 for ch in value) or value.startswith('/') or re.match(r'^[A-Za-z]:', value):
        raise ValueError('expected a relative repository/XFL path: ' + value)
    parts = PurePosixPath(value).parts
    if '..' in parts or not parts or any(':' in part for part in parts):
        raise ValueError('path escapes its owner: ' + value)
    return PurePosixPath(*parts).as_posix()


def repository_name(path, root):
    return relative_name(path.relative_to(root))


def source_file(root, name):
    return root.joinpath(*PurePosixPath(relative_name(name)).parts)


def published_output(owner, flash_filename):
    # CS6 profiles name the SWF beside the XFL directory, not inside it.
    filename = str(flash_filename).replace('\\', '/')
    if filename.startswith('/') or re.match(r'^[A-Za-z]:', filename):
        raise ValueError('publish profile must use a relative output')
    parent = PurePosixPath(relative_name(owner)).parent.as_posix()
    return relative_name(posixpath.normpath(posixpath.join(parent, filename)))
