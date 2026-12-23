"""Cross-check stage information rewards. A reviewed exception must match the exact values."""
from pathlib import Path
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
# Keys are (stage path, item name, quantity maximum, holding cap, unit price).
# Values explain why this stage intentionally requests excess information.
EXCEPTIONS = {}
KEY_STAGES = {"data/stages/诺亚前线基地深处/决战之地.xml",
              "data/stages/诺亚前线基地深处第二层/终结者决战之地.xml"}


def main():
    catalog = {}
    for item in ET.parse(ROOT / "data/items/收集品_情报.xml").iterfind(".//item"):
        if item.findtext("use") != "情报":
            continue
        name = item.findtext("name")
        if not name or name in catalog:
            raise ValueError(f"Missing or duplicate information name: {name}")
        catalog[name] = int(item.findtext("maxvalue")), int(item.findtext("price"))
    files = sorted((ROOT / "data/stages").rglob("*.xml"))
    total = matched = 0
    keys = {}
    seen = set()
    errors = []
    for path in files:
        stage = path.relative_to(ROOT).as_posix()
        for row in ET.parse(path).iterfind(".//Rewards/Reward"):
            total += 1
            name = row.findtext("Name")
            if name not in catalog:
                continue
            matched += 1
            quantity = int(row.findtext("QuantityMax"))
            cap, price = catalog[name]
            if name == "方舟秘钥" and stage in KEY_STAGES:
                keys.setdefault(stage, []).append((quantity, cap))
            if quantity <= cap:
                continue
            key = (stage, name, quantity, cap, price)
            seen.add(key)
            reason = EXCEPTIONS.get(key)
            print(f"{stage} | {name} | 数量 {quantity} | 上限 {cap} | 差值 {quantity-cap} | 单价 {price} | 情报 | {reason or '待审'}")
            if not reason:
                errors.append(f"REWARD_EXCESS: {stage} :: {name}; QuantityMax={quantity}, "
                              f"maxvalue={cap}, excess={quantity-cap}; "
                              "有意超限须匹配既有例外合同。复跑：python tools/check-stage-information.py")
    # #283/#288 explicitly retained these two product rules, independently of
    # the general quantity <= cap safety check. A cap of 2 is not an excess.
    for stage in sorted(KEY_STAGES):
        actual = keys.get(stage, [])
        if actual != [(1, 1)]:
            errors.append(f"ARK_KEY_PRODUCT_BASELINE (#283/#288): {stage} :: 方舟秘钥; "
                          f"expected=[(QuantityMax=1, maxvalue=1)], actual={actual}; "
                          "指定场景产品基准变化，不代表存在超额奖励；保留规则待明确裁决。"
                          "复跑：python tools/check-stage-information.py")
    if set(EXCEPTIONS) - seen:
        errors.append(f"STALE_REWARD_EXCEPTION: {sorted(set(EXCEPTIONS) - seen)}")
    print(f"{len(files)} XML, {len(catalog)} information items, {total} rewards, {matched} information rewards, {len(seen)} excess definitions")
    for error in errors:
        print(error, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
