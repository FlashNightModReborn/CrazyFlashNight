"""Reproject the registered R4 art through the authored fracture masks.

Optional design-time regeneration only. Publish from the standalone editable
SVGs in R4/fragments. Never write through an existing approved drawing.
"""
from pathlib import Path
from lxml import etree as E
import argparse, json, math, re, subprocess, sys

IDS = (601,602,603,880,882,883,884,885,886)
ORDER = (590,589,584,583,585,586,588,582,587,594)
SVG = '{http://www.w3.org/2000/svg}'


def num(v):
    return f'{v:.6f}'.rstrip('0').rstrip('.') if abs(v) > 1e-7 else '0'


def points(raw):
    coords=base.nums(raw)
    return list(zip(coords[::2],coords[1::2]))


def extent(raw):
    xy=points(raw)
    return min(x for x,y in xy),min(y for x,y in xy),max(x for x,y in xy),max(y for x,y in xy)


def touches(a,b,pad=2):
    return a[0]-pad<=b[2] and a[1]-pad<=b[3] and b[0]-pad<=a[2] and b[1]-pad<=a[3]


def transform_path(d,m):
    if re.search('[a-zA-KN-PR-Y]',d):
        raise ValueError('Require absolute M/L/Q/Z path')
    return re.sub(r'('+base.NUM+r')[, ]+('+base.NUM+r')',
        lambda hit:' '.join(map(num,base.point(tuple(map(float,hit.groups())),m))),d)


def compact(raw):
    # WPF flattening is much finer than the Flash grid. Snap once to twips,
    # then remove duplicate/collinear points without changing any vertex.
    if not raw:return ''
    paths=base.parse_path(re.sub(r'^F[01]\s*','',raw))
    out=[]
    for start,segs,_ in paths:
        assert all(s[0]=='L' for s in segs)
        poly=[]
        for pt in [start]+[s[-1] for s in segs]:
            xy=tuple(round(v*20) for v in pt)
            if poly and xy==poly[-1]:continue
            while len(poly)>=2:
                a,b=poly[-2:]
                if (xy[0]-b[0])*(b[1]-a[1])!=(xy[1]-b[1])*(b[0]-a[0]):break
                poly.pop()
            poly.append(xy)
        if len(poly)>1 and poly[0]==poly[-1]:poly.pop()
        if len(poly)<3:continue
        area=sum(p[0]*q[1]-p[1]*q[0] for p,q in zip(poly,poly[1:]+poly[:1]))
        if abs(area)<2:continue
        out.append('M'+'L'.join(num(x/20)+' '+num(y/20) for x,y in poly)+'Z')
    return ' '.join(out)


def run(root,out):
    global base
    here=root/'tools/cf6-guard-assets'
    sys.path.insert(0,str(here))
    import vector
    base=vector.base
    library=root/'flashswf/arts/new/Codex素材源稿'
    old=library/'CF6光头保安-R2'
    torn=library/'CF6光头保安-变身-R2'
    art=library/'CF6光头保安-R4'
    old_file=lambda cid:(old/'death-parts' if cid<800 else torn/'transition-parts')/f'{cid}.svg'
    # Old registration and fracture paths only. Read all paint from R4.
    guide=E.parse(str(old_file(601)))
    body={}
    for cid in ORDER:
        r2=E.parse(str(old/'parts'/f'{cid}.svg'))
        r4=E.parse(str(art/'parts'/f'{cid}.svg'))
        assert r2.getroot().get('viewBox')==r4.getroot().get('viewBox')
        tr=base.transform(r2.find('.//{*}g[@transform]').get('transform'))
        assert tr[:4]==(1,0,0,1)
        translation=(1,0,0,1,-tr[4],-tr[5])
        alpha=guide.find('.//{*}clipPath[@id="a601_alpha'+str(cid)+'"]/{*}path').get('d')
        assert all(base.tag(child) in ('path','title','defs') for child in r4.getroot())
        body[cid]=r4,translation,alpha
    docs={};jobs=[];clips=[];paints=[];gradients={}
    for cid in IDS:
        src=E.parse(str(old_file(cid))).getroot()
        target=E.Element(SVG+'svg',dict(src.attrib),nsmap={None:SVG[1:-1]})
        E.SubElement(target,SVG+'title').text='安保干员 · R4 · '+('死亡碎片 ' if cid<800 else '变身碎片 ')+str(cid)
        docs[cid]=target
        # 880 also has a skin-coloured underside. It follows the new cheek tone.
        for path in src.findall('{*}path'):
            assert cid==880
            E.SubElement(target,SVG+'path',fill='#bf8358',d=path.get('d'))
        for group in src.findall('{*}g'):
            key=group.get('clip-path')[5:-1]
            d=src.find('{*}clipPath[@id="'+key+'"]/{*}path').get('d')
            crop=len(clips);clips.append([d])
            clip_box=extent(d)
            use=group.find('{*}use')
            assert len(group)==1 and use is not None
            m=base.transform(use.get('transform'))
            scale=math.sqrt(abs(m[0]*m[3]-m[1]*m[2]))
            for role,(r4,offset,alpha) in body.items():
                # Keep adjacent atlas cells out of a fragment. This alpha
                # boundary is silhouette only and never supplies old paint.
                edge=transform_path(alpha,m)
                if not touches(clip_box,extent(edge),0.1):continue
                boundary=len(clips);clips.append([edge])
                place=base.mul(m,offset)
                for path in r4.findall('{*}path'):
                    assert set(path.attrib)<=set('d fill stroke stroke-width stroke-linecap stroke-linejoin'.split())
                    shape=transform_path(path.get('d'),place)
                    if not touches(clip_box,extent(shape)):continue
                    fill=path.get('fill','none');stroke=path.get('stroke','none')
                    if fill=='url(#skin)':
                        # Express the live skull gradient in the parent fragment's system.
                        grad=r4.find('.//{*}linearGradient[@id="skin"]')
                        x0,y0,x1,y1=extent(path.get('d'))
                        def coord(axis,start,end):
                            return start+(end-start)*float(grad.get(axis).rstrip('%'))/100
                        v=[base.point((coord('x'+i,x0,x1),coord('y'+i,y0,y1)),place) for i in ('1','2')]
                        gid=f'skin{cid}_{crop}'
                        gradients[gid]=(v,grad)
                        fill='url(#'+gid+')'
                    jobs.append({'path':shape,'clips':[crop,boundary],'fill':fill!='none',
                                 'weight':0 if stroke=='none' else float(path.get('stroke-width',1))*scale,
                                 'caps':path.get('stroke-linecap','none'),'joints':path.get('stroke-linejoin','miter')})
                    paints.append((cid,role,fill,stroke))
    out.mkdir(parents=True,exist_ok=True)
    scratch=out/'intersections'
    scratch.mkdir(exist_ok=True)
    request=scratch/'request.json'; answer=scratch/'result.json'
    request.write_text(json.dumps(dict(tolerance=0.0125,clips=clips,jobs=jobs),separators=(',',':')),encoding='utf8')
    subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
        '-File',str(here/'clip-vectors.ps1'),'-InputPath',str(request),'-OutputPath',str(answer)],check=True)
    rows=json.loads(answer.read_text('utf8'))
    assert len(rows)==len(paints)
    defs={};roles={cid:set()for cid in IDS}
    for (cid,role,fill,stroke),row in zip(paints,rows):
        for mode,color in [('fill',fill),('stroke',stroke)]:
            path=compact(row[mode])
            if not path:continue
            assert color!='none'
            target=docs[cid];roles[cid].add(role)
            if color.startswith('url'):
                gid=color[5:-1];(a,b),source=gradients[gid]
                if cid not in defs:
                    defs[cid]=E.Element(SVG+'defs');target.insert(1,defs[cid])
                grad=E.SubElement(defs[cid],SVG+'linearGradient',id=gid,gradientUnits='userSpaceOnUse',
                    x1=num(a[0]),y1=num(a[1]),x2=num(b[0]),y2=num(b[1]))
                for child in source:E.SubElement(grad,SVG+'stop',dict(child.attrib))
            E.SubElement(target,SVG+'path',fill=color,d=path)
    files={}
    for cid,doc in docs.items():
        assert roles[cid] and (cid not in (601,602,603,880) or roles[cid]=={590})
        E.indent(doc,space='  ')
        data=E.tostring(doc,encoding='utf8',pretty_print=True)
        name=out/'fragments'/f'{cid}.svg'
        if name.exists() and data!=name.read_bytes():raise ValueError('Use a fresh staging directory: '+str(name))
        files[name]=data
        print(cid,len(doc.findall('{*}path')),len(data),sorted(roles[cid]))
    (out/'fragments').mkdir(exist_ok=True)
    for path,data in files.items():path.write_bytes(data)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[2])
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    run(args.root.resolve(),args.out.resolve())
