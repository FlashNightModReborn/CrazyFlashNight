#!/usr/bin/env python3
"""Reproducible cadence lexical inventory; records coverage rather than assuming hits are live code.
Outputs are research evidence, not runtime inputs. Usage: --repo PATH --output DIRECTORY
"""
from __future__ import annotations
import argparse, csv, hashlib, json, re, subprocess
from collections import Counter
from pathlib import Path
from inventory_text import decode_source

TERMS = ['interval','射击速度','发射间隔毫秒','发射计划帧数','__pendingFireInterval','_lastShotTimes',
         'armRateLimit','keepshooting','fillrate','每帧补弹数','processShot','updateBullet',
         'continuousShoot','ShootInitCore','WeaponFireCore','子弹区域shoot传递','长枪射击','手枪射击',
         '半自动','枪械师','射击许可标签','射击最大后摇','gameFrame','gameFrameAdvanced',
         'ShootCore','__pendingFireCadence','manualDue','发射技能枪弹','手枪射击间隔帧',
         '添加循环任务','setInterval','当前已持续帧','子弹区域shoot']
PATTERN = re.compile('|'.join(re.escape(t) for t in TERMS))
SOURCE_EXT = {'.as','.ts','.js','.mjs','.cjs','.xml','.json','.ps1'}

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[2])
    ap.add_argument('--output',type=Path,required=True)
    a=ap.parse_args(); repo=a.repo.resolve(); out=a.output.resolve(); out.mkdir(parents=True,exist_ok=True)
    sha=subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip()
    raw=subprocess.check_output(['git','ls-tree','-r','-z','HEAD'],cwd=repo)
    tree=[]
    for entry in raw.split(b'\0'):
        if not entry:continue
        meta,name=entry.split(b'\t',1); mode,kind,oid=meta.decode().split()
        tree.append((name.decode(),oid))
    known={name for name,oid in tree}
    for name in subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z'],cwd=repo).split(b'\0'):
        if name and name.decode() not in known:tree.append((name.decode(),None))
    rows=[]; corpus=[]; missing=[]; binaries=[]; categories=Counter()
    for name,oid in sorted(tree):
        p=repo/name; ext=p.suffix.lower()
        if ext=='.swf': binaries.append({'path':name,'gitBlob':oid,'present':p.exists()});continue
        if ext not in SOURCE_EXT:continue
        if not name.startswith(('scripts/','data/','tools/','launcher/','flashswf/','CRAZYFLASHER7MercenaryEmpire/')):continue
        if not p.is_file():missing.append({'path':name,'gitBlob':oid});continue
        raw=p.read_bytes()
        try:text,encoding,encoding_evidence=decode_source(raw)
        except (UnicodeDecodeError,LookupError):
            missing.append({'path':name,'gitBlob':oid,'reason':'undecodable_without_guessing'});continue
        is_xfl=ext=='.xml' and ('/LIBRARY/' in name or name.startswith('CRAZYFLASHER7MercenaryEmpire/') or name.startswith('flashswf/'))
        if is_xfl:
            # Preserve original source line identity while excluding polygon/fill XML noise.
            blocks=[]
            for m in re.finditer(r'<script[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*</script>',text):
                prefix=text[:m.start(1)].count('\n')
                blocks.extend((prefix+i+1,line) for i,line in enumerate(m.group(1).splitlines()))
            scope='xfl_script'
        else:
            blocks=enumerate(text.splitlines(),1)
            scope='test' if re.search(r'(Test\.(as|ts|js)$|/tests?/|/test-runners/|/test-|/run-.*tests)',name) else ('data' if name.startswith('data/') else 'code')
        hits=0
        for line,textline in blocks:
            if not PATTERN.search(textline):continue
            matches=sorted(t for t in TERMS if t in textline)
            stripped=textline.strip()
            comment=stripped.startswith(('//','*','/*','<!--','# '))
            row={'path':name,'line':line,'scope':scope,'commentOnly':comment,'symbols':matches,'text':stripped}
            rows.append(row);hits+=1
            for term in matches:categories[term]+=1
        corpus.append({'path':name,'gitBlob':oid,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'scope':scope,'matchingLines':hits,'encoding':encoding,'encodingEvidence':encoding_evidence})
    (out/'producer-consumer-hits.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
    with (out/'producer-consumer-hits.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=['path','line','scope','commentOnly','symbols','text']);w.writeheader()
        w.writerows({**r,'symbols':'|'.join(r['symbols'])} for r in rows)
    summary={'schema':'cfn-fire-cadence-inventory.v2','baseline':sha,
             'meaning':'Lexical closure and coverage evidence; each hit is a candidate, not proof of live reachability.',
             'scannedFiles':len(corpus),'candidateNewFiles':sum(x['gitBlob'] is None for x in corpus),'matchingLines':len(rows),'bySymbol':dict(sorted(categories.items())),
             'byScope':dict(Counter(r['scope'] for r in rows)),'missingSourceFiles':len(missing),
             'encodingCounts':dict(Counter(r['encoding'] for r in corpus)),
             'encodingDeclarationMismatches':[r['path'] for r in corpus if r['encodingEvidence'].startswith('xml-byte-order-mismatch')],'swfFiles':len(binaries),'swfPresent':sum(x['present'] for x in binaries),
             'limitations':['Missing sparse-checkout XFL files are explicit coverage gaps.',
                            'SWF bytecode semantics and runtime reachability require their dedicated native audit.',
                            'Input hashes bind this worktree; baseline git blob identifies the comparison source.',
                            'commentOnly is a line-prefix hint, not AST reachability or a complete block-comment parse.']}
    (out/'inventory-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    (out/'inventory-corpus.json').write_text(json.dumps({'sources':corpus,'missingSources':missing,'swf':binaries},ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(summary,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
