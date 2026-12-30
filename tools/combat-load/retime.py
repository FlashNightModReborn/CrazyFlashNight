"""Build only in the temporary native test project. Do not touch things0 or consume authored timing metadata."""
from pathlib import Path
import re, hashlib
from xml.etree import ElementTree as ET
from xml.sax.saxutils import quoteattr

root=Path(__file__).resolve().parents[2]
lib=root/'flashswf/arts/new/things0_unarmed_gun/LIBRARY'
host=root/'scripts/tmp-skill-container-native-host'
original='容器/空手攻击容器/平A/空手攻击容器-1连招'
copy=original.replace('-1连招','-试编1连招')
def retime(match):
    tag=match.group()
    idx=int(re.search(r'\bindex="(\d+)"',tag)[1])
    if idx:return tag.replace(f'index="{idx}"',f'index="{idx+2}"')
    if ' duration="' in tag:return re.sub(r'duration="(\d+)"',lambda m:f'duration="{int(m[1])+2}"',tag)
    return tag.replace('index="0"','index="0" duration="3"')
seen=set()
include=[]
def project(name):
    if name in seen:return
    seen.add(name)
    if '..' in name.split('/') or ':' in name or name.startswith(('/','\\')):raise ValueError(name)
    src=lib/(name+'.xml')
    text=src.read_text(encoding='utf-8-sig')
    symbol=ET.fromstring(text)
    for obj in symbol.iter():
        dep=obj.get('libraryItemName')
        if dep:project(dep)
    if name==original:
        text=re.sub(r'<DOMFrame\b[^>]*>',retime,text)
        text=text.replace('空手攻击容器-1连招','空手攻击容器-试编1连招').replace('name="1连招"','name="试编1连招"')
        name=copy
        if re.findall(r'<script>(.*?)</script>',text,re.S)!=re.findall(r'<script>(.*?)</script>',src.read_text(encoding='utf-8-sig'),re.S):
            raise ValueError('Artist fixture must preserve every script')
        print('Edited timeline only in scratch',hashlib.sha256(text.encode()).hexdigest())
    out=host/'LIBRARY'/(name+'.xml')
    if not out.resolve().is_relative_to((host/'LIBRARY').resolve()):raise ValueError(name)
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_bytes(text.encode())
    include.append('<Include href='+quoteattr(name+'.xml')+' itemID='+quoteattr(symbol.get('itemID'))+'/>')
doc=host/'DOMDocument.xml'
source=doc.read_text(encoding='utf-8-sig')
if host.is_symlink() or host.resolve().parent!=(root/'scripts').resolve() or copy in source or 'name="__cadenceRsl"' not in source:
    raise ValueError('Use only the fresh isolated native test host')
project(original)
doc.write_bytes(source.replace('</symbols>','\n'.join(include)+'</symbols>').encode())
print('Native artist fixture, body and dependencies:',len(include))
