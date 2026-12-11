#!/usr/bin/env python3
"""Build/check the tiny native Button oracle. Does not compile or execute SWF."""
from pathlib import Path
import argparse
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
NS = 'http://ns.adobe.com/xfl/2008/'

def shape(x1, y1, x2, y2, color, alpha):
    return (f'<DOMShape><fills><FillStyle index="1"><SolidColor color="{color}" alpha="{alpha}"/>'
            f'</FillStyle></fills><edges><Edge fillStyle1="1" edges="!{x1} {y1}|{x2} {y1}'
            f'|{x2} {y2}|{x1} {y2}|{x1} {y1}"/></edges></DOMShape>')

def symbol(name, frames, kind=''):
    item_id = {'Cover':'43800001-00000001','Area':'43800001-00000002','Drop':'43800001-00000003'}[name]
    return (f'<DOMSymbolItem xmlns="{NS}" name="{name}" itemID="{item_id}"{kind}>'
            f'<timeline><DOMTimeline name="{name}"><layers><DOMLayer name="Geometry">'
            f'<frames>{frames}</frames></DOMLayer></layers></DOMTimeline></timeline></DOMSymbolItem>\n')

def frame(index, elements, script=''):
    actions = f'<Actionscript><script><![CDATA[{script}]]></script></Actionscript>' if script else ''
    return f'<DOMFrame index="{index}" keyMode="9728">{actions}<elements>{elements}</elements></DOMFrame>'

def instance(symbol_name, name, x=0, y=0, button_script=''):
    kind = ' symbolType="button"' if button_script else ''
    actions = (f'<Actionscript><script><![CDATA[{button_script}]]></script></Actionscript>'
               if button_script else '')
    return (f'<DOMSymbolInstance libraryItemName="{symbol_name}" name="{name}"{kind}>'
            f'<matrix><Matrix tx="{x}" ty="{y}"/></matrix>'
            f'<transformationPoint><Point/></transformationPoint>{actions}</DOMSymbolInstance>')

def generated():
    out = {}
    cover = shape(-600, -3000, 600, 120, '#FF0000', '0')
    out['LIBRARY/Cover.xml'] = symbol('Cover', ''.join(frame(i, cover) for i in range(4)), ' symbolType="button"')
    out['LIBRARY/Area.xml'] = symbol('Area', frame(0, shape(-300, -240, 300, 240, '#FFCF50', '1')))
    out['LIBRARY/Drop.xml'] = symbol('Drop', frame(0, instance('Area', 'area')))
    covers = instance('Cover', 'legacyCover', 380, 280, 'on(press) { _root.coverHit(1, false); }')
    covers += instance('Cover', 'validCover', 860, 280, 'on(press) { _root.coverHit(3, true); }')
    drops = ''.join(instance('Drop', 'drop'+str(i), x, 280) for i, x in enumerate((140,380,620,860)))
    layers = ('<DOMLayer name="Actions"><frames>'+frame(0, '', '#include "Probe.as"')+'</frames></DOMLayer>'
              '<DOMLayer name="Native covers"><frames>'+frame(0, covers)+'</frames></DOMLayer>'
              '<DOMLayer name="Drops"><frames>'+frame(0, drops)+'</frames></DOMLayer>')
    includes = ''.join(f'<Include href="{name}.xml"/>' for name in ('Cover','Area','Drop'))
    out['DOMDocument.xml'] = (f'<DOMDocument xmlns="{NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        'width="1024" height="576" frameRate="30" backgroundColor="#182027" currentTimeline="1" xflVersion="2.2" '
        'creatorInfo="Adobe Flash Professional CS6" platform="Windows" '
        'versionInfo="Saved by Adobe Flash Windows 12.0 build 481" majorVersion="12" buildNumber="481" '
        'nextSceneIdentifier="2"><symbols>'+includes+'</symbols><timelines><DOMTimeline name="Native button oracle">'
        '<layers>'+layers+'</layers></DOMTimeline></timelines></DOMDocument>\n')
    out['NativeButtonOracle.xfl'] = 'PROXY-CS5'
    out['PublishSettings.xml'] = '''<flash_profiles><flash_profile version="1.0" name="Default" current="true">
<PublishFormatProperties enabled="true"><defaultNames>0</defaultNames><flash>1</flash><html>0</html>
<projectorWin>0</projectorWin><projectorMac>0</projectorMac><flashDefaultName>0</flashDefaultName>
<flashFileName>NativeButtonOracle.swf</flashFileName></PublishFormatProperties>
<PublishFlashProperties enabled="true"><OmitTraceActions>0</OmitTraceActions><Version>15</Version>
<ActionScriptVersion>2</ActionScriptVersion><PackagePaths>.</PackagePaths><PackageExportFrame>1</PackageExportFrame>
<CompressMovie>1</CompressMovie><CompressionType>0</CompressionType><InvisibleLayer>1</InvisibleLayer>
<DebuggingPermitted>0</DebuggingPermitted><UseNetwork>0</UseNetwork><ScriptStuckDelay>15</ScriptStuckDelay>
</PublishFlashProperties></flash_profile></flash_profiles>
'''
    return out

def validate(out):
    q = lambda n: '{'+NS+'}'+n
    doc = ET.fromstring(out['DOMDocument.xml'])
    cover = ET.fromstring(out['LIBRARY/Cover.xml'])
    assert cover.get('symbolType') == 'button'
    assert [f.get('index') for f in cover.iter(q('DOMFrame'))] == ['0','1','2','3']
    assert all(c.get('alpha') == '0' for c in cover.iter(q('SolidColor')))
    layers = list(doc.find('.//'+q('layers')))
    assert layers[1].get('name') == 'Native covers' and layers[2].get('name') == 'Drops'
    covers = list(layers[1].iter(q('DOMSymbolInstance')))
    assert [x.get('name') for x in covers] == ['legacyCover','validCover']
    assert all(x.get('symbolType') == 'button' for x in covers)
    assert len(list(layers[2].iter(q('DOMSymbolInstance')))) == 4
    for name, text in out.items():
        if name.endswith('.xml'):
            ET.fromstring(text)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--check', action='store_true')
    args = p.parse_args()
    out = generated()
    validate(out)
    for relative, text in out.items():
        dest = ROOT/'movie'/relative
        data = text.encode('utf-8')
        if args.check:
            if not dest.exists() or dest.read_bytes() != data:
                raise SystemExit('STALE native fixture: '+str(dest))
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
    source = ROOT/'movie'/'Probe.as'
    assert source.exists(), 'missing Probe.as behavior source'
    if source.exists():
        assert source.read_bytes().startswith(b'\xef\xbb\xbf'), 'Probe.as requires BOM'
        # Catch an easy generator/transcription failure without claiming AS2 compilation.
        quoted, escaped = False, False
        for ch in source.read_text(encoding='utf-8-sig'):
            assert not (quoted and ch == '\n'), 'raw newline in AS2 string'
            if ch == '"' and not escaped:
                quoted = not quoted
            escaped = ch == '\\' and not escaped
        assert not quoted, 'unterminated AS2 string'
    print('PASS native fixture structural oracle: 2 native Buttons / 4 states / 4 drops; CS6/FP20 NOT RUN')

if __name__ == '__main__':
    main()
