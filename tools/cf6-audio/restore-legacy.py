"""Restore hash-bound missing native SFX files without changing original authoring assets."""
from pathlib import Path
import argparse,hashlib,json,zlib
from lxml import etree as E
ROOT=Path(__file__).resolve().parents[2]
HERE=Path(__file__).resolve().parent
NS={'x':'http://ns.adobe.com/xfl/2008/'}
parser=argparse.ArgumentParser();parser.add_argument('--write',action='store_true');args=parser.parse_args()
config=json.loads((HERE/'legacy-assets.json').read_text('utf8'))
for row in config['files']:
    source=ROOT/row['source'];target=ROOT/row['target'];data=source.read_bytes()
    assert hashlib.sha256(data).hexdigest()==row['sha256'] and len(data)==row['bytes']
    assert zlib.crc32(data)&0xffffffff==row['sourceCrc32']
    document=ROOT/row['sourceMetadata']
    library_name=source.relative_to(document.parent/'LIBRARY').as_posix()
    metadata=E.parse(str(document)).find('.//x:DOMSoundItem[@name="'+library_name+'"]',NS)
    assert metadata is not None,library_name
    if 'sameAs' in row:
        assert (ROOT/row['sameAs']).read_bytes()==data,'Legacy linkage differs from canonical SFX'
        assert target.name==source.name
    assert int(metadata.get('externalFileCRC32'))==row['sourceCrc32'] and int(metadata.get('externalFileSize'))==row['bytes']
    if args.write:
        if target.exists():assert target.read_bytes()==data,'Preserve an independently supplied SFX'
        else:
            with target.open('xb') as f:f.write(data)
    assert target.read_bytes()==data
print(json.dumps({'ok':True,'restoredFiles':len(config['files']),'bytes':sum(r['bytes'] for r in config['files'])}))
