#!/usr/bin/env python3
"""Assemble current editable PCM and a local Sound anchor in the existing XFL.

Only source XML/WAV/DAT is written. CS6 must publish the real SWF. The native
soundDataHRef layout (raw PCM, exportFormat=14) was independently observed in
FFDec 21.1.1's CS6 XFL export of the historical carrier. No carrier code enters
the new owner. Canonical editable WAV files remain in sounds/export/武器.
"""
from pathlib import Path, PurePosixPath
import argparse, hashlib, io, json, re, runpy, wave
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
OWNER = ROOT / 'flashswf/arts/new/Antigravity专用素材'
NS = 'Antigravity/Sam4音频'
ANCHOR = 'Sam4SbcAudioAnchor'
PATHS = runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
LINKAGES = frozenset(('Sam4CannonChargeFull', 'Sam4CannonRollLoop'))


def current_sounds(root=ROOT, config=None):
    """Read the author inputs; historical extraction hashes are not an edit lock.

    root/config are explicit source ports for isolated author-variation tests.
    The fixed linkage pair is the existing runtime interface, not the WAV name,
    duration, waveform or historical source path.
    """
    root = Path(root)
    if config is None:
        config = json.loads((root / 'tools/issue541/audio-sources.json').read_text(encoding='utf-8-sig'))
    assert config.get('schema') == 'cfn541-audio-inputs.v1', 'current audio input schema'
    inputs = config.get('sounds', [])
    assert len(inputs) == len(LINKAGES) and {r.get('linkage') for r in inputs} == LINKAGES, 'unique current audio linkage pair'
    result = []
    names = set()
    for row in inputs:
        name = PATHS['relative_name'](row['path'])
        filename = PurePosixPath(name).name
        assert filename not in names and filename.lower().endswith('.wav'), 'unique editable WAV filenames'
        names.add(filename)
        raw = PATHS['source_file'](root, name).read_bytes()
        with wave.open(io.BytesIO(raw), 'rb') as w:
            # The existing XFL raw-PCM encoder supports this format. Authors may
            # replace waveform/duration/path without changing historical proof.
            assert (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getcomptype()) == (1, 2, 44100, 'NONE'), 'supported PCM16 mono/44100 source: ' + name
            samples = w.getnframes()
            pcm = w.readframes(samples)
        assert samples > 0 and len(pcm) == samples * 2, 'complete nonempty PCM source: ' + name
        result.append({'path':name, 'linkage':row['linkage'], 'samples':samples,
            'channels':1, 'sampleBits':16, 'rate':44100, 'seconds':samples / 44100,
            'wavSha256':hashlib.sha256(raw).hexdigest(), 'pcmSha256':hashlib.sha256(pcm).hexdigest(),
            'wav':raw, 'pcm':pcm})
    return result


def generated_files(root=ROOT, config=None):
    root = Path(root)
    owner = root / 'flashswf/arts/new/Antigravity专用素材'
    files = {}
    media = []
    for index, row in enumerate(current_sounds(root, config), 1):
        wav, pcm = row['wav'], row['pcm']
        wav_name = PurePosixPath(row['path']).name
        data_name = row['linkage'] + '.dat'
        files[owner / 'LIBRARY' / NS / wav_name] = wav
        files[owner / 'bin' / data_name] = pcm
        xml_name = escape(wav_name, {'"':'&quot;'})
        media.append('          <DOMSoundItem name="%s/%s" itemID="6b541000-%08x" sourceLastImported="0" externalFileSize="%d" href="%s/%s" soundDataHRef="%s" format="44kHz 16bit Mono" exportFormat="14" exportBits="0" sampleCount="%d" linkageIdentifier="%s" linkageExportForAS="true" linkageExportInFirstFrame="true"/>\n' % (NS, xml_name, index, len(wav), NS, xml_name, data_name, row['samples'], row['linkage']))
    symbol = '''<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" name="Antigravity/Sam4音频/Sam4SbcAudioAnchor" itemID="6b541000-00000003" linkageExportForAS="true" linkageIdentifier="Sam4SbcAudioAnchor" linkageExportInFirstFrame="true">
  <timeline><DOMTimeline name="Sam4SbcAudioAnchor"><layers><DOMLayer name="停止层" color="#4FFF4F"><frames><DOMFrame index="0" keyMode="9728"><Actionscript><script><![CDATA[stop();]]></script></Actionscript><elements/></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline>
</DOMSymbolItem>
'''
    files[owner / 'LIBRARY' / NS / (ANCHOR + '.xml')] = symbol.encode()
    doc_path = owner / 'DOMDocument.xml'
    raw = doc_path.read_bytes()
    newline = '\r\n' if b'\r\n' in raw else '\n'
    doc = raw.decode('utf-8').replace('\r\n', '\n')
    # Only this task's exact nodes are replaced. Other authors' source is kept.
    for pattern in [r'^\s*<DOMSoundItem name="Antigravity/Sam4音频/[^\n]+\n',
                    r'^\s*<DOMFolderItem name="Antigravity/Sam4音频"[^\n]+\n',
                    r'^\s*<Include href="Antigravity/Sam4音频/Sam4SbcAudioAnchor.xml"[^\n]+\n']:
        doc = re.sub(pattern, '', doc, flags=re.M)
    folder = '          <DOMFolderItem name="Antigravity/Sam4音频" itemID="6b541000-00000004"/>\n'
    assert doc.count('     </folders>') == 1
    doc = doc.replace('     </folders>', folder + '     </folders>')
    if '<media>' in doc:
        assert doc.count('     </media>') == 1
        doc = doc.replace('     </media>', ''.join(media) + '     </media>')
    elif '<media/>' in doc:
        doc = doc.replace('     <media/>', '     <media>\n' + ''.join(media) + '     </media>')
    else:
        doc = doc.replace('     <symbols>', '     <media>\n' + ''.join(media) + '     </media>\n     <symbols>')
    assert doc.count('     <symbols>') == 1
    include = '          <Include href="Antigravity/Sam4音频/Sam4SbcAudioAnchor.xml" itemID="6b541000-00000003" loadImmediate="true"/>\n'
    doc = doc.replace('     <symbols>\n', '     <symbols>\n' + include)
    files[doc_path] = doc.replace('\n', newline).encode()
    return files


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    files = generated_files()
    for path, data in files.items():
        if args.check:
            assert path.is_file() and path.read_bytes() == data, 'source assembly drift: ' + str(path.relative_to(ROOT))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
    print(json.dumps({'status':'PASS','generatedSourceFiles':len(files),'native':'NOT_RUN','swfWrites':0}))


if __name__ == '__main__': main()
