#!/usr/bin/env python3
"""Narrow path/old-output regression; virtual SWF existence, no SWF written."""
from pathlib import Path
import hashlib, json, runpy, tempfile, time
import xml.etree.ElementTree as ET
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
SCRIPT=ROOT/'tools/issue541/sbc-collision-compare.py'
checks=0
negative=[]
started=time.monotonic()

def check(value,label):
    global checks
    assert value,label
    checks+=1

def snapshot(folder):
    return {str(p.relative_to(folder)):hashlib.sha256(p.read_bytes()).hexdigest()
            for p in folder.rglob('*') if p.is_file()}

def blocked(fn,label):
    try:fn()
    except AssertionError as exc:
        check('remove/archive previous native outputs' in str(exc),label+' must fail at the output guard')
        negative.append({'name':label,'status':'REJECTED','reason':str(exc)})
    else:raise AssertionError('old output was accepted: '+label)

module=runpy.run_path(str(SCRIPT))
materialize=module['materialize']
(ROOT/'tmp').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(prefix='sbc-output-path-',dir=ROOT/'tmp') as temporary:
    base=Path(temporary);owner=base/'owner';destination=base/'area40'/'native-xfl'
    (owner/'LIBRARY/Sam4').mkdir(parents=True)
    (owner/'PublishSettings.xml').write_text('<profile><flashFileName>old.swf</flashFileName>'
        '<PackagePaths>old;</PackagePaths></profile>',encoding='utf-8')
    (owner/'LIBRARY/Sam4/SBC.xml').write_text('<symbol/>',encoding='utf-8')
    xml=b'<symbol name="comparison"/>'
    target=base/'area40'/'CFN541-SBC-comparison.swf'
    first=materialize(owner,destination,'Sam4/SBC',xml)
    check(first['publishTarget']==str(target),'known fixture publishes beside XFL owner')
    profile=ET.parse(destination/'PublishSettings.xml').getroot()
    canonical=destination.parent/module['PATHS']['published_output'](
        destination.name,profile.findtext('flashFileName'))
    check(canonical==target,'profile and manifest identify the same output')
    before=snapshot(destination)
    second=materialize(owner,destination,'Sam4/SBC',xml)
    check(snapshot(destination)==before,'minimal source materialization is byte-idempotent')
    check(first==second,'materialization metadata is stable')

    actual_exists=Path.exists;probes=[]
    def virtual_exists(path):
        probes.append(path)
        return path==target or actual_exists(path)
    with patch.object(Path,'exists',virtual_exists):
        blocked(lambda:materialize(owner,destination,'Sam4/SBC',xml),'existing actual parent-directory output')
    check(target in probes,'the rejection queried the actual publish target')
    check(snapshot(destination)==before,'actual-output rejection leaves native sources unchanged')

    actual_rglob=Path.rglob
    def virtual_rglob(path,pattern):
        if path==destination and pattern=='*.swf':
            return iter([destination/'CFN541-SBC-comparison.swf'])
        return actual_rglob(path,pattern)
    with patch.object(Path,'rglob',virtual_rglob):
        blocked(lambda:materialize(owner,destination,'Sam4/SBC',xml),'legacy misplaced output inside XFL')
    check(snapshot(destination)==before,'legacy-output rejection leaves native sources unchanged')

    source=SCRIPT.read_text(encoding='utf-8')
    statement='not publish_target.exists() and '
    check(source.count(statement)==1,'guard-removal mutant changes one actual statement')
    mutant={'__name__':'output_guard_mutant','__file__':str(SCRIPT)}
    exec(compile(source.replace(statement,'',1),str(SCRIPT)+'#guard-removed','exec'),mutant)
    with patch.object(Path,'exists',virtual_exists):
        try:blocked(lambda:mutant['materialize'](owner,destination,'Sam4/SBC',xml),'removed actual-target guard')
        except AssertionError as exc:
            check(str(exc).startswith('old output was accepted:'),'guard-removal mutant is killed by the old-output oracle')
            negative.append({'name':'removed actual-target guard','status':'REJECTED','reason':str(exc)})
        else:raise AssertionError('guard-removal mutant did not reproduce the failure')
    check(not list(base.rglob('*.swf')),'no SWF was created for positive or negative probes')

print(json.dumps({'suite':'issue541-sbc-comparison-output-paths','status':'PASS',
    'assertions':checks,'negativeControls':negative,'swfWrites':0,'native':'NOT_RUN',
    'elapsedSeconds':round(time.monotonic()-started,3)},ensure_ascii=False,indent=2))
