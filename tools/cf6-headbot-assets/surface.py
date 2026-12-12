"""Apply R4 over the intact 927 atlas, before limb and debris cropping."""
import copy
from pathlib import Path
from xml.etree import ElementTree as ET

SOURCE = Path(__file__).resolve().parents[2] / 'flashswf/arts/new/Codex素材源稿/CF6大头机器人-R4/927-surface.svg'
# Keep the artist's gradient axes, offsets and opacity. Brass shifts into
# umber at the terminator. Cold steel and dark recesses separate the eye line.
STOPS = {
    'dome': 'ddca9b ceb57f af905b 8a6a42 5d4530 292324',
    'domeEdge': 'd2c398 c2a56c 927140',
    'domeSpec': 'dccca2 d8c393 b79b67',
    'shell': '252023 725435 a08050 c3aa70 967445 6e4f33 a48149 523c2f 252020',
    'goldbar': '3f2c20 a0814e d9c694 bc985e 7e5831 292020 70502f 9e7a42 31231e',
    'tube': '2d2121 ae8e5b dbc894 bc9c67 8e6838 332728 825c30 261f1f',
    'goldEdge': '463123 ae8c53 dfc890 b28c52 4e3a28 9e7943 322725',
    'goldFace': 'cdb481 b0945c a27b46 66482f b0864b 563928',
    'goldDark': '261f20 795634 a07a41 2e211b',
    'steel': '262c30 87949a b0bbbc 57636f 11161e 4d5a65',
    'nose': '13171f 3e4852 a7b5bf c9d3d4 8e9da2 24282f',
    'brow': '5d676f c0cbcc 8e9ba0 394354 161a20 0f1218',
    'hose': '111421 272a2c 494e52 6f797c 31353b 0d0f15',
    'foreheadSteel': '242a36 6a7781 b7c4c7 808b92 3b495b 151d26',
    'steelRim': '252c33 7d8a90 b1bcc3 8d9b9a 455260 1e222b',
    'steelBevel': 'a2b0b2 748188 3e4952 141921 49545a',
    'lipSteel': '373e45 7a8d93 a2b1b3 607479 3c454f 222838 10141b',
    'eyeRed': 'b3131b fe3627 f81113 970014',
    'ventBladeL': '101319 26282d 626b72 3a484f 191e25',
    'ventBladeR': '0c0c0f 282c30 5e666c 11151e',
}
SOLIDS = {'#191d19': '#070709', '#1b231f': '#0D1019', '#111a17': '#131626',
          '#1b211b': '#151822', '#171e18': '#13131B', '#343c25': '#382629',
          '#817547': '#725E40', '#655b35': '#473130', '#283a32': '#182534',
          '#d0c187': '#BDA776', '#e2d5a3': '#D0B586', '#00c9d5': '#2DB1BA'}


SECONDARY = SOURCE.with_name('secondary.svg')
# Graphics 930–932 are read in their original local coordinates. The two
# damaged poses are compressed views of the same two sets of painted plates.
DETAILS = {
    '930': [('collar', 'matrix(1 0 0 1.040625 -55.5 -8.45)')],
    '931': [('float', 'translate(-60.75 -34.65)')],
    '932': [('hose', 'matrix(.9985 0 0 1 -16.5 -22.7)')],
    '939': [('collar', 'matrix(.345 0 0 .5 -5.5 8.92)'),
            ('float', 'matrix(.446 0 0 .4505 29.03 -2.14)')],
    '940': [('collar', 'matrix(.345 -.017 0 .5 -9.2 9.6)'),
            ('float', 'matrix(.446 -.022 0 .4596 25.33 -3.26)')],
}


def special(part, cid):
    page = ET.parse(SECONDARY)
    art = []
    for key, matrix in DETAILS[cid]:
        g = copy.deepcopy(page.find(f'{{*}}g[@id="{key}"]'))
        if g is None:
            raise ValueError('Missing secondary artwork ' + key)
        g.set('transform', matrix)
        art.append(g)
    part.svg[:] = art


def apply(part):
    cid = part.name.rsplit('/', 1)[-1]
    if cid in DETAILS:
        special(part, cid)
        return
    if 'vectorAtlas927' not in part.by_id:
        raise ValueError('R4 must run on a frozen 927 atlas')
    for name, colors in STOPS.items():
        gradient = part.writer.grads[name]
        for stop, color in zip(gradient, colors.split(), strict=True):
            stop.set('stop-color', '#' + color)
    atlas = part.by_id['vectorAtlas927']
    for item in atlas.iter():
        for attr in ('fill', 'stroke'):
            color = item.get(attr, '').lower()
            if color in SOLIDS:
                item.set(attr, SOLIDS[color])
        if item.get('stroke') == '#070709':
            weight = float(item.get('stroke-width', '1'))
            if weight >= .8:
                item.set('stroke-width', str(round(weight * 1.36, 3)))
    plate = ET.parse(SOURCE)
    # The original 927 file has two disjoint clips either side of y=64.
    # Use the existing clip groups to keep the crown boundary intact.
    for region, clip in (('crown', 'r3Dome'), ('shell', 'atlasAlpha')):
        dest = atlas.find(f'.//{{*}}g[@clip-path="url(#{clip})"]')
        layer = plate.find(f'{{*}}g[@id="{region}"]')
        if dest is None or layer is None:
            raise ValueError('Missing R4 layer ' + region)
        dest.append(copy.deepcopy(layer))
