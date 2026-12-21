#!/usr/bin/env python3
"""Re-run the same corpus from a minimal, differently rooted production-input copy.

This is an input subset, not a second game checkout or a native environment.
"""
import argparse, hashlib, json, shutil, subprocess
from pathlib import Path

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,required=True)
    ap.add_argument('--run',type=Path,required=True)
    ap.add_argument('--out',type=Path,required=True)
    a=ap.parse_args();out=a.out.resolve()
    if out.exists():raise SystemExit('Fresh output required')
    out.mkdir(parents=True);mirror=out/'production-input-subset'
    manifest=json.loads((a.run/'manifest.json').read_text())
    for f in manifest['files']:
        src=a.repo/f['path'];dst=mirror/f['path']
        if sha(src)!=f['sha256']:raise SystemExit('Input drift: '+f['path'])
        dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src,dst)
    adapter=Path(__file__).parent/'source_adapter.js'
    cmd=['node',str(adapter.resolve()),'--repo',str(mirror),'--input',str((a.run/'inputs.json').resolve()),'--out',str(out/'results.json')]
    p=subprocess.run(cmd,capture_output=True,text=True,check=True)
    (out/'replay.log').write_text(p.stdout+p.stderr)
    expected,actual=sha(a.run/'results.json'),sha(out/'results.json')
    report={'status':'PASS' if expected==actual else 'FAIL','input_files':len(manifest['files']),
            'results_sha256':actual,'reference_sha256':expected,'byte_identical':actual==expected,
            'original_repo':str(a.repo.resolve()),'replay_repo':str(mirror),
            'scope':'same frozen source inputs at different root, no Git or game installation in mirror',
            'cases':len(json.loads((a.run/'inputs.json').read_text())['cases']),
            'command':cmd,'native':'NOT_RUN'}
    (out/'portability.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report))
    if expected!=actual:raise SystemExit(1)
if __name__=='__main__':main()
