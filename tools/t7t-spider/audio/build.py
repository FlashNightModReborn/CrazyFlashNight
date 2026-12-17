"""禁区动作音效。装配只需 Python 3 和 NumPy。默认核对，不下载或重新生成母带。"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import wave
from functools import lru_cache

import numpy as np

HERE = Path(__file__).resolve().parent
EXPORT = HERE.parents[2] / 'sounds' / 'export'
RATE = 24000
WAV = EXPORT / '特效'
BANK = HERE / 'masters'
sources = {}
rendered = {}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def count(seconds):
    return round(seconds * RATE)


def clock(seconds):
    return np.arange(count(seconds)) / RATE


def ramp(t, duration):
    return np.sin(.5 * np.pi * np.clip(t / duration, 0, 1)) ** 2


def taper(a, attack, release):
    t = np.arange(len(a)) / RATE
    return a * ramp(t, attack) * ramp(t[::-1], release)


def gain(x):
    return x / max(np.max(np.abs(x)), 1e-8)


def low(a, hz, sr=RATE):
    t = np.arange(-80, 81)
    kernel = np.sinc(2 * hz * t / sr) * np.hanning(len(t))
    return np.convolve(a, kernel / kernel.sum(), mode='same')


@lru_cache(maxsize=None)
def sample(name):
    p = BANK / (name + '.wav') if name.isascii() and not name.endswith('.wav') else EXPORT / '武器' / name
    data = p.read_bytes()
    sources[p.name] = digest(data)
    with wave.open(io.BytesIO(data), 'rb') as f:
        assert f.getnchannels() == 1 and f.getsampwidth() == 2
        sr = f.getframerate()
        x = np.frombuffer(f.readframes(f.getnframes()), dtype='<i2').astype(float) / 32768
    return x, sr


def cut(name, start, stop, speed=1, attack=.004, release=.05, ceiling=9200):
    src, sr = sample(name)
    a = src[round(start * sr):round(stop * sr)]
    assert len(a) > 170 and stop * sr <= len(src) + 1
    # 重采样前低通，保留加速音中的离合器和阀门瞬态。
    a = low(a, min(sr * .45, ceiling / speed), sr)
    step = speed * sr / RATE
    a = np.interp(np.arange(0, len(a), step), np.arange(len(a)), a)
    return gain(taper(a, attack, release))


def tone(seconds, start, end, fall=3, grit=0, attack=.003):
    t = clock(seconds)
    f = end + (start - end) * (1 - t / seconds) ** 2
    phase = 2 * np.pi * np.cumsum(f) / RATE
    w = np.sin(phase + grit * np.sin(2.03 * phase))
    return taper(w * np.exp(-fall * t / seconds), attack, .025)


def air(seconds, hz, fall=3, seed=11, attack=.003):
    # 固定种子的零均值噪声，给气阀、电弧和碎屑留出不同频段。
    t = clock(seconds)
    n = np.random.Generator(np.random.PCG64(seed)).random(len(t)) - .5
    z = low(n, hz) - low(n, max(150, hz * .17))
    return gain(taper(z * np.exp(-fall * t / seconds), attack, .04))


def mix(length, *parts):
    x = np.zeros(count(length))
    for at, volume, part in parts:
        off = count(at)
        size = min(len(part), len(x) - off)
        assert size > 0
        x[off:off + size] += part[:size] * volume
    return x


def cue(key, length, level, *parts, attack=.002, release=.04):
    """片段电平按最响的 80 ms 窗口标定，另留至少 3 dB 峰值余量。"""
    x = mix(length, *parts)
    x = np.diff(x, prepend=0)  # 一阶高通，抑制直流与极低频
    # 用一极点 IIR 的有限冲激响应还原 46 Hz 以上的信号。
    x = np.convolve(x, np.exp(-2 * np.pi * 46 * clock(.026)))[:len(x)]
    x = taper(x, attack, release)
    window = min(count(.08), len(x))
    q = np.cumsum(np.r_[0., x ** 2])
    rms = np.sqrt(np.max(q[window:] - q[:-window]) / window)
    assert rms > 1e-6
    x = .70 * np.tanh(x * (10 ** (level / 20)) / (.70 * rms))
    pcm = np.rint(x * 32767).astype('<i2')
    assert pcm[0] == pcm[-1] == 0 and abs(pcm).max() < 23000
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as out:
        out.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        out.writeframes(pcm.tobytes())
    filename = 'dz_' + key + '.wav'
    assert filename not in rendered
    rendered[filename] = stream.getvalue()


def air_support():
    # 高空掠过保留一次多普勒降调。只有攻击轮次另有两声锁定提示。
    cue('flyby', 2.70, -19.8,
        (0, 1, cut('fly', 1.00, 4.38, 1.27, .29, .53, 7100)),
        (.58, .11, air(1.68, 1650, .45, 8, .62)), attack=.12, release=.46)
    cue('lock', .63, -19,
        (0, .35, cut('press', .47, .81, 1.4)),
        (.005, .77, tone(.15, 995, 875, 1.5, .1)),
        (.216, .65, tone(.24, 1380, 1290, 1.85, .13)),
        (.23, .28, tone(.39, 702, 639, 3.8)))
    # 一声双脉冲覆盖快扫的相邻两发。慢扫逐发，弹着另走实际落点帧。
    cue('strafe', .245, -19,
        (0, .88, cut('Laser_Fire_01.wav', 0, .27, 1.18, .001, .13)),
        (0, .60, tone(.105, 1280, 163, 2.6, .45)),
        (.0667, .81, cut('Laser_Fire_01.wav', 0, .22, 1.34, .001, .094)),
        (.0667, .65, tone(.105, 1530, 210, 2.4, .4)))
    cue('bolt', .37, -17.5,
        (0, .84, cut('Laser_Fire_01.wav', 0, .30, .92, .001, .09)),
        (.002, .74, tone(.185, 935, 118, 2, .64)),
        (.01, .49, tone(.16, 153, 84, 3)))
    cue('strike', .34, -20.5,
        (0, .93, cut('高压爆炸.wav', .004, .30, 1.26, .001, .11)),
        (.006, .37, tone(.18, 265, 86, 3.1)), (.025, .65, air(.26, 8600, 4.1, 33)))
    cue('rocket', .56, -18.5,
        (0, .80, cut('导弹飞行2.wav', 0, .70, 1.37, .002, .21)),
        (.001, .7, tone(.195, 1040, 184, 2, .74)),
        (.015, .51, air(.4, 4100, 3.2, 3)))
    cue('arc', .45, -18,
        (0, 1, cut('G1炮命中.wav', 0, .46, 1.09)),
        (.008, .42, tone(.13, 190, 76, 2)), (.019, .41, air(.32, 6400, 3, 12)))


def artillery():
    # 远处的履带和负载电机只在坦克首次露头时响一次。
    track = cut('press', 6.515, 6.92, .82, .002, .29, 2350)
    cue('tracks', 1.83, -23.4,
        (0, 1, cut('fly', 3.06, 4.45, .76, .28, .58, 1150)),
        (.03, .44, cut('moto', .68, 1.66, .56, .12, .42, 880)),
        *((.17 + i * .132, .22 + .12 * (i % 2), track) for i in range(10)),
        attack=.13, release=.41)
    cue('charge', 1.47, -16.8,
        (0, 1, cut('beam', .16, 2.075, 1.32, .025, .052)),
        (.035, .17, tone(1.4, 175, 666, .04, .12, 1.10)),
        (0, .08, tone(1.45, 92, 317, .1, .4, .64)))
    cue('prime', .36, -17.5,
        (0, 1, cut('beam', 1.36, 2.08, 2.05, .012, .036)),
        (0, .31, tone(.35, 240, 852, .18, .2, .14)))
    cue('cannon', .82, -13.9,
        (0, 1, cut('beam', 2.071, 2.81, .93, .002, .38)),
        (.008, .91, cut('Laser_Fire_01.wav', 0, .48, .63, .002, .30)),
        (.01, .65, tone(.48, 203, 64, 4.3, .24)))
    cue('pulse', 1.15, -13.8,
        (0, .85, cut('量子爆弹.wav', 0, 1.16, 1.03, .003, .5)),
        (.015, .43, cut('G1炮命中.wav', 0, .84, .89)),
        (.032, .67, tone(.52, 240, 59, 3.8)),
        (.08, .31, tone(.63, 610, 250, 4.65, .44)),
        (.14, .52, air(.97, 4900, 2.1, 1, .20)))
    cue('lance', .79, -14.7,
        (0, 1, cut('beam', 2.067, 2.84, 1, .001, .31)),
        (.01, .55, tone(.58, 197, 63, 3.9, .27)),
        (.018, .57, air(.62, 5700, 3, 5)))
    # 每 12 帧续一小段。交替用不同母带片段，停火时没有循环句柄或计时器。
    for key, offset, hz, seed in [('burn', 3.4, 116, 45), ('sear', 4.94, 123, 46)]:
        a = cut('beam', offset, offset + .84, 1.05, .002, .006)
        t = clock(.8)
        # 帧率下降时相邻音片的间隔会拉长，保留两端的能量，避免切割声断续。
        env = np.sin(np.pi * t / .8) ** .36
        bed = np.sin(2 * np.pi * 120 * t) + .5 * np.sin(2 * np.pi * hz * t)
        cue(key, .8, -19.95,
            (0, 1, a * env), (0, .14, bed * env),
            (0, .19, air(.8, 6700, .13, seed, .008) * env), attack=.005, release=.024)
    cue('trip', .67, -17.3,
        (0, .8, cut('beam', 6.065, 6.8, 1.18, .002, .15)),
        (.003, .67, tone(.41, 518, 66, 3, .61)),
        (.032, .48, cut('press', 4.065, 4.7, 1.28, .012, .27)))



def hardware():
    latch = cut('press', 2.431, 3.43, .97, .003, .25)
    stop = cut('press', 6.505, 7.25, 1.2)
    valve = cut('press', 4.046, 4.97, 1.54, .011, .23)
    motor = cut('press', .25, 2.29, 1.26, .031, .14)
    cue('lift', 1.62, -22,
        (0, 1, motor), (.014, .28, tone(1.54, 112, 189, .46, .45, .22)),
        (.04, .33, air(1.56, 1850, .8, 51, .45)))
    cue('dock', .63, -19,
        (0, 1, stop), (.035, .19, valve), (.02, .42, tone(.24, 159, 71, 3)))
    cue('servo', .52, -22,
        (0, .92, cut('press', 1.055, 1.785, 1.5, .004, .077)),
        (.028, .21, tone(.384, 162, 402, .85, .36, .052)), (.017, .36, valve))
    cue('release', .60, -21,
        (0, .69, cut('press', .483, .996, 1.32)),
        (.019, .8, valve), (.065, .25, air(.37, 7130, 3, 77)))
    cue('gate', 1.035, -18,
        (0, .79, cut('press', .25, 2.36, 2.12, .003, .095)),
        (.08, .45, tone(.92, 204, 69, .3, .85, .27)),
        (.05, .80, air(.91, 1300, .16, 87, .28)),
        (.18, .31, cut('press', 4.058, 4.91, 1.05, .01, .15)))
    cue('slam', 1.15, -14.2,
        (0, 1, latch), (.003, .35, cut('beam', 6.077, 7.05, .87)),
        (.128, .45, stop), (.016, .39, tone(.67, 114, 46, 3.8, .21)))
    # 枪击承力结构后，再依次落下两块板件。前 0.13 s 对应门页消失前的冲击。
    cue('breach', 1.77, -13,
        (0, 1, cut('高压爆炸.wav', .001, 1.15, .79, .001, .49)),
        (.008, .91, tone(.58, 145, 58, 3.65, .28)),
        (.125, .95, latch), (.44, .71, stop), (.73, .53, latch),
        (.21, .82, air(1.32, 8020, 3.5, 71, .009)),
        (.86, .33, cut('press', 1.13, 1.79, 1.34)))
    cue('radio', .92, -17.5,
        (0, .39, cut('press', 6.525, 6.632, 2.12, .001, .030, 6200)),
        (.033, .64, air(.275, 4900, .63, 81)), (.29, .36, air(.08, 1700, 2.4, 16)),
        (.077, .18, tone(.075, 1334, 1190, .41)),
        (.17, .16, tone(.072, 835, 870, .46)),
        (.275, .29, air(.36, 3690, 3.3, 13)),
        (.315, .39, tone(.141, 736, 739, .92)),
        (.47, .37, tone(.29, 986, 990, 1.9)),
        (.651, .38, air(.20, 3200, 2, 96)))


def vehicles():
    cue('throttle', 1.44, -19.4,
        (0, .89, cut('moto', .59, 2.56, 1.39, .065, .32, 4500)),
        (.005, .37, cut('moto', .70, 1.84, .8, .047, .42, 5700)),
        (.023, .38, air(1.37, 1380, .45, 28, .34)), release=.335)
    cue('rush', .94, -17.3,
        (0, 1, cut('moto', 2.08, 3.32, 1.35, .026, .18, 4800)),
        (.009, .50, cut('fly', 2.31, 3.38, 1.21, .011, .26, 5500)),
        (.06, .24, tone(.67, 162, 82, 1, .44, .11)))
    grit = air(.52, 3480, 1.2, 91, .022)
    cue('skid', .56, -22.4,
        (0, .28, cut('moto', 6.27, 6.98, 1.32, .023, .20, 4400)),
        (.024, .23, tone(.48, 930, 755, 1.25, .28, .083)),
        (.017, .21, tone(.39, 794, 645, 1.46, .11, .10)),
        (.006, .90, grit), (.002, .53, air(.47, 7800, 1.1, 42, .03)))
    cue('tumble', .88, -17.7,
        (0, .94, cut('press', 6.50, 7.35, 1.03)),
        (.027, .61, cut('moto', 6.24, 7.05, 1.06, .004, .38, 5300)),
        (.03, .89, grit), (.192, .62, air(.66, 6720, 2.6, 83)))
    cue('claw', .55, -17.4,
        (0, .91, cut('press', 6.476, 7.19, 1.37, .005, .178)),
        (.005, .55, tone(.17, 382, 69, 2.4, .43)),
        (0, 1, air(.27, 2550, 3.1, 48)))
    cue('optic', .253, -22,
        (0, .29, air(.083, 5650, 4, 55)),
        (.008, .61, tone(.197, 752, 734, 1.5, .26)),
        (.072, .21, tone(.166, 1512, 1472, 2.7)))
    cue('unlock', .187, -21,
        (0, .85, cut('press', 6.517, 6.79, 1.53)),
        (.018, .37, air(.153, 3200, 2, 14)))
    cue('leg', .405, -22.5,
        (0, .85, cut('press', 2.45, 3.02, 1.53, .002, .16, 5200)),
        (.006, .34, tone(.22, 137, 77, 4.2)),
        (.042, .31, cut('press', 4.08, 4.54, 1.44, .004, .15)))
    cue('saw', .67, -17.2,
        (0, .48, cut('moto', .84, 1.74, 1.41, .05, .11, 6300)),
        (.004, .51, air(.62, 6150, .27, 73, .046)),
        (.016, .52, tone(.60, 132, 175, .31, 2.48, .06)),
        (.074, .32, tone(.58, 305, 283, .35, 1.32, .082)))
    cue('break', .59, -18,
        (0, .78, cut('G1炮命中.wav', 0, .77, 1.36)),
        (.041, .33, tone(.41, 941, 222, 2.6, .58)),
        (.007, .95, air(.42, 9180, 3.5, 92)))
    cue('wreck', 1.21, -15.5,
        (0, .88, cut('量子爆弹.wav', .011, 1.14, .97, .002, .47)),
        (.015, .62, cut('press', 2.44, 3.26, 1.28)),
        (.106, .76, air(.91, 8340, 4, 22)),
        (.215, .44, cut('press', 6.48, 7.44, 1.31)),
        (.342, .48, cut('press', .49, 1.08, 1.22)))


def ground_fire():
    # 原枪库的四条枪声是带 .wav 后缀的 MP3。保留一次解码的 PCM 片段，避免不同解码器改变重建结果。
    for name, level, release in [
        ('vulcan', -23.7, .105),
        ('rifle', -22, .072),
        ('smg', -22.6, .072),
        ('tube', -20, .072),
    ]:
        src, rate = sample(name)
        assert rate == RATE
        cue(name, len(src) / rate, level, (0, 1, low(src, 5750)), attack=.001, release=release)


def build(write):
    ground_fire()
    air_support()
    artillery()
    hardware()
    vehicles()
    spec = {'sampleRate': RATE, 'sourceSha256': sources, 'cues': {}}
    for filename, raw in sorted(rendered.items()):
        spec['cues'][filename] = {'frames': (len(raw) - 44) // 2, 'sha256': digest(raw)}
    outputs = {WAV / name: raw for name, raw in rendered.items()}
    outputs[HERE / 'bank.json'] = (json.dumps(spec, ensure_ascii=False, indent=2, sort_keys=True) + '\n').encode()
    names = {p.name.lower() for p in EXPORT.glob('*/*') if p.is_file() and p.parent != WAV}
    assert names.isdisjoint(rendered), '另一个音效目录已占用同名 ID'
    if write:
        WAV.mkdir(parents=True, exist_ok=True)
    for p, raw in outputs.items():
        current = p.read_bytes() if p.is_file() else b''
        if p.suffix == '.json':
            current = current.replace(b'\r\n', b'\n')
        if current == raw:
            continue
        if write:
            p.write_bytes(raw)
        if not write or p.read_bytes() != raw:
            raise SystemExit('音效与母带或配方不符: ' + str(p))
    assert set(p.name for p in WAV.glob('dz_*.wav')) == set(rendered)
    print(len(rendered), 'cues,', sum(map(len, rendered.values())), 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--write', action='store_true')
    build(parser.parse_args().write)
