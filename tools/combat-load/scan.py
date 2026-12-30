"""Read only the published XFL symbol list. No timing table is consumed by the game."""
from pathlib import Path
from xml.etree import ElementTree as ET
import json,re,argparse
root=Path(__file__).resolve().parents[2]
def inventory():
    registry=json.loads((root/'tools/things0/modules.json').read_text(encoding='utf-8'))['modules']
    seen=set()
    for owner in ('unarmed','weapon'):
        for info in from_library(root/registry[owner]['path']/'LIBRARY'):
            if info['link'] in seen: raise ValueError('重复普攻导出 '+info['link'])
            seen.add(info['link'])
            yield info

def from_library(lib):
    for inc in ET.parse(lib.parent/'DOMDocument.xml').iterfind('.//{*}Include'):
        file=inc.get('href','')
        if not re.fullmatch(r'容器/(空手|兵器)攻击容器/平A/\1攻击容器-.*1连招\.xml',file): continue
        path=lib/file
        symbol=ET.parse(path).getroot()
        if symbol.get('linkageExportForAS')!='true': continue
        link=symbol.get('linkageIdentifier')
        if link!=path.stem:raise ValueError(f'名称和链接不一致 {path} {link}')
        info={'link':link,'file':path.relative_to(root).as_posix(),'labels':[],'events':[]}
        for layer in symbol.iterfind('.//{*}DOMLayer'):
            for frame in layer.iterfind('./{*}frames/{*}DOMFrame'):
                idx=int(frame.get('index'))
                if '连招' in frame.get('name',''):info['labels'].append([frame.get('name'),idx+1])
                for script in frame.iterfind('.//{*}script'):
                    s=re.sub(r'/\*[\s\S]*?\*/|//[^\n]*','',script.text or '')
                    flags=[]
                    if re.search(r'onClipEvent\s*\(\s*enterFrame',s):
                        if '变招判定' in s:flags.append('续招')
                        if re.search(r'攻击(?:时.*?移动|移动)\(',s):flags.append('逐帧移动')
                        if '__splitRemain' in s:flags.append('联弹等待')
                    if re.search(r'\b(?:gotoAndPlay|gotoAndStop)\s*\(',s):flags.append('跳转')
                    if re.search(r'\bstop\s*\(|\.onEnterFrame\s*=',s):flags.append('自主控帧')
                    if re.search(r'function\s+(?:攻击时移动|变招判定)\s*\(',s):flags.append('局部覆盖')
                    if flags:info['events'].append({'layer':layer.get('name'),'frame':idx+1,'duration':int(frame.get('duration',1)),'reason':flags})
        yield info
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    rows=sorted(inventory(),key=lambda row:row['link'])
    if not rows: raise ValueError('没有找到普攻的已导出元件')
    print('元件',len(rows),'连招标签',sum(len(row['labels']) for row in rows))
    for key in ['续招','逐帧移动','联弹等待','跳转','自主控帧','局部覆盖']:
        print(key,sum(any(key in e['reason'] for e in row['events']) for row in rows))
    body=json.dumps(rows,ensure_ascii=False,indent=2)
    if args.output:args.output.write_text(body,encoding='utf8')
    else:print(body)
