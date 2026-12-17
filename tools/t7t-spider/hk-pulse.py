"""从 T7T 的电磁脉冲波生成禁区清洗专用的无脚本影片剪辑。默认只核对。"""
import argparse
from pathlib import Path

from lxml import etree as E

from vehicle_fx import Ink, N, pulse


TARGET = Path(__file__).resolve().parents[2] / "flashswf/movies/禁区清洗/LIBRARY/HK脉冲波.xml"


class Floor:
    """pulse 的前层只取贴地电离边。蜘蛛肩部的排气、腿部及动作事件均不进入场景。"""
    def __init__(self, ink):
        self.ink = ink

    def dash(self, rgb, alpha, x, y, u, v, w, tip=.1):
        if rgb in ("429BD3", "D1F8FF", "61D6FF"):
            # 原作横半径 230，前弧 y=3+26*sin(a)。HK 同比例缩到当帧的 234:83 脚点椭圆。
            depth = 230 * 83 / (234 * 26)
            self.ink.dash(rgb, alpha, x, (y-3)*depth, u, (v-3)*depth, w, tip)

    def poly(self, rgb, alpha, points, solo=False):
        # 仰面的排汽属于蜘蛛本体。
        pass


def build():
    item = E.Element(N+"DOMSymbolItem", nsmap={None: N[1:-1]}, name="HK脉冲波")
    timeline = E.SubElement(E.SubElement(item, N+"timeline"), N+"DOMTimeline", name="HK脉冲波")
    layer = E.SubElement(E.SubElement(timeline, N+"layers"), N+"DOMLayer",
                         name="T7T 电磁脉冲波", color="#44CAFF")
    frames = E.SubElement(layer, N+"frames")
    for t in range(11):
        ink = Ink()
        # 12..22 只有放电阶段。后半球沿用原尺寸、蓝色切面、确定性裂纹、地面反光及烟尘。
        pulse(Floor(ink), ink, 12+t, lambda _: (0, 0))
        frame = E.SubElement(frames, N+"DOMFrame", index=str(t), keyMode="9728")
        E.SubElement(frame, N+"elements").extend(ink.elements())
    return E.tostring(item, encoding="utf-8", pretty_print=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="重建 HK 脉冲波元件")
    args = parser.parse_args()
    data = build()
    if args.write:
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        TARGET.write_bytes(data)
    if TARGET.read_bytes().replace(b"\r\n", b"\n") != data:
        raise SystemExit("HK 波壳与 T7T 的 pulse 不一致，请核对后运行 --write")
    print("HK pulse: 11 vector frames, source matched")
