#!/usr/bin/env python3
"""Assemble exact editable PCM and a local Sound anchor in the existing XFL.

Only source XML/WAV/DAT is written. CS6 must publish the real SWF. The native
soundDataHRef layout (raw PCM, exportFormat=14) was independently observed in
FFDec 21.1.1's CS6 XFL export of the historical carrier. No carrier code enters
the new owner. Canonical editable WAV files remain in sounds/export/武器.
"""
from pathlib import Path
import argparse, hashlib, io, json, re, wave

ROOT = Path(__file__).resolve().parents[2]
OWNER = ROOT / 'flashswf/arts/new/Antigravity专用素材'
NS = 'Antigravity/Sam4音频'
ANCHOR = 'Sam4SbcAudioAnchor'


def generated_files():
    manifest = json.loads((ROOT / 'tools/issue541/audio-provenance.json').read_text())
    files = {}
    media = []
    for index, row in enumerate(manifest['sounds'], 1):
        wav = (ROOT / row['path']).read_bytes()
        assert hashlib.sha256(wav).hexdigest() == row['wavSha256'], 'canonical WAV drift'
        with wave.open(io.BytesIO(wav), 'rb') as w:
            assert (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()) == (1, 2, 44100, row['samples'])
            pcm = w.readframes(w.getnframes())
        assert hashlib.sha256(pcm).hexdigest() == row['pcmSha256'], 'canonical PCM drift'
        wav_name = Path(row['path']).name
        data_name = row['linkage'] + '.dat'
        files[OWNER / 'LIBRARY' / NS / wav_name] = wav
        files[OWNER / 'bin' / data_name] = pcm
        media.append('          <DOMSoundItem name="%s/%s" itemID="6b541000-%08x" sourceLastImported="0" externalFileSize="%d" href="%s/%s" soundDataHRef="%s" format="44kHz 16bit Mono" exportFormat="14" exportBits="0" sampleCount="%d" linkageIdentifier="%s" linkageExportForAS="true" linkageExportInFirstFrame="true"/>\n' % (NS, wav_name, index, len(wav), NS, wav_name, data_name, row['samples'], row['linkage']))
    symbol = '''<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" name="Antigravity/Sam4音频/Sam4SbcAudioAnchor" itemID="6b541000-00000003" linkageExportForAS="true" linkageIdentifier="Sam4SbcAudioAnchor" linkageExportInFirstFrame="true">
  <timeline><DOMTimeline name="Sam4SbcAudioAnchor"><layers><DOMLayer name="停止层" color="#4FFF4F"><frames><DOMFrame index="0" keyMode="9728"><Actionscript><script><![CDATA[stop();]]></script></Actionscript><elements/></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline>
</DOMSymbolItem>
'''
    files[OWNER / 'LIBRARY' / NS / (ANCHOR + '.xml')] = symbol.encode()
    doc_path = OWNER / 'DOMDocument.xml'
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
