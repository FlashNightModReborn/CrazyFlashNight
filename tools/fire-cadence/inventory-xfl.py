#!/usr/bin/env python3
"""Extract complete CDATA scripts and local symbol references from materialized frozen XFLs.
This proves source content, never compiled SWF parity or dynamic attachMovie reachability.
"""
from __future__ import annotations
import argparse, hashlib, html, json, re, subprocess
from collections import Counter
from pathlib import Path
from inventory_text import decode_source

FEATURES={
    'shared_core_reference':re.compile(r'ShootCore|ShootInitCore|WeaponFireCore|初始化并开始射击'),
    'legacy_positional_emitter':re.compile(r'子弹区域shoot(?!传递|表演)'),
    'presentation_emitter':re.compile(r'子弹区域shoot表演'),
    'direct_properties_emitter':re.compile(r'子弹区域shoot传递'),
    'skill_emitter':re.compile(r'发射技能枪弹|技能枪弹'),
    'legacy_ammo_counter':re.compile(r'长枪射击次数|手枪2?射击次数'),
    'timer_api':re.compile(r'setInterval|添加循环任务|添加冷却任务'),
    'interval_or_rate':re.compile(r'interval|射击速度|发射间隔|射击间隔'),
    'shot_entry':re.compile(r'开始射击|持续射击|长枪射击|手枪2?射击'),
}

def extract_document(name, raw):
    """Shared source reader; callers may supply exact git-show blobs without a checkout."""
    s,encoding,encoding_evidence=decode_source(raw)
    scripts=[]
    for m in re.finditer(r'<script[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*</script>',s):
        body=m.group(1);digest=hashlib.sha256(body.encode('utf-8')).hexdigest()
        scripts.append({'line':s[:m.start(1)].count('\n')+1,'sha256':digest,
            'features':[key for key,pattern in FEATURES.items() if pattern.search(body)],'text':body})
    header=re.search(r'<DOMSymbolItem\b([^>]*)>',s)
    attrs=dict(re.findall(r'([A-Za-z]+)="([^"]*)"',header.group(1))) if header else {}
    return {'path':name,'sha256':hashlib.sha256(raw).hexdigest(),'encoding':encoding,'encodingEvidence':encoding_evidence,
        'symbol':html.unescape(attrs.get('name','')),'exportedForAS':attrs.get('linkageExportForAS')=='true',
        'linkageIdentifier':attrs.get('linkageIdentifier'),
        'directReferences':sorted(set(html.unescape(v) for v in re.findall(r'\blibraryItemName="([^"]+)"',s))),
        'scripts':scripts}

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[2])
    ap.add_argument('--output',type=Path,required=True)
    a=ap.parse_args();repo=a.repo.resolve();out=a.output.resolve();out.mkdir(parents=True,exist_ok=True)
    names=subprocess.check_output(['git','ls-tree','-r','--name-only','-z','HEAD'],cwd=repo).decode().split('\0')
    rows=[];missing=[];decode_errors=[];groups={};feature_files={k:set() for k in FEATURES}
    for name in sorted(names):
        if not name.lower().endswith('.xml') or not name.startswith(('flashswf/','CRAZYFLASHER7MercenaryEmpire/')):continue
        p=repo/name
        if not p.is_file():missing.append(name);continue
        raw=p.read_bytes()
        try:row=extract_document(name,raw)
        except (UnicodeDecodeError,LookupError) as error:
            decode_errors.append({'path':name,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'error':str(error)})
            continue
        for script in row['scripts']:
            body=script['text'];digest=script['sha256'];line=script['line'];features=script['features']
            if features:
                group=groups.setdefault(digest,{'sha256':digest,'features':features,'text':body,'locations':[]})
                group['locations'].append({'path':name,'line':line})
                for feature in features:feature_files[feature].add(name)
        rows.append(row)
    summary={'schema':'cfn-fire-cadence-xfl-source.v2','baseline':subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip(),
        'materializedXml':len(rows),'missingXml':len(missing),'decodeErrors':len(decode_errors),
        'filesWithScript':sum(bool(r['scripts']) for r in rows),'encodingCounts':dict(Counter(r['encoding'] for r in rows)),
        'encodingDeclarationMismatches':[r['path'] for r in rows if r['encodingEvidence'].startswith('xml-byte-order-mismatch')],
        'scriptBlocks':sum(len(r['scripts']) for r in rows),'scriptLines':sum(sum(len(x['text'].splitlines()) for x in r['scripts']) for r in rows),
        'relevantUniqueScriptBlocks':len(groups),'relevantScriptInstances':sum(len(g['locations']) for g in groups.values()),
        'featureFiles':{key:len(value) for key,value in feature_files.items()},
        'featureUniqueBlocks':dict(Counter(f for g in groups.values() for f in g['features'])),
        'limits':['All materialized XML under flashswf and the main XFL project are inspected; missing and decode failures are explicit.',
                  'Direct references do not resolve dynamic attachMovie, imports or actual frame reachability.',
                  'Feature tags are lexical candidates including comments, not assertions of executable calls.',
                  'Compiled SWF parity and actual timeline frame events need a native run.']}
    (out/'xfl-scripts.json').write_text(json.dumps({'summary':summary,'files':rows},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (out/'xfl-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (out/'xfl-script-groups.json').write_text(json.dumps({'summary':summary,'groups':sorted(groups.values(),key=lambda g:(-len(g['locations']),g['sha256']))},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (out/'xfl-coverage.json').write_text(json.dumps({'missing':missing,'decodeErrors':decode_errors},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
