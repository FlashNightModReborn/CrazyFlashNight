"""Read-only SBC generator audit, including the author's pre-existing source drift."""
from pathlib import Path
import hashlib
import json
import runpy
import subprocess
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
BASE = '2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95'
BUILD = 'tools/sam4-weapons-assets/build.py'
CONFIG = 'tools/sam4-weapons-assets/assembly.json'
SBC = 'flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml'


def frozen(relative):
    return subprocess.check_output(['git', 'show', BASE + ':' + relative], cwd=ROOT)


def candidate():
    module = runpy.run_path(str(ROOT / BUILD), run_name='sbc_candidate_asset_audit')
    symbols, report = module['generate']()
    differences = module['install'](symbols, check=True)
    assert differences == [], differences
    return {**report, 'changed': len(differences), 'differences': differences}


def baseline():
    source, config, shell = frozen(BUILD), frozen(CONFIG), frozen(SBC)
    namespace = {'__file__': str(ROOT / BUILD), '__name__': 'sbc_frozen_asset_audit'}
    original_text, original_bytes = Path.read_text, Path.read_bytes
    def read_text(path, *args, **kwargs):
        if path.resolve() == ROOT / CONFIG:
            return config.decode('utf-8')
        return original_text(path, *args, **kwargs)
    def read_bytes(path, *args, **kwargs):
        if path.resolve() == ROOT / SBC:
            return shell
        return original_bytes(path, *args, **kwargs)
    # Inputs other than these three paths are unchanged in this candidate.
    # install(check=True) validates and compares; it never writes XFL/SWF files.
    with patch.object(Path, 'read_text', read_text), patch.object(Path, 'read_bytes', read_bytes):
        exec(compile(source, str(ROOT / BUILD), 'exec'), namespace)
        symbols, report = namespace['generate']()
        differences = namespace['install'](symbols, check=True)
    expected = ['flashswf/arts/new/Antigravity专用素材/LIBRARY/Antigravity/英雄萨姆4/' + name + '.xml'
                for name in ['枪-长枪-Antigravity-XPML21', '萨姆地狱火箭弹']]
    assert sorted(differences) == sorted(expected), differences
    return {'ref': BASE, 'changed': len(differences), 'differences': differences,
            'generatorSha256': hashlib.sha256(source).hexdigest(),
            'manifestSha256': hashlib.sha256(config).hexdigest(),
            'explanation': 'Frozen generator does not reproduce two later author edits; candidate manifest records both unchanged live XFL facts.'}


result = {'suite': 'issue462-sbc-assets', 'nativeExecuted': False,
          'candidate': candidate()}
if '--candidate-only' not in sys.argv:
    result['baseline'] = baseline()
print(json.dumps(result, ensure_ascii=False, indent=2))
