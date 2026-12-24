#!/usr/bin/env python3
"""Fetch only the reviewed synthetic archives. Never execute their bundled runners."""
import argparse
import hashlib
import io
import json
import pathlib
import stat
import urllib.request
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def prepare(destination, manifest):
    destination.mkdir(parents=True, exist_ok=True)
    results = []
    for entry in manifest['archives']:
        target = destination / entry['id']
        archive = destination / (entry['id'] + '.zip')
        if archive.exists():
            data = archive.read_bytes()
        else:
            with urllib.request.urlopen(entry['url'], timeout=45) as response:
                data = response.read(entry['archiveBytes'] + 1)
        if len(data) != entry['archiveBytes'] or sha(data) != entry['archiveSha256']:
            raise ValueError('Archive identity mismatch: ' + entry['id'])
        # Validate every member before writing anything. Files are accepted by an
        # exact manifest, not by extensions; README/runners remain in the ZIP.
        with zipfile.ZipFile(io.BytesIO(data)) as source:
            if sum(i.file_size for i in source.infolist()) > 3_000_000:
                raise ValueError('Expanded archive exceeds limit')
            for info in source.infolist():
                path = pathlib.PurePosixPath(info.filename)
                if path.is_absolute() or '..' in path.parts or '\\' in info.filename:
                    raise ValueError('Unsafe ZIP member')
                if stat.S_ISLNK(info.external_attr >> 16):
                    raise ValueError('Symlink ZIP member')
            checked = []
            for item in entry['files']:
                data_item = source.read(item['path'])
                if len(data_item) != item['bytes'] or sha(data_item) != item['sha256']:
                    raise ValueError('Member identity mismatch: ' + item['path'])
                checked.append((item['path'], data_item))
            for name, content in checked:
                out = target / name
                out.parent.mkdir(parents=True, exist_ok=True)
                if out.is_symlink() or any(p.is_symlink() for p in out.parents):
                    raise ValueError('Refusing cache symlink')
                out.write_bytes(content)
        if not archive.exists():
            archive.write_bytes(data)
        results.append({'id': entry['id'], 'status': 'PASS', 'sha256': entry['archiveSha256']})
    return results


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', required=True, type=pathlib.Path)
    args = parser.parse_args()
    manifest = json.loads(pathlib.Path(__file__).with_name('corpus-manifest.json').read_text())
    print(json.dumps(prepare(args.cache.resolve(), manifest), indent=2))
