"""Shared, read-only repository identities for the isolated CFN-503 research tools."""
from __future__ import annotations
import hashlib, json, re, subprocess
from pathlib import Path
BASELINE = 'f568eaab27699bedbab6d2900ec5be61c3264739'
TREE = '8ee6707c589da01860282f8843ce1f5a7ff46956'
PACKAGE = Path(__file__).resolve().parents[1]
PREFIX = 'docs/reports/CFN-503/'
def read_json(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def write_json(path, value):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)+'\n',encoding='utf8')
def sha256(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def git(repo,*args):
    return subprocess.check_output(['git','-C',str(repo),*args],text=True,encoding='utf8',timeout=120).strip()
def blob_hash(path):
    raw=Path(path).read_bytes()
    return hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
def fixture_digest():
    rows=[]
    for folder in ['tools','fixtures']:
        for p in sorted((PACKAGE/folder).rglob('*')):
            if p.is_file() and '__pycache__' not in p.parts and p.suffix not in ['.pyc','.swf']:
                rows.append([p.relative_to(PACKAGE).as_posix(),sha256(p)])
    return hashlib.sha256(json.dumps(rows,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def baseline_guard(repo):
    repo=Path(repo).resolve(); head=git(repo,'rev-parse','HEAD'); tree=git(repo,'rev-parse',BASELINE+'^{tree}')
    if tree!=TREE: raise ValueError('BASELINE_TREE_MISMATCH')
    diff=git(repo,'diff','--name-only',BASELINE,'--')
    bad=[p for p in diff.splitlines() if not p.startswith(PREFIX)]
    if bad: raise ValueError('PRODUCTION_BASELINE_DRIFT: '+', '.join(bad[:12]))
    # Diff includes both committed and local tracked bytes; untracked run outputs are isolated.
    return {'source_commit':head,'baseline_commit':BASELINE,'baseline_tree':TREE,
            'source_tree':git(repo,'rev-parse','HEAD^{tree}'),'fixture_digest':fixture_digest()}
def as2(value):
    if value is None:return 'null'
    if value is True:return 'true'
    if value is False:return 'false'
    if isinstance(value,(int,float)):return str(value)
    if isinstance(value,str):return json.dumps(value,ensure_ascii=False)
    if isinstance(value,list):return '['+','.join(as2(v) for v in value)+']'
    if isinstance(value,dict):
        for key in value:
            if not re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]*',key):raise ValueError('unsafe AS2 object key: '+key)
        return '{'+','.join(k+':'+as2(v) for k,v in value.items())+'}'
    raise TypeError(type(value))
def extract_assignment(source, marker):
    """Extract a complete named function, lexically ignoring strings/comments (not regex braces)."""
    starts=[m.start() for m in re.finditer(re.escape(marker),source)]
    if len(starts)!=1:raise ValueError('EXTRACTION_ANCHOR_COUNT '+marker+' '+str(len(starts)))
    start=starts[0]; first=source.find('{',start); depth=0; quote=None; comment=None; escape=False; i=first
    while i<len(source):
        ch=source[i]; nxt=source[i:i+2]
        if comment=='line':
            if ch=='\n':comment=None
        elif comment=='block':
            if nxt=='*/':comment=None;i+=1
        elif quote:
            if escape:escape=False
            elif ch=='\\':escape=True
            elif ch==quote:quote=None
        elif nxt=='//':comment='line';i+=1
        elif nxt=='/*':comment='block';i+=1
        elif ch in '\"\'':quote=ch
        elif ch=='{':depth+=1
        elif ch=='}':
            depth-=1
            if depth==0:return source[start:i+1]+';'
        i+=1
    raise ValueError('UNBALANCED_FUNCTION '+marker)
def write_as(path,text):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text.lstrip('\ufeff'),encoding='utf-8-sig')
def check_package():
    errors=[];as_count=0;xml_count=0
    import xml.etree.ElementTree as ET
    for p in PACKAGE.rglob('*'):
        if not p.is_file():continue
        if p.suffix=='.as':
            as_count+=1;raw=p.read_bytes()
            if not raw.startswith(b'\xef\xbb\xbf') or raw[3:6]==b'\xef\xbb\xbf':errors.append(str(p)+' BOM')
            text=raw.decode('utf-8-sig')
            for term in [r'\bpackage\s+[\w.]',r'\b(?:let|const)\s+\w',r'\b(?:int|uint)\s*[;=]',r'\bJSON\.(?:parse|stringify)\(']:
                if re.search(term,text):errors.append(str(p)+' forbidden AS3/JS: '+term)
        elif p.suffix=='.xml':
            xml_count+=1
            try:ET.parse(p)
            except ET.ParseError as e:errors.append(str(p)+': '+str(e))
        elif p.suffix=='.json':
            try:read_json(p)
            except (ValueError,UnicodeError) as e:errors.append(str(p)+': '+str(e))
    return {'scope':'offline source/encoding/XML only; NOT a CS6 compile','as_files':as_count,'xml_files':xml_count,'errors':errors}
