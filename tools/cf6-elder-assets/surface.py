"""Colour and material passes for both elder forms, before native clipping."""
import gzip
from pathlib import Path
from xml.etree import ElementTree as ET

SOURCE = Path(__file__).resolve().parents[2] / 'flashswf/arts/new/Codex素材源稿/CF6老头两形态-材质R8'
PLATES = {key: SOURCE / (key + '.svg') for key in ('human', 'robot')}

PLATES['redraw'] = SOURCE.parent/'CF6老头两形态-材质R9'/'redraw.svg'
# Shared paint in normalized local bounds. The original selectors and both
# silhouette clips remain authoritative, including robot openings and fringes.
PAINT = {
    954:'sleeve', 956:'cuff', 957:'holster', 958:'coat', 960:'leg', 961:'shoe', 962:'shin', 963:'bloody',
    977:'sleeve', 979:'holster', 981:'fracture', 982:'shoe', 983:'shin', 985:'cuff', 989:'phantom',
}


def repaint(part, form, cid, body):
    key = PAINT[cid]
    drawing = ET.parse(PLATES['redraw']).find(f'{{*}}g[@id="{key}"]')
    if drawing is None:
        raise ValueError('Missing R9 drawing ' + key)
    drawing.attrib.pop('transform', None)
    if form == 'robot':
        # Inverse atlas translation places a normalized sketch inside this
        # part's own viewport. Keep the source <use> matrix and both clips.
        x, y, w, h = map(float, part.svg.get('viewBox').split())
        use = part.svg.find('.//{*}use[@href="#vectorAtlas976"]')
        a, b, c, d, tx, ty = map(float, use.get('transform').removeprefix('matrix(').removesuffix(')').split(','))
        if (a, b, c, d) != (1., 0., 0., 1.):
            raise ValueError('Unexpected R7 atlas transform')
        drawing.set('transform', f'translate({x-tx} {y-ty}) scale({w/100} {h/100})')
    body[:] = [drawing]

# Previous material passes are retained for the remaining R8 drawings.
RAMPS = {
    'clothRoll': '405168 2B384E 202637',
    'r7cloth': '35445A 222D41 131A26',
    'skin': 'E8BC8B C19973 906248 5E4133 34282A',
    'brow': 'FFE2AE E7BA8B BA865F 573B36',
    'cheek': 'FAD098 D69E73 A77653 704336 36272B',
    'lowerLip': 'D29B76 BE895F 92583E 744638',
    'lipHollow': '392B2A 5E4035 976144',
    'chin': 'D5A578 B68056 744736 3C2B2B',
    'nose': '49312B 8B593E E9BE8E DAA278 805039 412A2B',
    'browShadow': '895139 65402F 34272C',
    'templeShadow': '261E25 402A2B 644437',
    'cheekHollowSoft': '352529 4C2F29 754836 B67E5B',
    'r7socketShadow': '181620 2C2021 613D30 8F624B',
    'r7nasalReturn': '291B21 51332F 986444',
    'r7lidTurn': 'D69468 995C41 583932',
    'r5skin': 'EFC898 D4A578 996845 5D3F33',
    'r5cheek': 'E4F5FA B5CFDF 7491A7 283750 101C2D',
    'r5browMetal': 'C4D4DD 7E96A9 374F65 1C2938',
    'r5orbital': '251C24 50342D 915F41 B77C55 D5A16D',
    'redEye': 'FF8046 F6201E 790613',
    'r4glove': '4F5F71 28384C 1B2332 111621',
    'r4finger': '475775 2E3949 181C2A',
    'r4buckle': 'DFEBEE 94A7B2 475467 182337',
    'r4toe': '8EA3B7 405266 263442 151C2A 0F141D',
    'r4ankle': 'D5E6E9 9DB1C5 4F6179 293549 161E2B 0C141D',
    'bootToeR4': '8EA3B7 405266 263442 151C2A 0F141D',
    'bootAnkleR4': 'D5E6E9 9DB1C5 4F6179 293549 161E2B 0C141D',
    'metal': '192231 475F78 A0BDCC E7F7F7 93ADBF 3F5368 182436 516A83',
    'horizontal': '182331 566D85 B5CDDA E6F3F4 89A7BA 293B50 131C29 51697E',
    'darkmetal': '0E1724 314459 7998AD C4DCEB 485F78 182438 37495F',
    'armour': '0C141F 18263B 445F79 A2C0D2 485E76 132033 344659',
    'kneecap': 'D6EFF7 A0B8C6 556E86 17273E 3D5672',
    'dome': 'EFFBFC A3C0CD 678299 22334A 60778C',
    'shoulder': 'E6F4FC ACC7D6 7894A9 172335 374E63 7293A6',
    'r7barrel': '121A26 34475C A5C0D0 E6F5F8 6C8296 263A4D 0D1925',
    'r7collar': '172435 7894AE D9F1F7 ABC6D2 58697A 202D46',
    'r7rod': '111A25 304257 B5CCD2 687D94 121D2A',
    'wrapMetal': '101B2B 202F48 384A61 6D8496 8BA8B8 4C647E 233345 121D2C',
    'ankleWrap': 'CAE4ED A5BECC 445F77 36465D 192234',
    'leftTurn': '11141F 202B3B 3A4A5D 3D4C66 202C3D 141928',
    'rightTurn': '243145 526F84 60788D 32465F 101B2A',
}
SOLIDS = dict(pair.split(':') for pair in (
    '131413:11131B 141717:11131B 1E1F1E:151C2B 292A29:222C3D 353635:354359 393A39:40536C '
    '242524:1D2535 242622:1E273A 202220:161C2B 191B19:121B27 1B1D1B:131924 191C19:101625 '
    '1A1C1A:101624 2C2E2F:232E40 3E4142:384960 25282A:171E2A 36393B:354861 363A3B:3B4B64 '
    '343B39:1F2937 4E5654:374D5F 69726F:5A6F80 3C4543:2B3949 202927:121E2D 67726E:547385 '
    '6E7D70:798D9D B8C3AD:BCD4E4 8B9C86:74899E 172722:112137 69795F:6B7E91 7C8784:8298AE '
    'C62213:D22632 E43521:FF5440 A82B23:B71F2C AF2E22:D0262A A92C1C:B71C26 C32F20:D82326 '
    'C53221:D92429 C9AE56:F4BB58 81743C:975D2D E2D28A:FFF2B3 E1CC83:FEDA72 BFA461:F7BF5A '
    'BEA45E:F0B356 E3CB82:FFF1B3 E0C67E:FFE59E 9B9A78:B58366 686E51:734D39 A19B80:C3936F '
    'C0B99C:DAAD82 6B6958:795042 565434:75503C 12150F:150E14 2E3422:442D2A C8BD96:EAC098 '
    '9B9470:AC7758 898361:905C43 625E40:734934 595647:634739 62634F:845840 B9B292:C7926E '
    'CBC9AA:C9DCE2 ADAE91:8EA5B7 09130E:0B101D 17271E:0E1C2D 233C30:1A2D40 728573:6692A2 '
    'C1BFA0:E5AF7F 11190F:21171D C6C1A1:EDBC8C 8F9070:AB7152 C3BFA0:CD986D D0CBAE:E7B98A '
    '68614B:754B36 101B13:101827 777D82:93ACBC 4E5956:465A70'
).split())


def steel(color):
    """Cool only the existing neutral bronze-free metal ramps."""
    if len(color) != 7 or color[0] != '#':
        return color
    rgb = [int(color[i:i+2], 16) for i in (1, 3, 5)]
    if max(rgb) - min(rgb) > 12:
        return color
    v = sum(rgb) // 3
    return ramp(v, ((0, (11, 17, 25)), (91, (71, 91, 115)),
                    (182, (180, 207, 222)), (255, (244, 254, 255))))


def ramp(value, stops):
    for (left, a), (right, b) in zip(stops, stops[1:]):
        if value <= right:
            return '#' + ''.join(f'{lo + (value-left)*(hi-lo)//(right-left):02X}' for lo, hi in zip(a, b))
    raise ValueError('Out-of-range material channel')


def apply(part, form, cid):
    if cid == 965:  # existing gold equipment keeps its source colours
        return
    for key, gradient in part.writer.grads.items():
        # R7 mechanical faces use r5skin and r5cheek. The older names
        # in the same atlas have different stop counts and are unused.
        if form == 'robot' and key in ('skin', 'cheek'):
            continue
        if key in RAMPS:
            for stop, tint in zip(gradient, RAMPS[key].split(), strict=True):
                stop.set('stop-color', '#' + tint)
        elif not key.startswith(('hair', 'r5hair', 'r5whisker', 'firstFade')):
            for stop in gradient:
                stop.set('stop-color', steel(stop.get('stop-color', '')))
    if form == 'human':
        # Source fragments have a normalized 100x100 artist group, below
        # two masks. Details must stay inside both original silhouettes.
        body = part.svg.find('.//{*}g[@clip-path="url(#alphaClip)"]/{*}g[@transform]')
    else:
        body = part.by_id['vectorAtlas976']
        if body.get('clip-path') != 'url(#atlasAlpha)':
            raise ValueError('Missing 976 atlas clip')
    if body is None:
        raise ValueError('Missing original uniform space')
    if cid in PAINT:
        repaint(part, form, cid, body)
        return
    if cid == 978:
        # Match the remaining neck and the intact side of the uniform.
        remap = {'#9B9A78': '#AC7D68', '#686E51': '#64473F', '#333433': '#283648'}
        for item in body:
            value = item.get('fill', '').upper()
            if value in remap:
                item.set('fill', remap[value])
    for element in body.iter():
        for name in ('fill', 'stroke'):
            val = element.get(name, '').upper().removeprefix('#')
            if val in SOLIDS:
                element.set(name, '#' + SOLIDS[val])
    layer = ET.parse(PLATES[form]).find(f'{{*}}g[@id="part{cid}"]')
    if layer is not None:
        layer.attrib.pop('transform', None)
        if cid == 978:
            for item in layer:
                if item.get('fill') == '#E9B581':
                    item.set('fill', '#D5A68A')
        body.append(layer)


def turn_tint(cid, color):
    """Match indexed side views without regenerating their silhouettes."""
    r, g, b = bytes.fromhex(color.removeprefix('#'))
    value = (3*r + 6*g + b) // 10
    if r > 60 and r > 1.5*g and g < 92:  # red eye or uniform piping
        return ramp(r, ((0, (25, 10, 21)), (140, (182, 20, 34)),
                        (185, (234, 48, 46)), (255, (255, 161, 88))))
    if cid in (982, 983):
        # The shin plates retain one pale steel edge across the indexed turns.
        return ramp(value, ((0, (11,17,27)), (56, (48,63,81)), (128, (96,113,129)),
                            (208, (180,180,175)), (255, (223,220,204))))
    if cid == 989 and value > 154 and max(r,g,b)-min(r,g,b) <= 10:
        return color  # silver hair
    if cid in (978, 989) and r >= g-5 and g-b > 9:  # skin
        return ramp(value, ((0, (24, 17, 20)), (90, (115, 77, 69)),
                            (175, (204, 156, 131)), (255, (244, 213, 186))))
    if value <= 84 and cid in (978, 979, 980, 981):
        return ramp(value, ((0, (8, 12, 19)), (47, (35, 46, 65)), (84, (66, 86, 106))))
    return steel('#' + f'{value:02X}'*3)


def update_turn_colors(symbol, plate_path):
    # Tint completed drawing objects, after the original grouping pass.
    # Equal colours must not merge adjacent shapes or change stroke order.
    plate = ET.fromstring(gzip.decompress(plate_path.read_bytes()))
    frames = symbol.findall('.//{*}DOMFrame')
    if len(frames) != 174:
        raise ValueError('Review the authored heavy-beam turn plate count')
    for source, frame in zip(plate, frames, strict=True):
        cid = int(source.get('id').split('_')[0][1:])
        for fill in frame.findall('.//{*}SolidColor'):
            fill.set('color', intermediate(cid, turn_tint(cid, fill.get('color'))))


def brushed(cid, color):
    """Subdue broad metal highlights while leaving gold gear and silver hair intact."""
    if cid==965:
        return color
    r,g,b=bytes.fromhex(color[1:])
    if r>=g+36 and g>=b+9:
        if cid in (963,989):
            return color
        if r>180 and g<115:
            return f'#{int(r*.91):02X}{int(g*.85):02X}{int(b*.82):02X}'
        return color
    if cid in (963,989) and max(r,g,b)-min(r,g,b)<6 and g>55:
        return color
    if b>=r-4 and g>=r-5 or max(r,g,b)-min(r,g,b)<13:
        v=(r+2*g+b)//4
        x=(r,g,b)
        if v<32:return '#' + ''.join(f'{n//3:02X}' for n in x)
        target=(((v-32)*6)//5+13) if v<58 else (44+((v-58)*78)//100)
        if v>210:target-=8
        return '#' + ''.join(f'{min(255,max(0,target+int((n-v)*.64))):02X}' for n in x)
    return color

def intermediate(cid, color):
    current = bytes.fromhex(color[1:])
    reduced = bytes.fromhex(brushed(cid, color)[1:])
    # Retain the uniform's readable silhouette against dark backgrounds.
    level = (current[0]+2*current[1]+current[2])//4
    weight = 68 if level>=90 else 46
    return '#' + ''.join(f'{(a*(100-weight)+b*weight+50)//100:02X}' for a,b in zip(current, reduced))

def grade(tree, cid):
    if cid in PAINT:
        return
    for p in tree.iter():
        if p.tag.rpartition('}')[-1] in ('SolidColor','GradientEntry') and p.get('color'):
            p.set('color',intermediate(cid,p.get('color')))
