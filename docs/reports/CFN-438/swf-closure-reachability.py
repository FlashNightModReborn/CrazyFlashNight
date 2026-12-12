#!/usr/bin/env python3
"""Recheck the declared production art RSL graph; never compile or modify assets."""
from pathlib import Path
import argparse,html,json,posixpath,re,subprocess,sys
ROOT=Path(__file__).resolve().parents[3]
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'tools/legacy-mouse-retirement'))
from asset_inventory import local_zip_members
BASE='45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1'

def collect():
    inv=json.loads((ROOT/'tools/legacy-mouse-retirement/inventories/projects.json').read_text())
    projects={x['project']:x for x in inv['projects']}
    outputs={}
    for p,x in projects.items():
        name=(x['publish_filenames']or{}).get('flashFileName','')
        if name and ':' not in name:
            output=posixpath.normpath(posixpath.join(posixpath.dirname(p),name.replace('\\','/')))
            outputs.setdefault(output,[]).append(p)
    tracked=set(subprocess.check_output(['git','-C',str(ROOT),'ls-tree','-r','--name-only','-z',BASE]).decode().strip('\0').split('\0'))
    edges=[];visited=set();queue=['CRAZYFLASHER7MercenaryEmpire'];missing={}
    while queue:
        p=queue.pop(0)
        if p in visited:continue
        visited.add(p);info=projects[p]
        if info['format']=='FLA':
            members,_=local_zip_members((ROOT/p).read_bytes())
            docs=((n,d) for n,d in sorted(members.items()) if n.endswith('.xml'))
        else:docs=((f.relative_to(ROOT/p).as_posix(),f.read_bytes()) for f in sorted((ROOT/p).rglob('*.xml')))
        for member,data in docs:
            if b'linkageImportForRS="true"' not in data:continue
            for tag in re.findall(br'<DOMSymbolItem\b[^>]*>',data):
                if b'linkageImportForRS="true"' not in tag:continue
                a={k.decode():html.unescape(v.decode()) for k,v in re.findall(br'([A-Za-z0-9_]+)="([^"]*)"',tag)}
                url=a.get('linkageURL','').replace('\\','/')
                if not url.startswith('flashswf/arts/'):continue
                row={'consumer_project':p,'consumer_member':member,'symbol':a.get('name'),'linkage':a.get('linkageIdentifier'),
                     'swf':url,'source_projects':sorted(outputs.get(url,[])),'compiled_swf_tracked':url in tracked}
                edges.append(row)
                queue.extend(s for s in row['source_projects'] if s not in visited)
                if not row['source_projects']:missing.setdefault(url,[]).append(row)
    edges.sort(key=lambda x:(x['consumer_project'],x['consumer_member'],x['swf']))
    return sorted(visited),edges,missing

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--check',action='store_true');args=ap.parse_args()
    path=HERE/'swf-closure-reachability.json';old=json.loads(path.read_text());visited,edges,missing=collect()
    if args.check:
        assert visited==old['reachable_authoring_projects'],'reachable project drift'
        assert edges==sorted(old['declared_art_rsl_edges'],key=lambda x:(x['consumer_project'],x['consumer_member'],x['swf'])),'RSL edge drift'
        assert missing==old['source_missing_art_swfs'],'source-less closure drift'
    else:
        old['reachable_authoring_projects']=visited;old['declared_art_rsl_edges']=edges;old['source_missing_art_swfs']=missing
        path.write_text(json.dumps(old,ensure_ascii=False,indent=2)+'\n')
    for item in old['excluded_legacy_projects']:
        assert item['project'] not in visited,'reviewed exclusion became reachable: '+item['project']
    for item in old.get('source_parse_exceptions',[]):
        assert item['project'] not in visited, 'malformed excluded author became reachable'
        assert item['current_unit']['valid_author'] in visited, 'replacement unit author is not reachable'
    print('PASS source RSL graph:',len(visited),'authors,',len(edges),'declared art imports,',len(missing),'missing-source SWFs; native NOT RUN')

if __name__=='__main__':main()
