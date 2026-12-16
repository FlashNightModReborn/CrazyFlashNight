from __future__ import annotations

import argparse
import copy
import hashlib
import importlib
import json
import math
import os
import re
import shutil
import subprocess
import struct
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zlib
from collections import Counter, defaultdict
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import dressup_bake_guard as bake_guard
import swf_placements
from swf_placements import checked_sprite, remove_direct_layer_children
from asset_timeline_export import FrameDedupeIndex, compressed_timeline_entries
from dressup_attachments import attach_equipment_presentation, presentation_input_paths

try:
    from PIL import Image
except ImportError:
    Image = None


BARE_AMPERSAND_RE = re.compile(r"&(?!#\d+;|#x[0-9A-Fa-f]+;|[A-Za-z][A-Za-z0-9_.:-]*;)")
ATTACH_RE = re.compile(
    r'attachMovie\(\s*_parent\._parent\._parent\.([A-Za-z0-9_\u4e00-\u9fff]+)\s*,\s*"([^"]+)"'
)
DRESSUP_CONFIG_CALL_RE = re.compile(
    r'配置装扮\(\s*this\s*,\s*((?:自机|_parent\._parent\._parent)\.([A-Za-z0-9_\u4e00-\u9fff]+)|([A-Za-z0-9_\u4e00-\u9fff]+))\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"'
)
DRESSUP_CONFIG_VAR_RE = re.compile(
    r'\bvar\s+([A-Za-z0-9_\u4e00-\u9fff]+)\s*=\s*_parent\._parent\._parent\.([A-Za-z0-9_\u4e00-\u9fff]+)\s*;'
)
SVG_MATRIX_RE = re.compile(
    r'<g\s+transform="matrix\(\s*[-0-9.]+\s*,\s*[-0-9.]+\s*,\s*[-0-9.]+\s*,\s*[-0-9.]+\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\)"'
)
SCRIPT_DEFINE_DIR_RE = re.compile(r"^DefineSprite_(\d+)(?:_|$)")
SCRIPT_FRAME_DIR_RE = re.compile(r"^frame_(\d+)$")
SCRIPT_PLACE_OBJECT_DIR_RE = re.compile(r"^PlaceObject\d*_(\d+)_(\d+)$")
# DB-4: 同时识别 == / >= / <= 守卫，避免被 >=、<= 守卫的图层被当作恒可见而漏掉
# conditionalVisibility。
ATTACK_MODE_COMPARE_RE = re.compile(r'攻击模式\s*(?:==|>=|<=)\s*"([^"]+)"')
BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)
LINE_COMMENT_RE = re.compile(r"//.*?(?=\r?\n|$)")
STOP_CALL_RE = re.compile(r"\bstop\s*\(\s*\)\s*;?")
UNSAFE_TIMELINE_DRIVER_RE = re.compile(r"\b(?:gotoAndPlay|play|nextFrame|prevFrame)\s*\(")
GOTO_AND_STOP_RE = re.compile(r"\bgotoAndStop\s*\((.*?)\)\s*;?", re.S)
LINKAGE_IDENTIFIER_RE = re.compile(r'linkageIdentifier="([^"]+)"')
DOM_SYMBOL_NAME_RE = re.compile(r'<DOMSymbolItem\b[^>]*\bname="([^"]+)"')

BODY_FIELDS = ("身体", "上臂", "左下臂", "右下臂")
LOWER_FIELDS = ("屁股", "左大腿", "右大腿", "小腿")
HAND_FIELDS = ("左手", "右手")
WEAPON_DRESSUP_FIELDS = ("dressup1", "dressup2", "dressup3")
BATTLE_RIG_STATES = (
    "空手站立",
    "长枪站立",
    "手枪站立",
    "手枪2站立",
    "双枪站立",
    "兵器站立",
    "手雷站立",
)
BATTLE_RIG_DEFAULT_CHILD_LABELS = ("空闲", "站立")
# 空手待机 等符号在时间轴上按性别分流：男 站姿/格斗架势 在前，女 在后。
# 女 角色必须从 站立-女 取分件变换，不能复用 男 站姿（#333 建角预览右肩错位）。
BATTLE_STANCE_LABELS = {
    "男": ("站立-男", "格斗架势-男"),
    "女": ("站立-女", "格斗架势-女"),
}
BATTLE_RIG_REQUIRED_FIELDS = {
    "空手站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具"),
    "长枪站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "长枪_装扮"),
    "手枪站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "手枪_装扮"),
    "手枪2站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "手枪2_装扮"),
    "双枪站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "手枪_装扮", "手枪2_装扮"),
    "兵器站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "刀_装扮"),
    "手雷站立": ("身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "脸型", "发型", "面具", "手雷_装扮"),
}

BATTLE_SIDE_SPECIFIC_FIELDS = ("左下臂", "右下臂", "左手", "右手", "左大腿", "右大腿")

# P1#5/P1#6: 女性裸体兜底是 AS2 DressupReferenceManager.femaleFallbacks 的唯一真相
# （keys 原为 X_引用，此处按战斗占位器 field 名重键，去掉 _引用 后缀）。男女虽按各自
# 站姿分别遍历，但占位器连接与基本款仍是同一批 男变装-* 连接名，故需在 女 桶上把
# 基本款（裸体*）连接与脸型替换成 女变装-*，否则女角色会显示男性素材。
BATTLE_FEMALE_FALLBACKS = {
    "身体": "女变装-裸体身体",
    "上臂": "女变装-裸体上臂",
    "右下臂": "女变装-裸体右下臂",
    "左下臂": "女变装-裸体左下臂",
    "右手": "女变装-裸体右手",
    "左手": "女变装-裸体左手",
    "屁股": "女变装-裸体屁股",
    "右大腿": "女变装-裸体右大腿",
    "左大腿": "女变装-裸体左大腿",
    "小腿": "女变装-裸体小腿",
    "脚": "女变装-裸体脚",
    "脸型": "女变装-基本脸型",
}

DEFAULT_GENDERS = ("男", "女")
# Only these two linkages have an approved isolated placement-effect bake.
# Other nested assets keep their own display-list and preview contracts.
REVIEWED_BODY_EFFECT_KEYS = {f"{gender}变装-A兵团精致战术背心身体" for gender in DEFAULT_GENDERS}
CRIMSON_KEY = "刀-绯红女皇"
CRIMSON_SOURCE_SHA256 = "21b5ecd0fb62484694e63e9e6e0b5f5da022fda3dc903f56ee69a9e43c4619b5"
IGNORED_ITEM_XML = {"asset_source_map.xml", "list.xml", "bullets_cases.xml", "missileConfigs.xml"}
ASSET_MAP_OVERRIDE: Path | None = None
# units.json still contains one historical Arena template whose four armor
# names are no longer item records, although their exact linkage assets remain
# registered in asset_source_map.xml. Keep this compatibility surface narrow:
# unit 235 is male, so only the ten verified male skin keys are projected.
ARENA_LEGACY_VIRTUAL_ITEMS: dict[str, dict[str, Any]] = {
    # 全颅龙形盔：唯一穿戴者 unit 235 本身 hairstyle=null，打标复核（2026-09-30）
    # 认定其属于遮发类而非面具类，直接按 helmet 处理，不参与 hairAbove 层级。
    "远古诛神头盔": {
        "use": "头部装备",
        "icon": "远古诛神头盔",
        "dressup": "男变装-远古诛神头盔",
        "helmet": True,
        "fieldsByGender": {"男": {"面具": "男变装-远古诛神头盔"}},
    },
    "远古诛神胸甲": {
        "use": "上装装备",
        "icon": "远古诛神胸甲",
        "dressup": "变装-远古诛神胸甲",
        "helmet": False,
        "fieldsByGender": {"男": {
            "身体": "男变装-远古诛神胸甲身体",
            "上臂": "男变装-远古诛神胸甲上臂",
            "左下臂": "男变装-远古诛神胸甲左下臂",
            "右下臂": "男变装-远古诛神胸甲右下臂",
        }},
    },
    "远古诛神腿甲": {
        "use": "下装装备",
        "icon": "远古诛神腿甲",
        "dressup": "变装-远古诛神腿甲",
        "helmet": False,
        "fieldsByGender": {"男": {
            "屁股": "男变装-远古诛神腿甲屁股",
            "左大腿": "男变装-远古诛神腿甲左大腿",
            "右大腿": "男变装-远古诛神腿甲右大腿",
            "小腿": "男变装-远古诛神腿甲小腿",
        }},
    },
    "远古诛神战鞋": {
        "use": "脚部装备",
        "icon": "远古诛神战鞋",
        "dressup": "男变装-远古诛神战鞋",
        "helmet": False,
        "fieldsByGender": {"男": {"脚": "男变装-远古诛神战鞋"}},
    },
}
DRESSUP_TIMELINE_IDENTITY_KEYS = ("uri", "width", "height", "originX", "originY")
DRESSUP_FACE_SKINS = ("男变装-基本脸型", "女变装-基本脸型")
# 表情帧导出为显式 opt-in（--export-expressions / --expression-map）。脸型源元件
# 10 帧、首帧 stop()：前 5 帧在 XFL「Labels Layer」带表情名（普通/愤怒/微笑/大笑/
# 严肃），后 5 帧为第二头型组、无标签。AS2 权威语义是 gotoAndStop(表情名)，缺失
# 表情由调用方显式回退——本导出只负责把标签帧落成独立 PNG 并写映射，不改
# static-first-frame 折叠（全局取消折叠会让全部皮肤自行播放）。
EXPRESSION_SKIN_KEYS = frozenset(DRESSUP_FACE_SKINS)
DEFAULT_FACE_EXPRESSION = "普通"
PRESERVED_EXPORT_KEYS = (
    "bakeProvenance",
    "export",
    "frames",
    "timelineFrames",
    "nestedAnimation",
    "runtimeVariants",
    "conditionalVisibility",
    "expressions",
    "defaultExpression",
    "expressionSource",
)
DRESSUP_CONFLICT_SOURCE_PREFERENCES = {
    "刀-砖头": (
        ("flashswf/arts/new/公共素材位0.swf", "其他武器/刀-砖头"),
        ("flashswf/arts/原版素材库-子弹.swf", "其他武器/刀-砖头"),
    ),
    "刀-方钢锤": (
        ("flashswf/arts/new/雾人装备调整.swf", "1.冷兵器/钝器/方钢锤/刀-方钢锤"),
    ),
    "刀-激光剑": (
        ("flashswf/arts/new/乔恩.swf", "冷兵器/激光剑/刀-激光剑"),
        ("flashswf/arts/new/我的素材7421.swf", "冷兵器/激光剑/刀-激光剑"),
    ),
    "刀-硬木长矛": (
        ("flashswf/arts/new/雾人装备调整.swf", "1.冷兵器/长柄/07.硬木长矛/刀-硬木长矛"),
    ),
    "刀-黑铁重剑": (
        ("flashswf/arts/things切割.swf", "冷兵/锐器-重/黑铁重剑/刀-黑铁重剑"),
    ),
    "刀-长墨白铁": (
        ("flashswf/arts/new/雾人装备调整.swf", "1.冷兵器/长柄/01.长墨白铁/刀-长墨白铁"),
    ),
    "男变装-基本脸型": (
        ("flashswf/UI/对话框界面.swf", "sprite/主角/男变装-基本脸型"),
        ("flashswf/arts/things0.swf", "sprite/男变装-基本脸型"),
    ),
    "男变装-废城军装上装上臂": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装上装上臂"),
    ),
    "男变装-废城军装下装右大腿": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装下装右大腿"),
    ),
    "男变装-废城军装下装小腿": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装下装小腿"),
    ),
    "男变装-废城军装下装左大腿": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装下装左大腿"),
    ),
    "男变装-废城军装手套右手": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装手套右手"),
    ),
    "男变装-废城军装手套左手": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装手套左手"),
    ),
    "男变装-废城军装脚": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装脚"),
    ),
    "男变装-废城军装面具帽": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城军装面具帽"),
    ),
    "男变装-废城防弹军装上装身体": (
        ("flashswf/arts/new/原体融合生物.swf", "男变装-废城防弹军装上装身体"),
    ),
    "男变装-BOSS4上臂": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-BOSS4上臂"),
    ),
    "男变装-BOSS4右下臂": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-BOSS4右下臂"),
    ),
    "男变装-BOSS4左下臂": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-BOSS4左下臂"),
    ),
    "男变装-BOSS4身体": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-BOSS4身体"),
    ),
    "男变装-牙狼铠上臂": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/男变装-牙狼铠上臂"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/男变装-牙狼铠上臂"),
    ),
    "男变装-牙狼铠右下臂": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼右下臂"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼右下臂"),
    ),
    "男变装-牙狼铠右大腿": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼右大腿"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼右大腿"),
    ),
    "男变装-牙狼铠头盔": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/男变装-牙狼铠头盔"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/男变装-牙狼铠头盔"),
    ),
    "男变装-牙狼铠小腿": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼小腿"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼小腿"),
    ),
    "男变装-牙狼铠屁股": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼屁股"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼屁股"),
    ),
    "男变装-牙狼铠左下臂": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼左下臂"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼左下臂"),
    ),
    "男变装-牙狼铠左大腿": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/牙狼左大腿"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/牙狼左大腿"),
    ),
    "男变装-牙狼铠战鞋": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/男变装-牙狼铠鞋子"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/男变装-牙狼铠鞋子"),
    ),
    "男变装-牙狼铠身体": (
        ("flashswf/levels/地图-彩蛋地图.swf", "所有素材/牙狼素材/男变装-牙狼铠身体"),
        ("flashswf/arts/new/伊恩的素材.swf", "牙狼素材/男变装-牙狼铠身体"),
    ),
    "枪-手枪-COLT PYTHON": (
        ("flashswf/arts/things.swf", "1.枪械相关/手枪/枪-手枪-COLT PYTHON"),
    ),
    "枪-手枪-Glock 18": (
        ("flashswf/arts/things.swf", "1.枪械相关/手枪/枪-手枪-Glock 18"),
    ),
    "枪-手枪-Mossberg500": (
        ("flashswf/arts/things.swf", "1.枪械相关/手枪/枪-手枪-Mossberg500"),
    ),
    "枪-手枪-m9": (
        ("flashswf/UI/对话框界面.swf", "sprite/主角/枪械&女体/Symbol 1121"),
        ("flashswf/arts/things.swf", "1.枪械相关/手枪/枪-手枪-m9"),
    ),
    "枪-长枪-G36": (
        ("flashswf/UI/对话框界面.swf", "sprite/主角/枪械&女体/Symbol 1105"),
        ("flashswf/arts/things.swf", "1.枪械相关/长枪/枪-长枪-G36"),
    ),
    "枪-长枪-XM556-Microgun": (
        ("flashswf/arts/new/fs配置素材.swf", "长枪/XM556/XM556-Microgun"),
    ),
    "枪-长枪-能量狙击枪": (
        ("flashswf/arts/new/乔恩.swf", "枪械/能量狙击枪/能量狙击枪"),
        ("flashswf/arts/new/我的素材7421.swf", "枪械/能量狙击枪/能量狙击枪"),
    ),
    # 09-11 asset map 把下列素材从单源 asset 改为 conflict 后，偏好表长期未补，
    # 导致重 bake 丢覆盖（merc 头像覆盖门暴露）。条目来源 = HEAD manifest 记录的
    # 既有选中资产，与 conflict 的 sources 逐条核对一致。
    "男变装-军阀侦察兵衣服上臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀侦察兵衣服上臂"),
    ),
    "男变装-军阀侦察兵衣服右下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀侦察兵衣服右下臂"),
    ),
    "男变装-军阀侦察兵衣服左下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀侦察兵衣服左下臂"),
    ),
    "男变装-军阀侦察兵衣服身体": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀侦察兵衣服身体"),
    ),
    "男变装-军阀兵头衣服右下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀兵头衣服右下臂"),
    ),
    "男变装-军阀兵头衣服左下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀兵头衣服左下臂"),
    ),
    "男变装-军阀兵头衣服身体": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀兵头衣服身体"),
    ),
    "男变装-军阀带弹药包裤子右大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带弹药包裤子右大腿"),
    ),
    "男变装-军阀带弹药包裤子小腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带弹药包裤子小腿"),
    ),
    "男变装-军阀带弹药包裤子屁股": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带弹药包裤子屁股"),
    ),
    "男变装-军阀带弹药包裤子左大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带弹药包裤子左大腿"),
    ),
    "男变装-军阀带腰包裤子右大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带腰包裤子右大腿"),
    ),
    "男变装-军阀带腰包裤子小腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带腰包裤子小腿"),
    ),
    "男变装-军阀带腰包裤子屁股": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带腰包裤子屁股"),
    ),
    "男变装-军阀带腰包裤子左大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀带腰包裤子左大腿"),
    ),
    "男变装-军阀弹药兵衣服上臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀弹药兵衣服上臂"),
    ),
    "男变装-军阀弹药兵衣服右下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀弹药兵衣服右下臂"),
    ),
    "男变装-军阀弹药兵衣服左下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀弹药兵衣服左下臂"),
    ),
    "男变装-军阀弹药兵衣服身体": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀弹药兵衣服身体"),
    ),
    "男变装-军阀普通军裤右大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通军裤右大腿"),
    ),
    "男变装-军阀普通军裤屁股": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通军裤屁股"),
    ),
    "男变装-军阀普通军裤左大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通军裤左大腿"),
    ),
    "男变装-军阀普通带腿包军裤右大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通带腿包军裤右大腿"),
    ),
    "男变装-军阀普通带腿包军裤屁股": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通带腿包军裤屁股"),
    ),
    "男变装-军阀普通带腿包军裤左大腿": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀普通带腿包军裤左大腿"),
    ),
    "男变装-军阀棕色皮靴": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀棕色皮靴"),
    ),
    "男变装-军阀突击兵衣服上臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀突击兵衣服上臂"),
    ),
    "男变装-军阀突击兵衣服右下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀突击兵衣服右下臂"),
    ),
    "男变装-军阀突击兵衣服左下臂": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀突击兵衣服左下臂"),
    ),
    "男变装-军阀突击兵衣服身体": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀突击兵衣服身体"),
    ),
    "男变装-军阀红色贝雷帽": (
        ("flashswf/arts/new/雾人装备调整.swf", "3.防具/10.军阀系列/男变装-军阀红色贝雷帽"),
    ),
    "男变装-咖啡色条纹蒙面": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-咖啡色条纹蒙面"),
    ),
    "男变装-黑色太阳镜": (
        ("flashswf/arts/things.swf", "待整理防具相关汇总/男变装-黑色太阳镜"),
    ),

}
COMPAT_DRESSUP_ALIASES = {
    # Temporary Web compatibility aliases. These are intentionally not written
    # to asset_source_map.xml because they do not prove Flash attachMovie parity.
    "刀-超声波战刃": {
        "sourceKey": "刀-周波剑棍",
        "reason": "manual_compat_nearest_wave_blade",
    },
    "枪-长枪-SAI GRY 幽灵": {
        "sourceKey": "枪-长枪-CAR",
        "reason": "manual_compat_nearest_assault_rifle",
    },
    # 军绿防弹衣 是无袖防弹衣（源 SWF 仅有身体符号、无臂符号）。曾用 same_item_body_fallback
    # 把缺失的 上臂/左下臂/右下臂 别名到「身体」皮 → battle 全身渲染时手臂被画成躯干（Alex 实测：
    # 中间躯干 + 两侧各 2 块躯干、无手臂）。正解：不别名，臂 holder 回退 basic 裸臂（露角色本来的胳膊）。
    # 躯干皮绝不可贴到四肢——由 test-dressup-manifest-integrity 的「身体 PNG ≠ 臂/手 PNG」守卫固定。
    "女变装-军阀兵头衣服上臂": {
        "sourceKey": "男变装-军阀兵头衣服上臂",
        "reason": "manual_compat_opposite_gender_same_limb",
    },
    "女变装-废城军装上装右下臂": {
        "sourceKey": "女变装-废城防弹军装上装右下臂",
        "reason": "manual_compat_nearest_same_family_limb",
    },
    "女变装-废城军装上装左下臂": {
        "sourceKey": "女变装-废城防弹军装上装左下臂",
        "reason": "manual_compat_nearest_same_family_limb",
    },
    "男变装-废城军装上装右下臂": {
        "sourceKey": "男变装-废城防弹军装上装右下臂",
        "reason": "manual_compat_nearest_same_family_limb",
    },
    "男变装-废城军装上装左下臂": {
        "sourceKey": "男变装-废城防弹军装上装左下臂",
        "reason": "manual_compat_nearest_same_family_limb",
    },
    "女变装-武装jk套装右下臂": {
        "sourceKey": "女变装-武装jk套装左下臂",
        "reason": "manual_compat_mirrored_limb",
    },
    "男变装-武装jk套装右下臂": {
        "sourceKey": "女变装-武装jk套装左下臂",
        "reason": "manual_compat_opposite_gender_mirrored_limb",
    },
}


@dataclass(frozen=True)
class Matrix:
    a: float = 1.0
    b: float = 0.0
    c: float = 0.0
    d: float = 1.0
    tx: float = 0.0
    ty: float = 0.0

    def to_json(self) -> dict[str, float]:
        return {
            "a": round(self.a, 6),
            "b": round(self.b, 6),
            "c": round(self.c, 6),
            "d": round(self.d, 6),
            "tx": round(self.tx, 6),
            "ty": round(self.ty, 6),
        }


IDENTITY = Matrix()


def multiply(left: Matrix, right: Matrix) -> Matrix:
    return Matrix(
        a=left.a * right.a + left.c * right.b,
        b=left.b * right.a + left.d * right.b,
        c=left.a * right.c + left.c * right.d,
        d=left.b * right.c + left.d * right.d,
        tx=left.a * right.tx + left.c * right.ty + left.tx,
        ty=left.b * right.tx + left.d * right.ty + left.ty,
    )


def parse_args() -> argparse.Namespace:
    project_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(
        description=(
            "Build Web dressup manifests from data/items, asset_source_map.xml, "
            "and the dialogue portrait XFL rig. This is the offline metadata side "
            "of the Canvas paper-doll pipeline."
        )
    )
    parser.add_argument("--audit-nested-sources", action="store_true",
                        help="Read current nested skin source bindings as JSON without generating assets.")
    parser.add_argument(
        "--output-dir",
        default=str(project_root / "launcher" / "web" / "assets" / "dressup"),
        help="Output directory for manifest/report JSON. Default: launcher/web/assets/dressup.",
    )
    parser.add_argument(
        "--genders",
        choices=["both", "male", "female"],
        default="both",
        help="Gender expansion for upper/lower dressup keys. Default: both.",
    )
    parser.add_argument(
        "--no-write",
        action="store_true",
        help="Analyze only; do not write launcher/web/assets/dressup files.",
    )
    parser.add_argument(
        "--export-assets",
        action="store_true",
        help="Use FFDec to export covered skin keys as PNG frame files and write export metadata.",
    )
    parser.add_argument(
        "--export-missing-assets",
        action="store_true",
        help=(
            "When used with --export-assets, export covered skin keys that are missing reusable "
            "export metadata in the existing manifest."
        ),
    )
    parser.add_argument(
        "--prune-orphan-assets",
        action="store_true",
        help="Delete PNG files under --asset-dir that are not referenced by the generated manifest.",
    )
    parser.add_argument("--limit", type=int, default=0, help="Only process the first N skin keys when exporting assets.")
    parser.add_argument("--name", action="append", default=[], help="Only export the named skin key; repeatable.")
    parser.add_argument(
        "--ffdec",
        default=str(project_root / "tools" / "ffdec" / "ffdec-cli.exe"),
        help="FFDec CLI executable path.",
    )
    parser.add_argument("--zoom", type=int, default=2, help="FFDec sprite export zoom. Default: 2.")
    parser.add_argument("--fps", type=float, default=24.0, help="Frame rate metadata for exported frame sequences. Default: 24.")
    parser.add_argument(
        "--static-stop-policy",
        choices=["auto", "off"],
        default="auto",
        help=(
            "When exporting equipment assets, collapse multi-frame sprites with a plain frame-1 stop() "
            "timeline script to a first-frame PNG. Default: auto."
        ),
    )
    parser.add_argument(
        "--export-expressions",
        action="store_true",
        help=(
            "Export labeled expression frames (e.g. face skins' 普通/愤怒/微笑/大笑/严肃) as a "
            "side-channel expressions map on the skin entry. Labels are read from the resolved "
            "source SWF's sibling XFL LIBRARY xml (SWF frame = label index + 1). The collapsed "
            "static-first-frame default export is unchanged. Applies to the built-in face skin "
            "allowlist only; combine with --name/--export-missing-assets for incremental runs."
        ),
    )
    parser.add_argument(
        "--expression-map",
        default="",
        help=(
            "Optional JSON file extending/overriding the expression plan: "
            '{"<skinKey>": {"labels": {"<name>": <0-based frame index>}, "default": "<name>"}} '
            "or the shorthand {\"<skinKey>\": {\"<name>\": <index>}}. Entries here win over the "
            "XFL-derived labels for the same skin key."
        ),
    )
    parser.add_argument(
        "--tmp-dir",
        default=str(project_root / "tmp" / "dressup-bake-offline"),
        help="Temporary FFDec export directory. Default: tmp/dressup-bake-offline.",
    )
    parser.add_argument(
        "--asset-dir",
        default="skins",
        help="Asset directory under --output-dir for exported PNG frames. Default: skins.",
    )
    parser.add_argument(
        "--ffdec-timeout-seconds",
        type=int,
        default=120,
        help="Timeout for each FFDec subprocess. Use 0 to disable. Default: 120.",
    )
    parser.add_argument("--keep-tmp", action="store_true", help="Keep temporary FFDec exports after completion.")
    parser.add_argument("--asset-map", default="", help="Optional source-map snapshot, used by the asset workbench.")
    parser.add_argument("--skip-basic-assets", action="store_true", help="Reuse existing rig basic exports during a selected-skin bake.")
    parser.add_argument("--expressions-only", action="store_true",
                        help="Update selected face exports on an existing manifest without rebuilding unrelated catalog records.")
    parser.add_argument("--basic-assets-only", action="store_true",
                        help="Re-export only rig basic (bare body parts) from 对话框界面.swf on an existing manifest; "
                             "requires --export-assets and cannot combine with name/skip-basic/expressions-only/missing/prune/limit.")
    return parser.parse_args()


def xml_text(path: Path) -> str:
    return BARE_AMPERSAND_RE.sub("&amp;", path.read_text(encoding="utf-8-sig"))


def xml_root(path: Path) -> ET.Element:
    try:
        return ET.fromstring(xml_text(path))
    except ET.ParseError as exc:
        raise ET.ParseError(f"{path}: {exc}") from exc


def child_text(element: ET.Element, tag: str) -> str:
    child = element.find(tag)
    if child is None or child.text is None:
        return ""
    return child.text.strip()


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def iter_children_named(element: ET.Element, name: str) -> list[ET.Element]:
    return [child for child in list(element) if local_name(child.tag) == name]


def first_child_named(element: ET.Element, name: str) -> ET.Element | None:
    for child in list(element):
        if local_name(child.tag) == name:
            return child
    return None


def descendants_named(element: ET.Element, name: str) -> list[ET.Element]:
    return [node for node in element.iter() if local_name(node.tag) == name]


def genders_from_arg(value: str) -> tuple[str, ...]:
    if value == "male":
        return ("男",)
    if value == "female":
        return ("女",)
    return DEFAULT_GENDERS


def add_skin(
    skin_keys: dict[str, dict[str, Any]],
    key: str,
    use: str,
    item_name: str,
    source_file: str,
) -> None:
    if not key:
        return
    entry = skin_keys.setdefault(key, {"uses": set(), "items": set(), "sourceFiles": set()})
    entry["uses"].add(use or "<empty>")
    entry["items"].add(item_name)
    entry["sourceFiles"].add(source_file)


def derive_item_fields(use: str, dressup: str, genders: tuple[str, ...]) -> dict[str, dict[str, str]]:
    fields: dict[str, dict[str, str]] = {}
    if not dressup:
        return fields
    if use == "上装装备":
        for gender in genders:
            fields[gender] = {field: gender + dressup + field for field in BODY_FIELDS}
    elif use == "下装装备":
        for gender in genders:
            fields[gender] = {field: gender + dressup + field for field in LOWER_FIELDS}
    elif use == "手部装备":
        shared = {field: dressup + field for field in HAND_FIELDS}
        for gender in genders:
            fields[gender] = dict(shared)
    elif use == "头部装备":
        for gender in genders:
            fields[gender] = {"面具": dressup}
    elif use == "脚部装备":
        for gender in genders:
            fields[gender] = {"脚": dressup}
    elif use == "刀":
        for gender in genders:
            fields[gender] = {"刀_装扮": dressup, "刀1_装扮": dressup}
    elif use == "长枪":
        for gender in genders:
            fields[gender] = {"长枪_装扮": dressup}
    elif use == "手枪":
        for gender in genders:
            fields[gender] = {"手枪_装扮": dressup, "手枪2_装扮": dressup}
    elif use == "手雷":
        for gender in genders:
            fields[gender] = {"手雷_装扮": dressup}
    else:
        for gender in genders:
            fields[gender] = {"dressup": dressup}
    return fields


def merge_gender_fields(target: dict[str, dict[str, str]], extra: dict[str, dict[str, str]]) -> None:
    for gender, fields in extra.items():
        target.setdefault(gender, {}).update(fields)


def add_appearance_skin_keys(project_root: Path, skin_keys: dict[str, dict[str, Any]]) -> None:
    for key in DRESSUP_FACE_SKINS:
        add_skin(skin_keys, key, "脸型", key, "appearance:face")

    hairstyle_path = project_root / "data" / "items" / "hairstyle.xml"
    if not hairstyle_path.exists():
        return
    root = xml_root(hairstyle_path)
    for hair in root.findall("Hair"):
        key = child_text(hair, "Identifier")
        if not key or key == "光头":
            continue
        add_skin(skin_keys, key, "发型", key, hairstyle_path.name)


def load_appearance_map(project_root: Path) -> dict[str, Any]:
    appearance = {
        "faceById": {
            "0": "女变装-基本脸型",
            "1": "男变装-基本脸型",
        },
        "hairById": {},
    }
    hairstyle_path = project_root / "data" / "items" / "hairstyle.xml"
    if not hairstyle_path.exists():
        return appearance
    root = xml_root(hairstyle_path)
    for hair in root.findall("Hair"):
        hair_id = hair.get("id")
        key = child_text(hair, "Identifier")
        if hair_id is None or not key:
            continue
        appearance["hairById"][str(hair_id)] = key
    return appearance


def load_items(project_root: Path, genders: tuple[str, ...]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    items_dir = project_root / "data" / "items"
    items: dict[str, Any] = {}
    skin_keys: dict[str, dict[str, Any]] = {}

    for path in bake_guard.input_files(items_dir, "*.xml", include=lambda p: p.name not in IGNORED_ITEM_XML):
        root = xml_root(path)
        for item in root.findall("item"):
            name = child_text(item, "name") or f"{path.name}:{len(items)}"
            use = child_text(item, "use")
            data = item.find("data")
            if data is None:
                continue
            dressup = child_text(data, "dressup")
            fields_by_gender = derive_item_fields(use, dressup, genders)
            for gender_fields in fields_by_gender.values():
                for key in gender_fields.values():
                    add_skin(skin_keys, key, use, name, path.name)

            if use == "刀":
                for field_name, target_field in (
                    ("dressup1", "刀1_装扮"),
                    ("dressup2", "刀2_装扮"),
                    ("dressup3", "刀3_装扮"),
                ):
                    value = child_text(data, field_name)
                    if value:
                        for gender in genders:
                            fields_by_gender.setdefault(gender, {})[target_field] = value
                        add_skin(skin_keys, value, f"{use}:{field_name}", name, path.name)

            items[name] = {
                "use": use,
                "icon": child_text(item, "icon"),
                "dressup": dressup,
                "helmet": child_text(item, "helmet").lower() == "true",
                "fieldsByGender": fields_by_gender,
                "sourceFile": path.name,
            }
            # 逐件层级标记（可选，缺省即 false）：发型压面具。只透传真值，
            # 避免 manifest 为 60+ 件装备携带冗余显式 false。
            if child_text(item, "hairAbove").lower() == "true":
                items[name]["hairAbove"] = True
            # Tier data can replace the whole skin or individual blade parts.
            # Collect the effective visual closure as well as the base item;
            # runtime selection remains an AS2 instance projection.
            appearance_variants = {}
            for tier in item:
                if not (tier.tag.startswith("data_") or tier.tag == "slugForm") or not any(
                    tier.find(field) is not None for field in ("dressup", *WEAPON_DRESSUP_FIELDS)
                ):
                    continue
                effective = {
                    field: child_text(tier, field) if tier.find(field) is not None else child_text(data, field)
                    for field in ("dressup", *WEAPON_DRESSUP_FIELDS)
                }
                variant_fields = derive_item_fields(use, effective["dressup"], genders)
                if use == "刀":
                    for index, field in enumerate(WEAPON_DRESSUP_FIELDS, 1):
                        if effective[field]:
                            for gender in genders:
                                variant_fields.setdefault(gender, {})[f"刀{index}_装扮"] = effective[field]
                for fields in variant_fields.values():
                    for key in fields.values():
                        add_skin(skin_keys, key, use, name, path.name)
                appearance_variants[tier.tag] = {"fieldsByGender": variant_fields}
            if appearance_variants:
                items[name]["appearanceVariants"] = appearance_variants
    for name, virtual_item in ARENA_LEGACY_VIRTUAL_ITEMS.items():
        if name in items:
            raise ValueError(f"Arena legacy virtual item collides with canonical item: {name}")
        item = copy.deepcopy(virtual_item)
        item["sourceFile"] = "data/units/units.json#235"
        item["virtual"] = True
        item["sourceUnitId"] = 235
        items[name] = item
        for gender_fields in item["fieldsByGender"].values():
            for key in gender_fields.values():
                add_skin(skin_keys, key, item["use"], name, item["sourceFile"])
    add_appearance_skin_keys(project_root, skin_keys)
    attach_equipment_presentation(project_root, items, skin_keys, add_skin)
    return items, skin_keys


def load_asset_map(project_root: Path) -> dict[str, dict[str, Any]]:
    path = ASSET_MAP_OVERRIDE or project_root / "data" / "items" / "asset_source_map.xml"
    root = xml_root(path)
    sources: dict[str, list[dict[str, str]]] = defaultdict(list)
    for asset in root.findall("asset"):
        asset_id = (asset.get("id") or "").strip()
        if not asset_id:
            continue
        sources[asset_id].append(
            {
                "swf": asset.get("swf") or "",
                "symbolName": asset.get("symbolName") or "",
            }
        )
    result: dict[str, dict[str, Any]] = {}
    for asset_id, matches in sources.items():
        result[asset_id] = {
            "swf": matches[0]["swf"],
            "symbolName": matches[0]["symbolName"],
            "conflict": len(matches) > 1,
            "matches": matches if len(matches) > 1 else None,
        }
    for duplicate in root.findall("duplicate"):
        asset_id = (duplicate.get("id") or "").strip()
        if not asset_id:
            continue
        matches = [
            {
                "swf": source.get("swf") or "",
                "symbolName": source.get("symbolName") or "",
                "orphan": (source.get("orphan") or "").lower() == "true",
            }
            for source in duplicate.findall("source")
        ]
        live_matches = [match for match in matches if not match["orphan"]]
        if len(live_matches) != 1:
            continue
        chosen = live_matches[0]
        result[asset_id] = {
            "swf": chosen["swf"],
            "symbolName": chosen["symbolName"],
            "conflict": False,
            "resolvedDuplicate": True,
            "matches": matches,
        }
    for conflict in root.findall("conflict"):
        asset_id = (conflict.get("id") or "").strip()
        preferences = DRESSUP_CONFLICT_SOURCE_PREFERENCES.get(asset_id)
        if not preferences:
            continue
        matches = [
            {
                "swf": source.get("swf") or "",
                "symbolName": source.get("symbolName") or "",
            }
            for source in conflict.findall("source")
        ]
        chosen = None
        for expected_swf, expected_symbol in preferences:
            for match in matches:
                if match["swf"] == expected_swf and match["symbolName"] == expected_symbol:
                    chosen = match
                    break
                if match["swf"] == expected_swf and not match["symbolName"] and expected_symbol:
                    chosen = {
                        "swf": expected_swf,
                        "symbolName": expected_symbol,
                    }
                    break
            if chosen:
                break
        if chosen:
            result[asset_id] = {
                "swf": chosen["swf"],
                "symbolName": chosen["symbolName"],
                "conflict": False,
                "resolvedConflict": True,
                "matches": matches,
            }
    return result


def parse_matrix(instance: ET.Element) -> Matrix:
    matrix_wrapper = first_child_named(instance, "matrix")
    matrix_node = first_child_named(matrix_wrapper, "Matrix") if matrix_wrapper is not None else None
    if matrix_node is None:
        return IDENTITY
    return Matrix(
        a=float(matrix_node.get("a", "1")),
        b=float(matrix_node.get("b", "0")),
        c=float(matrix_node.get("c", "0")),
        d=float(matrix_node.get("d", "1")),
        tx=float(matrix_node.get("tx", "0")),
        ty=float(matrix_node.get("ty", "0")),
    )


def parse_script(instance: ET.Element) -> str:
    action = first_child_named(instance, "Actionscript")
    if action is None:
        return ""
    script = first_child_named(action, "script")
    if script is None or script.text is None:
        return ""
    return script.text


def script_without_comments(script: str) -> str:
    return LINE_COMMENT_RE.sub("", BLOCK_COMMENT_RE.sub("", script or ""))


def parse_dressup_config_calls(script: str) -> list[dict[str, str]]:
    clean = script_without_comments(script)
    var_fields = {match.group(1): match.group(2) for match in DRESSUP_CONFIG_VAR_RE.finditer(clean)}
    calls: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()
    for match in DRESSUP_CONFIG_CALL_RE.finditer(clean):
        field = match.group(2) or var_fields.get(match.group(3) or "")
        if not field:
            continue
        attach_name = match.group(4)
        reference_name = match.group(5)
        key = (field, attach_name, reference_name)
        if key in seen:
            continue
        seen.add(key)
        calls.append(
            {
                "field": field,
                "attachName": attach_name,
                "referenceName": reference_name,
            }
        )
    return calls


def parse_symbol_instance(instance: ET.Element) -> dict[str, Any]:
    script = parse_script(instance)
    return {
        "libraryItemName": instance.get("libraryItemName") or "",
        "name": instance.get("name") or "",
        "matrix": parse_matrix(instance),
        "script": script,
        "attachCalls": ATTACH_RE.findall(script),
        "dressupConfigCalls": parse_dressup_config_calls(script),
    }


def parse_symbol_frame(frame: ET.Element) -> dict[str, Any]:
    instances = []
    elements = first_child_named(frame, "elements")
    if elements is not None:
        for instance in iter_children_named(elements, "DOMSymbolInstance"):
            instances.append(parse_symbol_instance(instance))
    return {
        "index": int(frame.get("index", "0")),
        "duration": int(frame.get("duration", "1")),
        "label": frame.get("name") or "",
        "instances": instances,
    }


def parse_symbol_file(path: Path) -> dict[str, Any]:
    root = xml_root(path)
    name = root.get("name") or path.stem
    linkage_identifier = root.get("linkageIdentifier") or ""
    frames: list[dict[str, Any]] = []
    labels: dict[int, str] = {}
    layers: list[dict[str, Any]] = []
    for layer in descendants_named(root, "DOMLayer"):
        layer_frames = []
        frames_wrapper = first_child_named(layer, "frames")
        if frames_wrapper is not None:
            for frame in iter_children_named(frames_wrapper, "DOMFrame"):
                parsed_frame = parse_symbol_frame(frame)
                layer_frames.append(parsed_frame)
                if parsed_frame["label"]:
                    labels[parsed_frame["index"]] = parsed_frame["label"]
        layers.append(
            {
                "name": layer.get("name") or "",
                "frames": sorted(layer_frames, key=lambda item: item["index"]),
            }
        )
    for frame in descendants_named(root, "DOMFrame"):
        parsed_frame = parse_symbol_frame(frame)
        index = parsed_frame["index"]
        label = parsed_frame["label"]
        if label:
            labels[index] = label
        frames.append(parsed_frame)
    return {
        "name": name,
        "path": str(path),
        "linkageIdentifier": linkage_identifier,
        "labels": labels,
        "layers": layers,
        "frames": frames,
    }


def load_xfl_symbols(library_dir: Path) -> dict[str, dict[str, Any]]:
    symbols: dict[str, dict[str, Any]] = {}
    for path in bake_guard.input_files(library_dir, "**/*.xml"):
        try:
            symbol = parse_symbol_file(path)
        except ET.ParseError:
            continue
        symbols[symbol["name"]] = symbol
    return symbols


def first_instance(symbol: dict[str, Any], library_name: str | None = None, instance_name: str | None = None) -> dict[str, Any] | None:
    for frame in symbol["frames"]:
        for instance in frame["instances"]:
            if library_name is not None and instance["libraryItemName"] != library_name:
                continue
            if instance_name is not None and instance["name"] != instance_name:
                continue
            return {"frame": frame["index"], **instance}
    return None


def basic_instance(symbols: dict[str, dict[str, Any]], symbol_name: str) -> dict[str, Any] | None:
    symbol = symbols.get(symbol_name)
    if symbol is None:
        return None
    instance = first_instance(symbol, instance_name="基本款")
    if instance is None:
        return None
    basic_symbol = symbols.get(instance["libraryItemName"])
    linkage_id = basic_symbol.get("linkageIdentifier") if basic_symbol else ""
    return {
        "libraryItemName": instance["libraryItemName"],
        "linkageId": linkage_id or "",
        "matrix": instance["matrix"].to_json(),
    }


def gender_man_instances(template: dict[str, Any]) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    pending = []
    for frame in template["frames"]:
        label = frame["label"]
        for instance in frame["instances"]:
            if instance["name"] != "man":
                continue
            item = {"frame": frame["index"], **instance}
            if label in DEFAULT_GENDERS:
                result[label] = item
            else:
                pending.append(item)
    for gender, item in zip(DEFAULT_GENDERS, pending):
        result.setdefault(gender, item)
    return result


def record_holder(
    holders: list[dict[str, Any]],
    symbols: dict[str, dict[str, Any]],
    gender: str,
    symbol_name: str,
    instance: dict[str, Any],
    matrix: Matrix,
    path: list[str],
    draw_index: int = 0,
    layer_name: str = "",
    frame_index: int = 0,
) -> None:
    script = instance["script"]
    for field, attach_name in instance["attachCalls"]:
        fallback_basic = "基本款._visible = 1" in script or "基本款._visible=1" in script
        basic = basic_instance(symbols, instance["libraryItemName"]) if fallback_basic else None
        holders.append(
            {
                "gender": gender,
                "field": field,
                "attachName": attach_name,
                "hostSymbol": symbol_name,
                "hostInstanceName": instance["name"],
                "targetLibraryItemName": instance["libraryItemName"],
                "matrix": matrix.to_json(),
                "fallbackBasic": fallback_basic,
                "hideBasicOnAttach": "基本款._visible = 0" in script or "基本款._visible=0" in script,
                "syncFrameToBasic": "gotoAndStop(this.基本款._currentframe)" in script,
                "basic": basic,
                "drawIndex": draw_index,
                "layerName": layer_name,
                "sourceFrame": frame_index,
                "path": path + [symbol_name, instance["libraryItemName"]],
            }
        )


def dialogue_symbol_draw_frames(symbol: dict[str, Any]) -> list[tuple[int, dict[str, Any], dict[str, Any]]]:
    layers = symbol.get("layers") or []
    result: list[tuple[int, dict[str, Any], dict[str, Any]]] = []
    if layers:
        # XFL serializes layers top-to-bottom. Canvas draws in list order, so collect
        # bottom-to-top to preserve Flash visual stacking for dialogue holders too.
        for draw_index, layer_index in enumerate(range(len(layers) - 1, -1, -1)):
            layer = layers[layer_index]
            for frame in layer.get("frames", []):
                # The dialogue pose uses static holder symbols. Use key frame 0 plus
                # unlabeled frames; labeled expression timelines are exported later.
                if frame["index"] != 0 and frame["label"]:
                    continue
                result.append((draw_index, layer, frame))
        return result
    for draw_index, frame in enumerate(symbol.get("frames", [])):
        if frame["index"] != 0 and frame["label"]:
            continue
        result.append((draw_index, {"name": ""}, frame))
    return result


def traverse_holders(
    symbols: dict[str, dict[str, Any]],
    gender: str,
    symbol_name: str,
    parent_matrix: Matrix,
    holders: list[dict[str, Any]],
    path: list[str],
    visited: set[tuple[str, str]],
) -> None:
    visit_key = (gender, symbol_name)
    if visit_key in visited or len(path) > 32:
        return
    visited.add(visit_key)
    try:
        symbol = symbols.get(symbol_name)
        if symbol is None:
            return
        for draw_index, layer, frame in dialogue_symbol_draw_frames(symbol):
            for instance in frame["instances"]:
                matrix = multiply(parent_matrix, instance["matrix"])
                if instance["attachCalls"]:
                    record_holder(
                        holders,
                        symbols,
                        gender,
                        symbol_name,
                        instance,
                        matrix,
                        path,
                        draw_index,
                        layer.get("name") or "",
                        frame.get("index", 0),
                    )
                child_name = instance["libraryItemName"]
                if child_name in symbols:
                    traverse_holders(symbols, gender, child_name, matrix, holders, path + [symbol_name], visited)
    finally:
        visited.remove(visit_key)


def build_dialogue_rig(project_root: Path) -> dict[str, Any]:
    library_dir = project_root / "flashswf" / "UI" / "对话框界面" / "LIBRARY"
    symbols = load_xfl_symbols(library_dir)
    portrait = symbols.get("对话框肖像")
    template = symbols.get("对话框UI/对话-主角模板")
    if portrait is None or template is None:
        return {"error": "missing_dialogue_portrait_symbols"}

    portrait_instance = first_instance(portrait, library_name="对话框UI/对话-主角模板")
    man_instances = gender_man_instances(template)
    genders: dict[str, Any] = {}
    for gender, man in man_instances.items():
        base_matrix = man["matrix"]
        if portrait_instance is not None:
            base_matrix = multiply(portrait_instance["matrix"], base_matrix)
        holders: list[dict[str, Any]] = []
        traverse_holders(
            symbols,
            gender,
            man["libraryItemName"],
            base_matrix,
            holders,
            [],
            set(),
        )
        genders[gender] = {
            "frame": man["frame"],
            "manSymbol": man["libraryItemName"],
            "matrix": base_matrix.to_json(),
            "holders": holders,
        }

    return {
        "source": "flashswf/UI/对话框界面/对话框界面.xfl",
        "portraitSymbol": "对话框肖像",
        "templateSymbol": "对话框UI/对话-主角模板",
        "portraitTemplateMatrix": portrait_instance["matrix"].to_json() if portrait_instance else IDENTITY.to_json(),
        "genders": genders,
    }


BATTLE_BASIC_FALLBACK_FIELDS = set(BODY_FIELDS + LOWER_FIELDS + HAND_FIELDS + ("脚", "脸型"))


def symbol_label_index(symbol: dict[str, Any], label: str) -> int | None:
    for index, value in symbol.get("labels", {}).items():
        if value == label:
            return index
    return None


def default_battle_child_frame(symbol: dict[str, Any], gender: str = "男") -> int:
    # 男女共用 主角-男 外层模板，但子符号（如 空手待机）内部按性别分流。
    # 遍历时按 gender 取对应站姿标签；无性别标签的子符号仍回落到 空闲/站立。
    gender_labels = BATTLE_STANCE_LABELS.get(gender, BATTLE_STANCE_LABELS["男"])
    for label in gender_labels + BATTLE_RIG_DEFAULT_CHILD_LABELS:
        index = symbol_label_index(symbol, label)
        if index is not None:
            return index
    return 0


def active_layer_frame(layer: dict[str, Any], frame_index: int) -> dict[str, Any] | None:
    active = None
    for frame in layer.get("frames", []):
        index = int(frame.get("index", 0))
        duration = max(1, int(frame.get("duration", 1)))
        if index <= frame_index < index + duration:
            active = frame
            break
        if index <= frame_index:
            active = frame
    return active


def active_symbol_frames(symbol: dict[str, Any], frame_index: int) -> list[tuple[int, dict[str, Any], dict[str, Any]]]:
    layers = symbol.get("layers") or []
    result: list[tuple[int, dict[str, Any], dict[str, Any]]] = []
    # XFL serializes layers top-to-bottom. Canvas draws in list order, so collect
    # bottom-to-top to preserve Flash visual stacking.
    for draw_index, layer_index in enumerate(range(len(layers) - 1, -1, -1)):
        layer = layers[layer_index]
        frame = active_layer_frame(layer, frame_index)
        if frame is not None:
            result.append((draw_index, layer, frame))
    return result


def battle_holder_uses_basic(field: str, symbols: dict[str, dict[str, Any]], instance: dict[str, Any]) -> bool:
    return field in BATTLE_BASIC_FALLBACK_FIELDS and basic_instance(symbols, instance["libraryItemName"]) is not None


def record_battle_holder(
    holders: list[dict[str, Any]],
    symbols: dict[str, dict[str, Any]],
    gender: str,
    state_label: str,
    symbol_name: str,
    instance: dict[str, Any],
    matrix: Matrix,
    path: list[str],
    draw_index: int,
    layer_name: str,
    frame_index: int,
) -> None:
    script = instance["script"]
    for call in instance.get("dressupConfigCalls", []):
        field = call["field"]
        fallback_basic = battle_holder_uses_basic(field, symbols, instance)
        holders.append(
            {
                "gender": gender,
                "rig": "battle",
                "stateLabel": state_label,
                "field": field,
                "attachName": call["attachName"],
                "referenceName": call["referenceName"],
                "hostSymbol": symbol_name,
                "hostInstanceName": instance["name"],
                "targetLibraryItemName": instance["libraryItemName"],
                "matrix": matrix.to_json(),
                "fallbackBasic": fallback_basic,
                "hideBasicOnAttach": "基本款._visible = 0" in script or "基本款._visible=0" in script or "基本款._visible = false" in script,
                "syncFrameToBasic": "gotoAndStop(this.基本款._currentframe)" in script,
                "basic": basic_instance(symbols, instance["libraryItemName"]) if fallback_basic else None,
                "drawIndex": draw_index,
                "layerName": layer_name,
                "sourceFrame": frame_index,
                "path": path + [symbol_name, instance["libraryItemName"]],
            }
        )


def traverse_battle_holders(
    symbols: dict[str, dict[str, Any]],
    gender: str,
    state_label: str,
    symbol_name: str,
    frame_index: int,
    parent_matrix: Matrix,
    holders: list[dict[str, Any]],
    path: list[str],
    stack: set[tuple[str, int]],
) -> None:
    visit_key = (symbol_name, frame_index)
    if visit_key in stack or len(path) > 48:
        return
    symbol = symbols.get(symbol_name)
    if symbol is None:
        return
    stack.add(visit_key)
    for draw_index, layer, frame in active_symbol_frames(symbol, frame_index):
        for instance in frame.get("instances", []):
            matrix = multiply(parent_matrix, instance["matrix"])
            if instance.get("dressupConfigCalls"):
                record_battle_holder(
                    holders,
                    symbols,
                    gender,
                    state_label,
                    symbol_name,
                    instance,
                    matrix,
                    path,
                    draw_index,
                    layer.get("name") or "",
                    frame.get("index", frame_index),
                )
            child_name = instance["libraryItemName"]
            child = symbols.get(child_name)
            if child is not None:
                traverse_battle_holders(
                    symbols,
                    gender,
                    state_label,
                    child_name,
                    default_battle_child_frame(child, gender),
                    matrix,
                    holders,
                    path + [f"{symbol_name}@{frame_index}"],
                    stack,
                )
    stack.remove(visit_key)


def male_to_female_linkage(linkage: Any) -> Any:
    # 镜像 AS2 femaleFallbacks：男变装-裸体* / 男变装-基本脸型 → 女变装-*。
    # libraryItemName 可能带库路径前缀（如 sprite/男变装-裸体上臂），故按 男变装- token
    # 子串替换，而非仅匹配开头。
    if isinstance(linkage, str) and "男变装-" in linkage:
        return linkage.replace("男变装-", "女变装-")
    return linkage


def apply_female_battle_fallbacks(holder: dict[str, Any]) -> None:
    # P1#5: deepcopy 出来的 女 桶占位器仍指向 男 基本款（裸体*）与男脸型。按
    # BATTLE_FEMALE_FALLBACKS（= AS2 femaleFallbacks 真相）把 基本款连接与脸型换成
    # 女变装-*，使 女 角色不再显示男性素材。
    basic = holder.get("basic")
    if not isinstance(basic, dict):
        return
    basic["libraryItemName"] = male_to_female_linkage(basic.get("libraryItemName"))
    basic["linkageId"] = male_to_female_linkage(basic.get("linkageId"))


def audit_battle_holder_sides(state_label: str, holders: list[dict[str, Any]]) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    for holder in holders:
        field = holder.get("field") or ""
        if field not in BATTLE_SIDE_SPECIFIC_FIELDS:
            continue
        reference_name = holder.get("referenceName") or ""
        basic_linkage = ((holder.get("basic") or {}).get("linkageId") or "")
        basic_field = next(
            (candidate for candidate in BATTLE_SIDE_SPECIFIC_FIELDS if candidate in basic_linkage),
            "",
        )
        expected_reference = f"{field}_引用"
        if reference_name == expected_reference and (not basic_field or basic_field == field):
            continue
        errors.append(
            {
                "stateLabel": state_label,
                "error": "holder_side_mismatch",
                "field": field,
                "referenceName": reference_name,
                "expectedReferenceName": expected_reference,
                "basicLinkageId": basic_linkage,
                "basicField": basic_field,
                "hostSymbol": holder.get("hostSymbol") or "",
            }
        )
    return errors

# 头部三件套的视觉层叠：面具必须在发型之下（发盖面具颅顶）。
# XFL clipEvent 脚本的 attach 顺序（脸型→发型→面具）只是 attach 次序，
# 而游戏内实际视觉是面具在下——若按遍历顺序画成「面具压发型」，全颅面具
#（如 骷髅面具）会把发型整个遮住渲染成光头（竞技场/战队/角色构筑等所有
# battle rig 消费方同受影响）。
BATTLE_HEAD_FIELD_DRAW_ORDER = {"脸型": 0, "面具": 1, "发型": 2}


def reorder_battle_head_holders_for_draw(holders: list[dict[str, Any]]) -> None:
    """稳定重排：仅约束 脸型/面具/发型 三个 field 的相对顺序，其余 holder 原位不动。"""
    head_positions = [
        index
        for index, holder in enumerate(holders)
        if holder.get("field") in BATTLE_HEAD_FIELD_DRAW_ORDER
    ]
    if len(head_positions) <= 1:
        return
    ordered = sorted(
        (holders[index] for index in head_positions),
        key=lambda holder: BATTLE_HEAD_FIELD_DRAW_ORDER[holder["field"]],
    )
    for index, holder in zip(head_positions, ordered):
        holders[index] = holder



def build_battle_rig(project_root: Path) -> dict[str, Any]:
    library_dir = project_root / "flashswf" / "arts" / "things0" / "LIBRARY"
    symbols = load_xfl_symbols(library_dir)
    template = symbols.get("主角-男")
    if template is None:
        return {"error": "missing_battle_player_template"}

    audit_errors: list[dict[str, Any]] = []
    genders: dict[str, Any] = {}
    # 男女各自遍历：外层模板同为 主角-男，子符号按 gender 落到 站立-男 / 站立-女。
    # #333：原先只遍历 男 几何再 deepcopy 给 女，女角色因此沿用 男 站姿分件变换，
    # 建角预览出现右肩连接错位（局内播 站立-女 正常）。
    for gender in DEFAULT_GENDERS:
        states: dict[str, Any] = {}
        for state_label in BATTLE_RIG_STATES:
            frame_index = symbol_label_index(template, state_label)
            if frame_index is None:
                audit_errors.append(
                    {"gender": gender, "stateLabel": state_label, "error": "missing_state_label"}
                )
                continue
            holders: list[dict[str, Any]] = []
            traverse_battle_holders(
                symbols,
                gender,
                state_label,
                "主角-男",
                frame_index,
                IDENTITY,
                holders,
                [],
                set(),
            )
            fields = Counter(holder["field"] for holder in holders)
            required = BATTLE_RIG_REQUIRED_FIELDS.get(state_label, ())
            missing_required = [field for field in required if fields.get(field, 0) <= 0]
            if missing_required:
                audit_errors.append(
                    {
                        "gender": gender,
                        "stateLabel": state_label,
                        "error": "missing_required_fields",
                        "fields": missing_required,
                    }
                )
            for error in audit_battle_holder_sides(state_label, holders):
                error.setdefault("gender", gender)
                audit_errors.append(error)
            reorder_battle_head_holders_for_draw(holders)
            for holder in holders:
                holder["gender"] = gender
                if gender == "女":
                    apply_female_battle_fallbacks(holder)
            states[state_label] = {
                "frame": frame_index,
                "templateSymbol": "主角-男",
                "matrix": IDENTITY.to_json(),
                "holders": holders,
                "fieldCounts": dict(sorted(fields.items())),
                "missingRequiredFields": missing_required,
            }
        genders[gender] = {
            "templateSymbol": "主角-男",
            "states": states,
        }

    result = {
        "source": "flashswf/arts/things0/LIBRARY/主角-男.xml",
        "templateSymbol": "主角-男",
        "defaultState": "空手站立",
        "states": list(BATTLE_RIG_STATES),
        "genders": genders,
        "femaleFallbacks": dict(BATTLE_FEMALE_FALLBACKS),
    }
    if audit_errors:
        result["auditErrors"] = audit_errors
    return result


def compat_alias_for_key(key: str, assets: dict[str, dict[str, Any]]) -> dict[str, str] | None:
    manual_alias = COMPAT_DRESSUP_ALIASES.get(key)
    if manual_alias:
        source_key = manual_alias.get("sourceKey") or ""
        if source_key in assets:
            return {
                "sourceKey": source_key,
                "mode": "manual",
                "reason": manual_alias.get("reason") or "manual_compat_alias",
            }
        return None

    # 不自动借用异性身体/肢体。Flash attachMovie 找不到精确 linkage 时会让 holder
    # 回退当前性别的基本款；把异性素材标成 covered 会绕过该语义，直接画出错误体型。
    # 经人工确认可共用的个案仍必须写入 COMPAT_DRESSUP_ALIASES，并留下明确 reason。
    return None


def compat_alias_asset(source_asset: dict[str, Any], alias: dict[str, str]) -> dict[str, Any]:
    asset = copy.deepcopy(source_asset)
    asset["compatAliasSourceKey"] = alias["sourceKey"]
    asset["compatAliasMode"] = alias["mode"]
    asset["compatAliasReason"] = alias["reason"]
    return asset


def finalize_skin_keys(skin_keys: dict[str, dict[str, Any]], assets: dict[str, dict[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key in sorted(skin_keys):
        entry = skin_keys[key]
        asset = assets.get(key)
        compat_alias = None
        if asset is None:
            compat_alias = compat_alias_for_key(key, assets)
            if compat_alias is not None:
                asset = compat_alias_asset(assets[compat_alias["sourceKey"]], compat_alias)
        result[key] = {
            "covered": asset is not None,
            "asset": asset,
            "uses": sorted(entry["uses"]),
            "items": sorted(entry["items"]),
            "sourceFiles": sorted(entry["sourceFiles"]),
        }
        if compat_alias is not None:
            result[key]["compatAlias"] = compat_alias
    return result


def load_asset_source_index(project_root: Path) -> dict[str, list[dict[str, Any]]]:
    path = ASSET_MAP_OVERRIDE or project_root / "data" / "items" / "asset_source_map.xml"
    root = xml_root(path)
    index: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for tag in ("asset", "conflict", "duplicate"):
        for node in root.findall(tag):
            asset_id = (node.get("id") or "").strip()
            if not asset_id:
                continue
            if tag == "asset":
                index[asset_id].append(
                    {
                        "kind": "asset",
                        "swf": node.get("swf") or "",
                        "symbolName": node.get("symbolName") or "",
                        "orphan": (node.get("orphan") or "").lower() == "true",
                    }
                )
                continue
            for source in node.findall("source"):
                index[asset_id].append(
                    {
                        "kind": tag,
                        "swf": source.get("swf") or "",
                        "symbolName": source.get("symbolName") or "",
                        "orphan": (source.get("orphan") or "").lower() == "true",
                    }
                )
    return dict(index)


def scan_exact_missing_xml(project_root: Path, missing_keys: set[str]) -> dict[str, list[dict[str, Any]]]:
    matches: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if not missing_keys:
        return {}
    flash_root = project_root / "flashswf"
    for xml_file in bake_guard.input_files(flash_root, "**/*.xml", include=lambda p: p.stem in missing_keys):
        asset_id = xml_file.stem
        try:
            header = xml_file.read_text(encoding="utf-8", errors="ignore")[:3000]
        except OSError:
            continue
        linkage_match = LINKAGE_IDENTIFIER_RE.search(header)
        symbol_match = DOM_SYMBOL_NAME_RE.search(header)
        matches[asset_id].append(
            {
                "path": str(xml_file.relative_to(project_root)).replace("\\", "/"),
                "linkageExportForAS": 'linkageExportForAS="true"' in header,
                "linkageIdentifier": linkage_match.group(1) if linkage_match else "",
                "symbolName": symbol_match.group(1) if symbol_match else "",
            }
        )
    return dict(matches)


def opposite_gender_key(key: str) -> str:
    if key.startswith("男变装-"):
        return "女变装-" + key[len("男变装-") :]
    if key.startswith("女变装-"):
        return "男变装-" + key[len("女变装-") :]
    return ""


def strip_item_suffix(value: Any) -> str:
    if value is None:
        return ""
    return str(value).split("#", 1)[0].strip()


def load_merc_item_usage(project_root: Path) -> dict[str, list[dict[str, Any]]]:
    path = bake_guard.track_file(project_root / "data" / "merc" / "mercenaries.json")
    if not path.exists():
        return {}
    try:
        mercenaries = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError):
        return {}

    usage: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for merc in mercenaries:
        equipment = merc.get("equipment") or {}
        for slot, raw_item in equipment.items():
            item_name = strip_item_suffix(raw_item)
            if not item_name:
                continue
            usage[item_name].append(
                {
                    "id": merc.get("id"),
                    "name": merc.get("name"),
                    "level": merc.get("level"),
                    "gender": merc.get("gender"),
                    "slot": slot,
                }
            )
    return dict(usage)


def missing_skin_references(
    key: str,
    items: dict[str, Any],
    merc_item_usage: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    references: list[dict[str, Any]] = []
    for item_name, item in sorted(items.items()):
        matching_fields: list[dict[str, str]] = []
        for gender, fields in (item.get("fieldsByGender") or {}).items():
            for field, skin_key in fields.items():
                if skin_key == key:
                    matching_fields.append({"gender": gender, "field": field})
        if item.get("dressup") == key:
            matching_fields.append({"gender": "<dressup>", "field": "dressup"})
        if not matching_fields:
            continue

        merc_uses = merc_item_usage.get(item_name, [])
        references.append(
            {
                "item": item_name,
                "use": item.get("use") or "",
                "sourceFile": item.get("sourceFile") or "",
                "fields": matching_fields,
                "mercUsageCount": len(merc_uses),
                "mercUsageSamples": merc_uses[:5],
            }
        )
    return references


def audit_missing_sources(
    project_root: Path,
    missing: dict[str, Any],
    assets: dict[str, dict[str, Any]],
    items: dict[str, Any],
) -> dict[str, Any]:
    missing_keys = set(missing)
    source_index = load_asset_source_index(project_root)
    exact_xml = scan_exact_missing_xml(project_root, missing_keys)
    merc_item_usage = load_merc_item_usage(project_root)
    by_reason: Counter[str] = Counter()
    entries: dict[str, dict[str, Any]] = {}
    samples: dict[str, list[dict[str, Any]]] = defaultdict(list)
    actionable_reasons = {
        "unresolved_asset_source_map_entry",
        "exact_exported_linkage_not_in_asset_map",
    }
    actionable: list[str] = []

    for key in sorted(missing_keys):
        source_entries = source_index.get(key, [])
        xml_entries = exact_xml.get(key, [])
        opposite_key = opposite_gender_key(key)
        opposite_asset = assets.get(opposite_key) if opposite_key else None
        has_exact_exported_linkage = any(
            item.get("linkageExportForAS") and item.get("linkageIdentifier") == key for item in xml_entries
        )
        has_exported_mismatch = any(
            item.get("linkageExportForAS") and item.get("linkageIdentifier") != key for item in xml_entries
        )
        if source_entries:
            reason = "unresolved_asset_source_map_entry"
        elif has_exact_exported_linkage:
            reason = "exact_exported_linkage_not_in_asset_map"
        elif has_exported_mismatch:
            reason = "exact_xml_linkage_mismatch"
        elif xml_entries:
            reason = "exact_xml_without_as_linkage"
        elif opposite_asset:
            reason = "opposite_gender_only"
        else:
            reason = "no_matching_source"
        by_reason[reason] += 1
        entry: dict[str, Any] = {
            "reason": reason,
        }
        references = missing_skin_references(key, items, merc_item_usage)
        if references:
            entry["references"] = references
        if source_entries:
            entry["assetSourceMapEntries"] = source_entries[:5]
        if xml_entries:
            entry["exactXmlMatches"] = xml_entries[:5]
        if opposite_asset:
            entry["oppositeGenderAsset"] = {
                "key": opposite_key,
                "swf": opposite_asset.get("swf") or "",
                "symbolName": opposite_asset.get("symbolName") or "",
            }
        entries[key] = entry
        if reason in actionable_reasons:
            actionable.append(key)
        if len(samples[reason]) < 8:
            sample = {"skinKey": key}
            sample.update({item_key: item_value for item_key, item_value in entry.items() if item_key != "references"})
            samples[reason].append(sample)

    return {
        "byReason": dict(sorted(by_reason.items())),
        "actionableSkinKeys": actionable,
        "samples": dict(sorted(samples.items())),
        "entries": entries,
    }


def audit_compat_aliases(
    project_root: Path,
    skin_keys: dict[str, Any],
    items: dict[str, Any],
) -> dict[str, Any]:
    merc_item_usage = load_merc_item_usage(project_root)
    by_reason: Counter[str] = Counter()
    by_mode: Counter[str] = Counter()
    entries: dict[str, dict[str, Any]] = {}
    samples: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for key, entry in sorted(skin_keys.items()):
        alias = entry.get("compatAlias")
        if not alias:
            continue
        reason = alias.get("reason") or "compat_alias"
        mode = alias.get("mode") or "manual"
        by_reason[reason] += 1
        by_mode[mode] += 1
        asset = entry.get("asset") or {}
        audit_entry = {
            "sourceKey": alias.get("sourceKey") or "",
            "mode": mode,
            "reason": reason,
            "asset": {
                "swf": asset.get("swf") or "",
                "symbolName": asset.get("symbolName") or "",
            },
        }
        references = missing_skin_references(key, items, merc_item_usage)
        if references:
            audit_entry["references"] = references
        entries[key] = audit_entry
        if len(samples[reason]) < 8:
            samples[reason].append({"skinKey": key, **audit_entry})

    return {
        "byMode": dict(sorted(by_mode.items())),
        "byReason": dict(sorted(by_reason.items())),
        "samples": dict(sorted(samples.items())),
        "entries": entries,
    }


def build_manifest(project_root: Path, genders: tuple[str, ...]) -> tuple[dict[str, Any], dict[str, Any]]:
    items, skin_keys_raw = load_items(project_root, genders)
    assets = load_asset_map(project_root)
    skin_keys = finalize_skin_keys(skin_keys_raw, assets)
    missing = {key: value for key, value in skin_keys.items() if not value["covered"]}
    covered = {key: value for key, value in skin_keys.items() if value["covered"]}
    compat_aliases = {key: value for key, value in skin_keys.items() if value.get("compatAlias")}
    # P1#6: 别名兜底的 covered 不等于真实导出覆盖。区分「靠别名才 covered」与
    # 「自身有 asset 的 covered」，避免报告把覆盖率高估。
    alias_covered = {key: value for key, value in covered.items() if value.get("compatAlias")}
    rig = build_dialogue_rig(project_root)
    battle_rig = build_battle_rig(project_root)
    manifest = {
        "schema": "cf7-dressup-manifest-v1",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "genders": list(genders),
        "appearance": load_appearance_map(project_root),
        # P1#6: 女性裸体兜底元数据（field → 女变装-裸体连接），镜像 AS2
        # DressupReferenceManager.femaleFallbacks，供 web 渲染器对齐 AS2、避免显示男性素材。
        "femaleFallbacks": {
            "source": "AS2:DressupReferenceManager.femaleFallbacks",
            "byField": dict(BATTLE_FEMALE_FALLBACKS),
        },
        "items": items,
        "skinKeys": skin_keys,
        "rig": rig,
        "rigs": {
            "dialogue": rig,
            "battle": battle_rig,
        },
    }
    report = {
        "schema": "cf7-dressup-report-v1",
        "counts": {
            "items": len(items),
            "skinKeys": len(skin_keys),
            "coveredSkinKeys": len(skin_keys) - len(missing),
            # P1#6: 别名兜底诚实化——别名 covered 的 key 数，及剔除别名后的真实覆盖数。
            "aliasCoveredSkinKeys": len(alias_covered),
            "coveredExcludingAliasSkinKeys": (len(skin_keys) - len(missing)) - len(alias_covered),
            "missingSkinKeys": len(missing),
            "holdersMale": len(rig.get("genders", {}).get("男", {}).get("holders", [])),
            "holdersFemale": len(rig.get("genders", {}).get("女", {}).get("holders", [])),
            "battleStates": len(battle_rig.get("states", [])),
            "battleAuditErrors": len(battle_rig.get("auditErrors", [])),
            "compatAliasSkinKeys": len(compat_aliases),
            "manualCompatAliasSkinKeys": sum(
                1 for entry in compat_aliases.values() if (entry.get("compatAlias") or {}).get("mode") == "manual"
            ),
            "autoOppositeGenderCompatAliasSkinKeys": sum(
                1
                for entry in compat_aliases.values()
                if (entry.get("compatAlias") or {}).get("mode") == "auto_opposite_gender"
            ),
        },
        "missingSummary": summarize_missing_skin_keys(missing),
        "missingSourceAudit": audit_missing_sources(project_root, missing, assets, items),
        "compatAliasAudit": audit_compat_aliases(project_root, skin_keys, items),
        "missingSkinKeys": missing,
        "battleRig": {
            "source": battle_rig.get("source"),
            "auditErrors": battle_rig.get("auditErrors", []),
            "states": {
                state_label: {
                    "holdersMale": len(
                        battle_rig.get("genders", {})
                        .get("男", {})
                        .get("states", {})
                        .get(state_label, {})
                        .get("holders", [])
                    ),
                    "fieldCounts": (
                        battle_rig.get("genders", {})
                        .get("男", {})
                        .get("states", {})
                        .get(state_label, {})
                        .get("fieldCounts", {})
                    ),
                    "missingRequiredFields": (
                        battle_rig.get("genders", {})
                        .get("男", {})
                        .get("states", {})
                        .get(state_label, {})
                        .get("missingRequiredFields", [])
                    ),
                }
                for state_label in BATTLE_RIG_STATES
            },
        },
    }
    return manifest, report


def summarize_missing_skin_keys(missing: dict[str, Any]) -> dict[str, Any]:
    by_use: Counter[str] = Counter()
    by_prefix: Counter[str] = Counter()
    prefixes = ("男变装-", "女变装-", "刀-", "枪-长枪-", "枪-手枪-", "手雷-", "发型-")
    for key, entry in missing.items():
        uses = entry.get("uses") or ["<unknown>"]
        for use in uses:
            by_use[str(use)] += 1
        prefix = "<other>"
        for candidate in prefixes:
            if key.startswith(candidate):
                prefix = candidate
                break
        by_prefix[prefix] += 1
    return {
        "byUse": dict(sorted(by_use.items())),
        "byPrefix": dict(sorted(by_prefix.items())),
    }


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def safe_key(value: str) -> str:
    return f"{zlib.crc32(value.encode('utf-8')) & 0xFFFFFFFF:08x}"


def resolve_path(path_text: str, project_root: Path) -> Path:
    path = Path(path_text)
    if path.is_absolute():
        return path
    return project_root / path


def is_relative_to(path: Path, parent: Path) -> bool:
    try:
        path.relative_to(parent)
    except ValueError:
        return False
    return True


def validate_tmp_dir(tmp_dir: Path, project_root: Path) -> None:
    resolved_tmp = tmp_dir.resolve()
    allowed_parent = (project_root / "tmp").resolve()
    if not is_relative_to(resolved_tmp, allowed_parent):
        raise SystemExit(f"--tmp-dir must stay under {allowed_parent}")
    if resolved_tmp == allowed_parent or resolved_tmp == project_root.resolve():
        raise SystemExit("--tmp-dir must name a dedicated subdirectory under tmp/.")


def find_java_runtime() -> str:
    """与 tools/audit-main-legacy-ui-reachability.js 同一套 java 探测：
    JAVA_HOME → PATH → Adobe Flash CS6 捆绑 JRE。FFDec 需要 Java 8+。"""
    candidates: list[str] = []
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        candidates.append(os.path.join(java_home, "bin", "java.exe"))
        candidates.append(os.path.join(java_home, "bin", "java"))
    candidates.append("java")
    candidates.append(os.path.join(
        os.environ.get("ProgramFiles(x86)") or r"C:\Program Files (x86)",
        "Common Files", "Adobe", "Adobe Flash CS6", "jre", "bin", "java.exe"))
    for candidate in candidates:
        try:
            probe = subprocess.run(
                [candidate, "-version"],
                capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.SubprocessError):
            continue
        if probe.returncode != 0:
            continue
        text = (probe.stdout or "") + (probe.stderr or "")
        match = re.search(r'version "(?:1\.)?(\d+)', text)
        if match and int(match.group(1)) >= 8:
            return candidate
    return ""


def ffdec_argv(ffdec: Path) -> list[str]:
    """FFDec 命令前缀。ffdec-cli.exe 的 Launch4j 壳只认注册表 JRE；
    指向 .jar 时改走 java -jar，可用 JAVA_HOME 或本仓 tmp/jre* 的运行时。"""
    if str(ffdec).lower().endswith(".jar"):
        java = find_java_runtime()
        if not java:
            raise SystemExit("FFDec jar 需要 Java 运行时（JAVA_HOME 或 PATH 可用 java）。")
        return [java, "-jar", str(ffdec)]
    return [str(ffdec)]


def run_command(
    args: list[str],
    cwd: Path,
    timeout_seconds: int | None = None,
) -> subprocess.CompletedProcess[str]:
    timeout = timeout_seconds if timeout_seconds and timeout_seconds > 0 else None
    try:
        return subprocess.run(
            args,
            cwd=str(cwd),
            text=True,
            encoding="utf-8",
            errors="replace",
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        output = exc.stdout if isinstance(exc.stdout, str) else ""
        return subprocess.CompletedProcess(args, 124, output + f"\n[timeout after {timeout_seconds}s]")


def remove_tree(path: Path, *, required: bool = True) -> None:
    if not path.exists():
        return
    target = long_path(path)
    last_error: OSError | None = None
    for _attempt in range(3):
        try:
            shutil.rmtree(target)
            return
        except OSError as exc:
            last_error = exc
            time.sleep(0.2)
    if required and last_error is not None:
        raise last_error
    shutil.rmtree(target, ignore_errors=True)


def long_path(path: Path) -> str:
    text = str(path.resolve())
    if os.name != "nt" or text.startswith("\\\\?\\"):
        return text
    if text.startswith("\\\\"):
        return "\\\\?\\UNC\\" + text[2:]
    return "\\\\?\\" + text


def load_symbol_class(
    ffdec: Path, project_root: Path, tmp_dir: Path, swf_rel: str, timeout_seconds: int | None = None
) -> tuple[dict[str, int], dict[str, Any] | None]:
    swf_path = project_root / swf_rel
    if not swf_path.exists():
        return {}, {"swf": swf_rel, "error": "missing_swf"}

    out_dir = tmp_dir / "symbols" / safe_key(swf_rel)
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    result = run_command([*ffdec_argv(ffdec), "-export", "symbolClass", str(out_dir), str(swf_path)], project_root, timeout_seconds)
    if result.returncode != 0:
        return {}, {
            "swf": swf_rel,
            "error": "symbolClass_failed",
            "exitCode": result.returncode,
            "outputTail": result.stdout[-2000:],
        }
    csv_path = out_dir / "symbols.csv"
    if not csv_path.exists():
        return {}, {"swf": swf_rel, "error": "symbols_csv_missing"}
    mapping: dict[str, int] = {}
    for raw in csv_path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        line = raw.strip()
        if not line or ";" not in line:
            continue
        char_id_text, linkage_id = line.split(";", 1)
        try:
            mapping[linkage_id] = int(char_id_text)
        except ValueError:
            continue
    return mapping, None


def raw_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw" / safe_key(swf_rel)


def raw_svg_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw-svg" / safe_key(swf_rel)


def raw_script_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw-script" / safe_key(swf_rel)


def raw_xml_export_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "raw-xml" / safe_key(swf_rel) / "swf.xml"


def raw_layer_base_xml_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "layer-base" / safe_key(swf_rel) / "swf.xml"


def raw_layer_base_swf_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "layer-base" / safe_key(swf_rel) / "base.swf"


def raw_layer_base_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "layer-base-png" / safe_key(swf_rel)


def raw_layer_base_svg_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "layer-base-svg" / safe_key(swf_rel)


def raw_conditional_base_xml_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "conditional-base" / safe_key(swf_rel) / "swf.xml"


def raw_conditional_base_swf_path(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "conditional-base" / safe_key(swf_rel) / "base.swf"


def raw_conditional_base_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "conditional-base-png" / safe_key(swf_rel)


def raw_conditional_base_svg_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "conditional-base-svg" / safe_key(swf_rel)


def raw_nested_layer_export_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "nested-layer-png" / safe_key(swf_rel)


def raw_nested_layer_svg_dir(tmp_dir: Path, swf_rel: str) -> Path:
    return tmp_dir / "nested-layer-svg" / safe_key(swf_rel)


def export_sprites(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    return export_sprites_from_swf(
        ffdec,
        project_root,
        project_root / swf_rel,
        raw_export_dir(tmp_dir, swf_rel),
        swf_rel,
        character_ids,
        zoom,
        timeout_seconds,
    )


def export_sprites_from_swf(
    ffdec: Path,
    project_root: Path,
    swf_path: Path,
    out_dir: Path,
    swf_label: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if not character_ids:
        return None, None
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    unique_ids = sorted(set(character_ids))
    select_id = ",".join(str(i) for i in unique_ids)
    result = run_command(
        [
            *ffdec_argv(ffdec),
            "-zoom",
            str(zoom),
            "-format",
            "sprite:png",
            "-selectid",
            select_id,
            "-export",
            "sprite",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None, None

    failed: list[dict[str, Any]] = []
    recovered = 0
    for character_id in unique_ids:
        retry = run_command(
            [
                *ffdec_argv(ffdec),
                "-zoom",
                str(zoom),
                "-format",
                "sprite:png",
                "-selectid",
                str(character_id),
                "-export",
                "sprite",
                str(out_dir),
                str(swf_path),
            ],
            project_root,
            timeout_seconds,
        )
        if retry.returncode == 0:
            recovered += 1
        else:
            failed.append(
                {
                    "characterId": character_id,
                    "exitCode": retry.returncode,
                    "outputTail": retry.stdout[-1200:],
                }
            )

    fallback = {
        "swf": swf_label,
        "batchExitCode": result.returncode,
        "requested": len(unique_ids),
        "recovered": recovered,
        "failed": len(failed),
    }
    if failed:
        fallback["failedCharacterIds"] = [item["characterId"] for item in failed]
        fallback["failedSamples"] = failed[:5]
        return {
            "swf": swf_label,
            "error": "sprite_export_partial_failed",
            "batchExitCode": result.returncode,
            "requested": len(unique_ids),
            "recovered": recovered,
            "failed": len(failed),
            "failedCharacterIds": fallback["failedCharacterIds"],
            "outputTail": result.stdout[-2000:],
        }, fallback
    return None, fallback


def export_swf_xml(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    timeout_seconds: int | None = None,
) -> tuple[Path | None, dict[str, Any] | None]:
    swf_path = project_root / swf_rel
    xml_path = raw_xml_export_path(tmp_dir, swf_rel)
    xml_path.parent.mkdir(parents=True, exist_ok=True)
    if xml_path.exists():
        xml_path.unlink()
    result = run_command([*ffdec_argv(ffdec), "-swf2xml", str(swf_path), str(xml_path)], project_root, timeout_seconds)
    if result.returncode == 0 and xml_path.exists():
        return xml_path, None
    error = "swf_xml_timeout" if result.returncode == 124 else "swf_xml_export_failed"
    return None, {
        "swf": swf_rel,
        "error": error,
        "exitCode": result.returncode,
        "outputTail": result.stdout[-2000:],
    }


def xml2swf(
    ffdec: Path,
    project_root: Path,
    xml_path: Path,
    swf_path: Path,
    swf_rel: str,
    timeout_seconds: int | None = None,
) -> dict[str, Any] | None:
    swf_path.parent.mkdir(parents=True, exist_ok=True)
    if swf_path.exists():
        swf_path.unlink()
    result = run_command([*ffdec_argv(ffdec), "-xml2swf", str(xml_path), str(swf_path)], project_root, timeout_seconds)
    if result.returncode == 0 and swf_path.exists():
        return None
    return {
        "swf": swf_rel,
        "error": "xml2swf_failed",
        "exitCode": result.returncode,
        "outputTail": result.stdout[-2000:],
    }


def export_scripts(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    timeout_seconds: int | None = None,
) -> dict[str, Any] | None:
    swf_path = project_root / swf_rel
    out_dir = raw_script_export_dir(tmp_dir, swf_rel)
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    result = run_command(
        [
            *ffdec_argv(ffdec),
            "-format",
            "script:as",
            "-export",
            "script",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None
    return {
        "swf": swf_rel,
        "error": "script_export_failed",
        "exitCode": result.returncode,
        "outputTail": result.stdout[-2000:],
    }


def export_sprite_svgs(
    ffdec: Path,
    project_root: Path,
    tmp_dir: Path,
    swf_rel: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    return export_sprite_svgs_from_swf(
        ffdec,
        project_root,
        project_root / swf_rel,
        raw_svg_export_dir(tmp_dir, swf_rel),
        swf_rel,
        character_ids,
        zoom,
        timeout_seconds,
    )


def export_sprite_svgs_from_swf(
    ffdec: Path,
    project_root: Path,
    swf_path: Path,
    out_dir: Path,
    swf_label: str,
    character_ids: list[int],
    zoom: int,
    timeout_seconds: int | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if not character_ids:
        return None, None
    if out_dir.exists():
        remove_tree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    unique_ids = sorted(set(character_ids))
    select_id = ",".join(str(i) for i in unique_ids)
    result = run_command(
        [
            *ffdec_argv(ffdec),
            "-zoom",
            str(zoom),
            "-format",
            "sprite:svg",
            "-selectid",
            select_id,
            "-export",
            "sprite",
            str(out_dir),
            str(swf_path),
        ],
        project_root,
        timeout_seconds,
    )
    if result.returncode == 0:
        return None, None

    return {
        "swf": swf_label,
        "error": "sprite_svg_export_failed",
        "exitCode": result.returncode,
        "requested": len(unique_ids),
        "outputTail": result.stdout[-2000:],
    }, None


def is_safe_export_dir_name(directory_name: str, character_id: int) -> bool:
    prefix = f"DefineSprite_{character_id}"
    return directory_name == prefix or directory_name.startswith(prefix + "_")


def find_exported_frame_paths(tmp_dir: Path, swf_rel: str, character_id: int) -> list[Path]:
    return find_exported_frame_paths_in_dir(raw_export_dir(tmp_dir, swf_rel), character_id)


def find_exported_frame_paths_in_dir(base: Path, character_id: int) -> list[Path]:
    if not base.exists():
        return []
    for directory in base.iterdir():
        if directory.is_dir() and is_safe_export_dir_name(directory.name, character_id):
            frames = [p for p in directory.glob("*.png") if p.stem.isdigit()]
            return sorted(frames, key=lambda path: int(path.stem))
    return []


def find_exported_svg_paths(tmp_dir: Path, swf_rel: str, character_id: int) -> list[Path]:
    return find_exported_svg_paths_in_dir(raw_svg_export_dir(tmp_dir, swf_rel), character_id)


def find_exported_svg_paths_in_dir(base: Path, character_id: int) -> list[Path]:
    if not base.exists():
        return []
    for directory in base.iterdir():
        if directory.is_dir() and is_safe_export_dir_name(directory.name, character_id):
            frames = [p for p in directory.glob("*.svg") if p.stem.isdigit()]
            return sorted(frames, key=lambda path: int(path.stem))
    return []


def script_define_id(path_part: str) -> int | None:
    match = SCRIPT_DEFINE_DIR_RE.match(path_part)
    if not match:
        return None
    return int(match.group(1))


def script_frame_number(path_part: str) -> int | None:
    match = SCRIPT_FRAME_DIR_RE.match(path_part)
    if not match:
        return None
    return int(match.group(1))


def compact_action_script(script: str) -> str:
    without_block = BLOCK_COMMENT_RE.sub("", script)
    without_line = LINE_COMMENT_RE.sub("", without_block)
    return re.sub(r"\s+", "", without_line)


def is_plain_stop_script(script: str) -> bool:
    compact = compact_action_script(script)
    return compact in ("stop();", "stop()")


def is_host_controlled_goto_and_stop(script: str) -> bool:
    compact = compact_action_script(script)
    if "gotoAndStop(targetFrame)" not in compact:
        return False
    return "targetFrame!=undefined" in compact or "targetFrame!==undefined" in compact


def frame1_static_stop_reason(frame1_scripts: list[str]) -> str:
    if any(is_plain_stop_script(script) for script in frame1_scripts):
        return "frame1_plain_stop"
    for script in frame1_scripts:
        clean = script_without_comments(script)
        if not STOP_CALL_RE.search(clean):
            continue
        if UNSAFE_TIMELINE_DRIVER_RE.search(clean):
            continue
        goto_and_stop_calls = GOTO_AND_STOP_RE.findall(clean)
        if not goto_and_stop_calls:
            return "frame1_scripted_stop"
        if is_host_controlled_goto_and_stop(clean):
            return "frame1_stop_with_host_controlled_goto"
    return ""


def collect_timeline_scripts(tmp_dir: Path, swf_rel: str) -> dict[int, dict[str, Any]]:
    base = raw_script_export_dir(tmp_dir, swf_rel) / "scripts"
    controls: dict[int, dict[str, Any]] = defaultdict(lambda: {"frameScripts": defaultdict(list), "clipActions": []})
    if not base.exists():
        return {}
    for path in base.rglob("*.as"):
        rel_parts = path.relative_to(base).parts
        char_id: int | None = None
        frame_number: int | None = None
        placed_character_id: int | None = None
        placed_depth: int | None = None
        for part in rel_parts:
            if char_id is None:
                char_id = script_define_id(part)
            if frame_number is None:
                frame_number = script_frame_number(part)
            place_match = SCRIPT_PLACE_OBJECT_DIR_RE.match(part)
            if place_match:
                placed_character_id = int(place_match.group(1))
                placed_depth = int(place_match.group(2))
        if char_id is None:
            continue
        try:
            script = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        is_clip_action = any("CLIPACTIONRECORD" in part or "onClipEvent" in part for part in rel_parts)
        if is_clip_action:
            action: dict[str, Any] = {"frame": frame_number, "path": path.name, "script": script}
            if placed_character_id is not None:
                action["characterId"] = placed_character_id
            if placed_depth is not None:
                action["depth"] = placed_depth
            controls[char_id]["clipActions"].append(action)
        else:
            controls[char_id]["frameScripts"][frame_number or 0].append(script)
    return controls


def parse_xml_matrix(element: ET.Element | None) -> Matrix:
    if element is None:
        return IDENTITY
    has_scale = element.get("hasScale") == "true"
    has_rotate = element.get("hasRotate") == "true"
    a = float(element.get("scaleX") or 1) if has_scale else 1.0
    d = float(element.get("scaleY") or 1) if has_scale else 1.0
    c = float(element.get("rotateSkew0") or 0) if has_rotate else 0.0
    b = float(element.get("rotateSkew1") or 0) if has_rotate else 0.0
    tx = float(element.get("translateX") or 0) / 20.0
    ty = float(element.get("translateY") or 0) / 20.0
    return Matrix(a=a, b=b, c=c, d=d, tx=tx, ty=ty)


def parse_sprite_graph(xml_path: Path, effect_roots: tuple[int, ...] = ()) -> dict[int, dict[str, Any]]:
    def placement_fields(tag):
        effects = [entry.get("type", "unknown") for entry in tag.findall("./surfaceFilterList/item")]
        for flag in ("HasColorTransform", "HasBlendMode", "HasClipDepth", "HasVisible", "OpaqueBackground",
                     "HasCacheAsBitmap", "HasRatio", "HasClipActions", "HasImage", "HasClassName"):
            if tag.get("placeFlag" + flag) == "true":
                effects.append(flag)
        return {"matrix": parse_xml_matrix(tag.find("matrix")), "placementEffects": effects}
    return swf_placements.parse_sprite_graph(xml_path, placement_fields, effect_roots)


def reviewed_body_effect(
    graph: dict[int, dict[str, Any]], root_id: int, layers: list[dict[str, Any]], source_digest: str,
    controls: dict[int, dict[str, Any]],
) -> dict[str, Any] | None:
    """Inspect the split boundary on this published parent, before removing the instance."""
    parent = graph.get(root_id, {})
    if parent.get("frameCount") != 1 or len(layers) != 1:
        raise ValueError("expected a one-frame parent with one animated direct layer")
    layer = layers[0]
    child_id = layer["characterId"]
    if layer["path"] != [root_id, child_id] or layer["layers"] or layer.get("compositedDescendants"):
        raise ValueError("expected a complete, directly placed animated surface")
    pending = [root_id]
    seen = set()
    while pending:
        sprite_id = pending.pop()
        if sprite_id in seen:
            continue
        seen.add(sprite_id)
        scripts = controls.get(sprite_id, {})
        if scripts.get("frameScripts") or scripts.get("clipActions"):
            raise ValueError(f"script-controlled sprite {sprite_id} in the reviewed body")
        pending.extend(graph.get(sprite_id, {}).get("children", []))
    tags = parent.get("placementTags") or []
    if not tags or tags[-1].get("type") != "ShowFrameTag":
        raise ValueError("incomplete parent display list")
    placements = tags[:-1]
    depths = []
    for tag in placements:
        if tag.get("type") not in ("PlaceObject2Tag", "PlaceObject3Tag"):
            raise ValueError(f"unsupported parent control tag {tag.get('type')}")
        if tag.get("placeFlagMove") == "true" or tag.get("placeFlagHasCharacter") != "true":
            raise ValueError("dynamic parent placement")
        for flag in ("HasClipDepth", "HasClipActions", "HasBlendMode", "HasVisible", "OpaqueBackground"):
            if tag.get("placeFlag" + flag) == "true":
                raise ValueError(f"unsupported placement flag {flag} at depth {tag.get('depth')}")
        depths.append(int(tag.attrib["depth"]))
    targets = [tag for tag in placements if int(tag.attrib["characterId"]) == child_id]
    if len(set(depths)) != len(depths) or len(targets) != 1:
        raise ValueError(f"ambiguous placement for symbol {child_id}")
    target = targets[0]
    depth = int(target.attrib["depth"])
    if depth not in (min(depths), max(depths)):
        raise ValueError("target depth interleaves the static base")
    for flag in ("HasColorTransform", "HasCacheAsBitmap", "HasRatio", "HasImage", "HasClassName"):
        if target.get("placeFlag" + flag) == "true":
            raise ValueError(f"unsupported {flag} on animated layer at depth {depth}")
    filters = target.find("surfaceFilterList")
    if target.get("placeFlagHasFilterList") != "true" and filters is None:
        return None
    if (target.get("placeFlagHasFilterList") != "true" or filters is None or len(filters) != 1
            or filters[0].get("type") != "COLORMATRIXFILTER"):
        raise ValueError("expected one ColorMatrix on the isolated child placement")
    values = [float(item.text or "nan") for item in filters[0].findall("./matrix/item")]
    if len(values) != 20 or not all(math.isfinite(value) for value in values):
        raise ValueError("invalid SWF ColorMatrix")
    # FFDec writes decimal round-trips of the published SWF's IEEE-754 float32 values.
    matrix = list(struct.unpack("<20f", struct.pack("<20f", *values)))
    if matrix[15:] != [0, 0, 0, 1, 0] or any(matrix[i] for i in (3, 8, 13)):
        raise ValueError("ColorMatrix changes or mixes alpha")
    if matrix == [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]:
        return None
    return {"recipe": "direct-placement-rgb-v1", "sourceSha256": source_digest,
            "path": [root_id, child_id], "depth": depth, "matrix": matrix}


def has_plain_frame1_stop(controls: dict[int, dict[str, Any]], character_id: int) -> bool:
    control = controls.get(character_id) or {}
    frame_scripts = control.get("frameScripts") or {}
    return any(is_plain_stop_script(script) for script in (frame_scripts.get(1) or []))


def animated_descendants(
    graph: dict[int, dict[str, Any]],
    controls: dict[int, dict[str, Any]],
    character_id: int,
    *,
    max_depth: int = 8,
) -> list[dict[str, Any]]:
    animated: list[dict[str, Any]] = []

    def child_ids_for(info: dict[str, Any], frame1_only: bool) -> list[int]:
        if frame1_only:
            return list((info.get("childrenByFrame") or {}).get("1") or [])
        return list(info.get("children") or [])

    def visit(sprite_id: int, depth: int, path: list[int], frame1_only: bool) -> None:
        if depth > max_depth or sprite_id in path[:-1]:
            return
        info = checked_sprite(graph, sprite_id)
        if not info:
            return
        for child_id in child_ids_for(info, frame1_only):
            child = graph.get(child_id)
            if not child:
                continue
            child_frames = int(child.get("frameCount") or 0)
            child_path = path + [child_id]
            child_stopped = has_plain_frame1_stop(controls, child_id)
            if child_frames > 1 and not child_stopped:
                animated.append(
                    {
                        "characterId": child_id,
                        "frameCount": child_frames,
                        "depth": depth + 1,
                        "path": child_path,
                    }
                )
            visit(child_id, depth + 1, child_path, child_stopped)

    visit(character_id, 0, [character_id], has_plain_frame1_stop(controls, character_id))
    animated.sort(key=lambda item: (item["depth"], -item["frameCount"], item["characterId"]))
    return animated


def nested_layer_plans(
    graph: dict[int, dict[str, Any]],
    playback: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[tuple[int, int, int, int]], int, int]:
    descendants = (playback.get("nestedAnimation") or {}).get("autoPlayingDescendants") or []
    root_layers = []
    by_instance = {}
    # Each edge is (parent id, depth, generation, child id). A repeated child
    # can share its texture, but its registration and z order belong to the edge.
    relative_edges = {}
    removed_depths = defaultdict(set)
    removals = set()
    unsupported = 0
    composited = 0
    for descendant in sorted(descendants, key=lambda item: len(item["path"])):
        path = descendant["path"]
        if len(path) < 2:
            unsupported += 1
            continue
        chains = [()]
        for parent, child in zip(path, path[1:]):
            choices = swf_placements.frame1_instances(graph, parent, child)
            if not choices:
                # A descendant can appear after frame one of an already-baked
                # animated surface. Keep it in that surface's native timeline.
                for chain in chains:
                    containing = next((by_instance[chain[:n]] for n in range(len(chain), 0, -1)
                                       if chain[:n] in by_instance), None)
                    if containing and containing["sourceFrameCount"] > 1:
                        containing.setdefault("compositedDescendants", []).append(descendant)
                        composited += 1
                    else:
                        unsupported += 1
                chains = []
                break
            chains = [chain + ((parent, inst["depth"], inst.get("generation", 1), child),)
                      for chain in chains for inst in choices]
        for chain in chains:
            if chain in by_instance:
                continue
            parent_key = next((chain[:n] for n in range(len(chain) - 1, 0, -1)
                               if chain[:n] in by_instance), ())
            relative = chain[len(parent_key):]
            matrix = IDENTITY
            for parent, depth, generation, child in relative:
                instance = graph[parent]["frame1ByDepth"][depth]
                matrix = multiply(matrix, instance.get("matrix") or IDENTITY)
            parent, depth, generation, child = chain[-1]
            layer = {
                "characterId": child, "sourceParentId": parent,
                "sourceFrameCount": int(descendant.get("frameCount") or 1), "matrix": matrix.to_json(),
                "path": path, "layers": [],
                "placementPath": [{"parent": p, "depth": d, "generation": g, "child": c} for p, d, g, c in chain],
            }
            if len(relative) > 1:
                layer["compositeNote"] = "flattened-static-chain"
            siblings = by_instance[parent_key]["layers"] if parent_key else root_layers
            siblings.append(layer)
            by_instance[chain] = layer
            relative_edges[chain] = relative
            removals.add(chain[-1])
            removed_depths[parent].add(depth)
    # Every surviving shape/sprite, including a script-controlled static
    # sibling, occupies a display-list depth until proved otherwise.
    bounds = {}
    for parent in {edge[0] for relative in relative_edges.values() for edge in relative}:
        static_depths = [item["depth"] for item in graph[parent]["childInstances"]
                         if item["depth"] not in removed_depths[parent]]
        bounds[parent] = (min(static_depths), max(static_depths)) if static_depths else None
    for chain, layer in by_instance.items():
        positions = set()
        for parent, depth, _, _ in relative_edges[chain]:
            limits = bounds[parent]
            if limits and limits[0] < depth:
                positions.add("over")
            if limits and limits[1] > depth:
                positions.add("under")
        if len(positions) > 1:
            raise swf_placements.PlacementError(f"layer interleaves static base: {chain}")
        layer["drawOrder"] = next(iter(positions), "over")
    def draw_key(layer):
        return tuple(edge["depth"] for edge in layer["placementPath"])
    for layer in by_instance.values():
        layer["layers"].sort(key=draw_key)
    root_layers.sort(key=draw_key)
    return root_layers, list(by_instance.values()), removals, unsupported, composited


def remove_frame1_place_objects(
    xml_path: Path,
    out_xml_path: Path,
    removals: set[tuple[int, int, int]],
) -> int:
    tree = ET.parse(xml_path)
    root = tree.getroot()
    removed = 0
    for item in root.iter("item"):
        if item.get("type") != "DefineSpriteTag":
            continue
        sprite_id_text = item.get("spriteId")
        if not sprite_id_text:
            continue
        parent_id = int(sprite_id_text)
        sub_tags = first_child_named(item, "subTags")
        if sub_tags is None:
            continue
        frame = 1
        for child in list(sub_tags):
            child_type = child.get("type") or ""
            child_id = child.get("characterId")
            depth = child.get("depth")
            if (
                frame == 1
                and child_type.startswith("PlaceObject")
                and child_id
                and depth
                and (parent_id, int(child_id), int(depth)) in removals
            ):
                sub_tags.remove(child)
                removed += 1
                continue
            if child_type == "ShowFrameTag":
                frame += 1
    out_xml_path.parent.mkdir(parents=True, exist_ok=True)
    tree.write(out_xml_path, encoding="utf-8", xml_declaration=True)
    return removed


def attack_mode_visible_clip_actions(control: dict[str, Any]) -> dict[str, Any] | None:
    removals: list[dict[str, int]] = []
    visible_modes: set[str] = set()
    for action in control.get("clipActions") or []:
        script = action.get("script") or ""
        modes = set(ATTACK_MODE_COMPARE_RE.findall(script))
        if not modes:
            continue
        compact = compact_action_script(script)
        if "this._visible=1" not in compact or "else{this._visible=0;}" not in compact:
            continue
        character_id = action.get("characterId")
        depth = action.get("depth")
        if character_id is None or depth is None:
            continue
        visible_modes.update(modes)
        removals.append(
            {
                "characterId": int(character_id),
                "depth": int(depth),
                "frame": int(action.get("frame") or 1),
            }
        )
    if not removals:
        return None
    return {
        "property": "攻击模式",
        "visibleWhen": sorted(visible_modes),
        "hiddenVariant": "neutral",
        "neutralRemovals": removals,
    }


def initially_hidden_clip_actions(control: dict[str, Any]) -> dict[str, Any] | None:
    """Static preview of an externally controlled, load-hidden effect.

    Accept the complete unconditional load script, optionally waking the known
    equipment-light hook (no lifecycle is attached in a neutral preview).
    Never evaluate arbitrary branches, enterFrame handlers or larger bodies.
    The production SWF is unchanged; only the temporary raster source differs.
    """
    if control.get("frameScripts"):
        return None
    actions = control.get("clipActions") or []
    removals = []
    for action in actions:
        script = compact_action_script(action.get("script") or "")
        wake = r'_root\.装备生命周期函数\.装备光源载入\(this,"长枪"\);?'
        if not re.fullmatch(rf"onClipEvent\(load\)\{{this\._visible=(?:false|0);?(?:{wake})?\}}", script):
            return None
        if int(action.get("frame") or 1) != 1 or action.get("characterId") is None or action.get("depth") is None:
            return None
        removals.append({"characterId": int(action["characterId"]), "depth": int(action["depth"]), "frame": 1})
    return {"property": "initialVisibility", "neutralRemovals": removals} if removals else None


def playback_metadata(
    controls: dict[int, dict[str, Any]],
    sprite_graph: dict[int, dict[str, Any]],
    character_id: int,
    source_frame_count: int,
    static_stop_policy: str,
) -> dict[str, Any]:
    control = controls.get(character_id) or {}
    frame_scripts = control.get("frameScripts") or {}
    frame_numbers = sorted(frame for frame in frame_scripts if frame)
    frame1_scripts = frame_scripts.get(1) or []
    has_frame1_stop = any(STOP_CALL_RE.search(script) for script in frame1_scripts)
    static_frame1_stop_reason = frame1_static_stop_reason(frame1_scripts)
    metadata: dict[str, Any] = {
        "playback": "loop" if source_frame_count > 1 else "static",
        "sourceFrameCount": source_frame_count,
    }
    if frame_numbers:
        metadata["timelineScriptFrames"] = frame_numbers
    if control.get("clipActions"):
        metadata["hasClipActions"] = True
    if has_frame1_stop:
        metadata["hasFrame1Stop"] = True
    nested_animation = animated_descendants(sprite_graph, controls, character_id) if sprite_graph else []
    if nested_animation:
        metadata["nestedAnimation"] = {
            "autoPlayingDescendants": nested_animation,
            "descendantCount": len(nested_animation),
            "maxDescendantFrameCount": max(item["frameCount"] for item in nested_animation),
            "strategy": "layered-or-sampled-required",
        }
        if static_stop_policy == "auto" and source_frame_count > 1 and static_frame1_stop_reason:
            metadata["playback"] = "static-parent-nested-animation"
            if static_frame1_stop_reason == "frame1_plain_stop":
                metadata["staticReason"] = "frame1_plain_stop_with_nested_animation"
            else:
                metadata["staticReason"] = f"{static_frame1_stop_reason}_with_nested_animation"
            metadata["collapsedFrameCount"] = source_frame_count - 1
        elif source_frame_count <= 1:
            metadata["playback"] = "nested-animation"
    if (
        static_stop_policy == "auto"
        and source_frame_count > 1
        and static_frame1_stop_reason
        and not nested_animation
    ):
        metadata["playback"] = "static-first-frame"
        metadata["staticReason"] = static_frame1_stop_reason
        metadata["collapsedFrameCount"] = source_frame_count - 1
    return metadata


def purge_unreferenced_frame_files(
    asset_dir: Path,
    file_prefix: str,
    referenced_file_names: set[str],
    no_write: bool,
) -> int:
    purged = 0
    if no_write or not asset_dir.exists():
        return purged
    prefix = f"{file_prefix}_"
    for path in asset_dir.glob(f"{file_prefix}_*.png"):
        suffix = path.stem.removeprefix(prefix)
        if not re.fullmatch(r"\d+(?:__[a-f0-9]{20})?", suffix):
            continue
        if path.name in referenced_file_names:
            continue
        path.unlink()
        purged += 1
    return purged


def svg_frame_origins(svg_paths: list[Path]) -> dict[int, tuple[float, float]]:
    origins: dict[int, tuple[float, float]] = {}
    for path in svg_paths:
        try:
            frame_index = int(path.stem)
        except ValueError:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        match = SVG_MATRIX_RE.search(text)
        if match:
            origins[frame_index] = (float(match.group(1)), float(match.group(2)))
    return origins


def image_size(path: Path) -> tuple[int, int] | None:
    if Image is None:
        return None
    try:
        with Image.open(path) as image:
            return image.size
    except Exception:
        return None


def frame_pixel_digest(path: Path) -> str:
    if Image is not None:
        try:
            with Image.open(path) as image:
                rgba = image.convert("RGBA")
                digest = hashlib.sha256()
                digest.update(f"{rgba.width}x{rgba.height}:".encode("ascii"))
                digest.update(rgba.tobytes())
                return "rgba:" + digest.hexdigest()
        except Exception:
            pass
    digest = hashlib.sha256()
    digest.update(path.read_bytes())
    return "file:" + digest.hexdigest()


def selected_skin_keys(
    manifest: dict[str, Any],
    names: set[str],
    limit: int,
    require_name_match: bool = False,
) -> list[str]:
    if require_name_match and not names:
        return []
    keys: list[str] = []
    for key, entry in manifest["skinKeys"].items():
        if names and key not in names:
            continue
        if not entry.get("covered") or not entry.get("asset"):
            continue
        if entry["asset"].get("conflict"):
            continue
        keys.append(key)
        if limit > 0 and len(keys) >= limit:
            break
    return keys


def skin_entry_has_export(entry: dict[str, Any] | None) -> bool:
    return bool(entry and entry.get("export") and entry.get("frames"))


def is_exportable_skin_entry(entry: dict[str, Any] | None) -> bool:
    if not entry:
        return False
    asset = entry.get("asset") or {}
    return bool(entry.get("covered") and asset and not asset.get("conflict"))


def export_asset_identity(entry: dict[str, Any]) -> tuple[Any, ...]:
    asset = entry.get("asset") or {}
    return (
        bool(entry.get("covered")),
        asset.get("swf") or "",
        asset.get("symbolName") or "",
        bool(asset.get("conflict")),
    )


def missing_export_skin_keys(
    manifest: dict[str, Any],
    existing_manifest: dict[str, Any] | None,
    expression_plans: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    existing_skin_keys = (existing_manifest or {}).get("skinKeys") or {}
    result: list[str] = []
    for key, entry in (manifest.get("skinKeys") or {}).items():
        if not is_exportable_skin_entry(entry):
            continue
        existing_entry = existing_skin_keys.get(key)
        # 表情计划已声明但既有 manifest 还没有 expressions 的皮肤，同样算缺失：
        # 否则增量 --export-missing-assets 永远不会补导脸型表情帧。
        if expression_plans and key in expression_plans and not (existing_entry or {}).get("expressions"):
            result.append(key)
            continue
        if skin_entry_has_export(existing_entry) and export_asset_identity(entry) == export_asset_identity(existing_entry):
            continue
        compat_alias = entry.get("compatAlias") or {}
        source_key = compat_alias.get("sourceKey") or ""
        source_entry = existing_skin_keys.get(source_key)
        if (
            source_entry
            and skin_entry_has_export(source_entry)
            and export_asset_identity(entry) == export_asset_identity(source_entry)
        ):
            continue
        result.append(key)
    return result


def preserve_incremental_skin_exports(
    manifest: dict[str, Any],
    existing_manifest: dict[str, Any],
    target_keys: set[str],
) -> int:
    preserved = 0
    existing_skin_keys = existing_manifest.get("skinKeys") or {}
    for key, entry in (manifest.get("skinKeys") or {}).items():
        if key in target_keys:
            continue
        compat_alias = entry.get("compatAlias") or {}
        source_key = compat_alias.get("sourceKey") or ""
        if source_key:
            source_entry = existing_skin_keys.get(source_key)
            if source_entry and source_entry.get("export") and export_asset_identity(entry) == export_asset_identity(source_entry):
                for field in PRESERVED_EXPORT_KEYS:
                    if field in source_entry:
                        entry[field] = copy.deepcopy(source_entry[field])
                compat_alias["exportSourceKey"] = source_key
                preserved += 1
                continue
        existing_entry = existing_skin_keys.get(key)
        if not existing_entry or not existing_entry.get("export"):
            continue
        if export_asset_identity(entry) != export_asset_identity(existing_entry):
            continue
        for field in PRESERVED_EXPORT_KEYS:
            if field in existing_entry:
                entry[field] = copy.deepcopy(existing_entry[field])
        preserved += 1
    return preserved


def iter_rig_holders(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    holders: list[dict[str, Any]] = []
    seen: set[int] = set()

    def add(holder: dict[str, Any]) -> None:
        holder_id = id(holder)
        if holder_id in seen:
            return
        seen.add(holder_id)
        holders.append(holder)

    for gender_data in (manifest.get("rig", {}).get("genders") or {}).values():
        for holder in gender_data.get("holders") or []:
            add(holder)
    for rig in (manifest.get("rigs") or {}).values():
        for gender_data in (rig.get("genders") or {}).values():
            for holder in gender_data.get("holders") or []:
                add(holder)
            for state in (gender_data.get("states") or {}).values():
                for holder in state.get("holders") or []:
                    add(holder)
    return holders


def holder_basic_identity(holder: dict[str, Any]) -> tuple[Any, ...] | None:
    basic = holder.get("basic") or {}
    if not basic:
        return None
    return (
        holder.get("field") or "",
        holder.get("attachName") or "",
        holder.get("referenceName") or "",
        holder.get("hostSymbol") or "",
        holder.get("targetLibraryItemName") or "",
        basic.get("libraryItemName") or "",
        basic.get("linkageId") or "",
    )


def preserve_basic_holder_exports(manifest: dict[str, Any], existing_manifest: dict[str, Any]) -> int:
    existing_by_identity: dict[tuple[Any, ...], dict[str, Any]] = {}
    existing_by_linkage: dict[str, dict[str, Any]] = {}
    for holder in iter_rig_holders(existing_manifest):
        identity = holder_basic_identity(holder)
        basic = holder.get("basic") or {}
        if identity is not None and basic.get("export"):
            existing_by_identity.setdefault(identity, basic)
            linkage_id = basic.get("linkageId") or ""
            if linkage_id:
                # Basic PNGs are exported solely by linkageId from the dialogue SWF.
                # A corrected holder field/reference may safely reuse the same linkage export.
                existing_by_linkage.setdefault(linkage_id, basic)

    preserved = 0
    for holder in iter_rig_holders(manifest):
        identity = holder_basic_identity(holder)
        if identity is None:
            continue
        existing_basic = existing_by_identity.get(identity)
        if not existing_basic:
            linkage_id = ((holder.get("basic") or {}).get("linkageId") or "")
            existing_basic = existing_by_linkage.get(linkage_id)
        if not existing_basic:
            continue
        basic = holder.get("basic") or {}
        for field in PRESERVED_EXPORT_KEYS:
            if field in existing_basic:
                basic[field] = copy.deepcopy(existing_basic[field])
        preserved += 1
    return preserved


def exported_frame_entries(
    frames: list[Path],
    asset_dir: Path,
    asset_dir_name: str,
    file_prefix: str,
    no_write: bool,
    origins: dict[int, tuple[float, float]] | None = None,
    dedupe_stats: dict[str, Any] | None = None,
    placement_effect: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    frame_entries: list[dict[str, Any]] = []
    dedupe = FrameDedupeIndex()
    if placement_effect:
        if Image is None:
            raise ValueError("Pillow is required for the placement ColorMatrix bake")
        matrix = placement_effect["matrix"]
        rgb_matrix = tuple(matrix[i] for i in (0, 1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 14))
        effect_identity = json.dumps(placement_effect, sort_keys=True, separators=(",", ":")).encode()
    for index, source in enumerate(frames, start=1):
        filtered = None
        suffix = ""
        if placement_effect:
            with Image.open(source) as image:
                rgba = image.convert("RGBA")
            filtered = rgba.convert("RGB").convert("RGB", matrix=rgb_matrix)
            filtered.putalpha(rgba.getchannel("A"))
            hasher = hashlib.sha256(effect_identity + struct.pack("<II", *filtered.size))
            hasher.update(filtered.tobytes())
            digest = hasher.hexdigest()
            suffix = "__" + digest[:20]
        else:
            digest = frame_pixel_digest(source)
            suffix = "__" + bake_guard.digest(source)[:20]
        frame_ref = dedupe.resolve(digest, index, f"{file_prefix}_{index}{suffix}.png")
        file_name = frame_ref.filename
        if not frame_ref.is_duplicate:
            destination = asset_dir / file_name
            if not no_write:
                if filtered is None:
                    shutil.copy2(source, destination)
                else:
                    filtered.save(destination, format="PNG")
            if dedupe_stats is not None:
                dedupe_stats["uniqueFrameImages"] += 1
        else:
            if dedupe_stats is not None:
                dedupe_stats["duplicateFrameRefs"] += 1
        size = image_size(source)
        frame_entry: dict[str, Any] = {
            "uri": f"{asset_dir_name}/{file_name}",
            "frame": index,
            "sourceFrame": index,
        }
        if frame_ref.duplicate_of_frame is not None:
            frame_entry["duplicateOfFrame"] = frame_ref.duplicate_of_frame
        if size:
            frame_entry["width"] = size[0]
            frame_entry["height"] = size[1]
        if origins and index in origins:
            origin_x, origin_y = origins[index]
            frame_entry["originX"] = round(origin_x, 6)
            frame_entry["originY"] = round(origin_y, 6)
        frame_entries.append(frame_entry)
    return frame_entries


def export_metadata(
    frame_entries: list[dict[str, Any]],
    zoom: int,
    fps: float,
    playback: dict[str, Any] | None = None,
    timeline_entries: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    first = frame_entries[0]
    metadata = {
        "format": "png-sequence" if len(frame_entries) > 1 else "png",
        "zoom": zoom,
        "fps": fps,
        "frameCount": len(frame_entries),
        "uri": first["uri"],
        "width": first.get("width"),
        "height": first.get("height"),
    }
    if playback:
        metadata.update(playback)
        metadata["frameCount"] = len(frame_entries)
        metadata["format"] = "png-sequence" if len(frame_entries) > 1 else "png"
    if timeline_entries is not None and len(timeline_entries) < len(frame_entries):
        metadata["logicalFrameCount"] = len(frame_entries)
        metadata["timelineFrameCount"] = len(timeline_entries)
        metadata["compressedFrameRefs"] = len(frame_entries) - len(timeline_entries)
    return metadata


def note_static_collapse(
    export_report: dict[str, Any],
    skin_key: str,
    character_id: int,
    playback: dict[str, Any],
) -> None:
    if not playback.get("staticReason") or int(playback.get("collapsedFrameCount") or 0) <= 0:
        return
    collapsed = int(playback.get("collapsedFrameCount") or 0)
    export_report["staticStopSkinKeys"] += 1
    export_report["staticStopCollapsedFrames"] += collapsed
    export_report["staticStopSamples"].append(
        {
            "skinKey": skin_key,
            "characterId": character_id,
            "sourceFrameCount": playback.get("sourceFrameCount"),
            "playback": playback.get("playback"),
            "reason": playback.get("staticReason"),
        }
    )


def note_nested_animation(
    export_report: dict[str, Any],
    skin_key: str,
    character_id: int,
    playback: dict[str, Any],
) -> None:
    nested = playback.get("nestedAnimation")
    if not nested:
        return
    export_report["nestedAnimationSkinKeys"] += 1
    export_report["nestedAnimationSamples"].append(
        {
            "skinKey": skin_key,
            "characterId": character_id,
            "playback": playback.get("playback"),
            "sourceFrameCount": playback.get("sourceFrameCount"),
            "descendantCount": nested.get("descendantCount"),
            "maxDescendantFrameCount": nested.get("maxDescendantFrameCount"),
            "sampleDescendants": nested.get("autoPlayingDescendants", [])[:5],
        }
    )


def parent_timeline_collapses(playback: dict[str, Any]) -> bool:
    return playback.get("playback") in ("static-first-frame", "static-parent-nested-animation")


def expression_labels_for_asset(project_root: Path, asset: dict[str, Any]) -> dict[str, int]:
    """从皮肤已裁决来源 SWF 的兄弟 XFL 库读取表情标签（Labels Layer）。

    返回 {表情名: 0 基帧号}；SWF 帧号 = index + 1。找不到 XFL/标签时返回 {}。
    """
    swf_rel = (asset or {}).get("swf") or ""
    symbol_name = (asset or {}).get("symbolName") or ""
    if not swf_rel.lower().endswith(".swf") or not symbol_name:
        return {}
    library_dir = project_root / swf_rel[: -len(".swf")] / "LIBRARY"
    # symbolName 可能带 LIBRARY 内目录前缀（sprite/主角/男变装-基本脸型），文件名取末段。
    file_stem = symbol_name.rsplit("/", 1)[-1]
    xml_path: Path | None = None
    symbol: dict[str, Any] | None = None
    stem_match: tuple[Path, dict[str, Any]] | None = None
    for candidate in bake_guard.input_files(library_dir, f"**/{file_stem}.xml"):
        try:
            parsed = parse_symbol_file(candidate)
        except ET.ParseError:
            continue
        # 同名 xml 可能多处存在（如 LIBRARY 根目录的壳元件与 sprite/主角/ 下
        # 带标签的实心件），优先 XFL name 全等于 symbolName 者，其次末段一致者。
        if xml_path is None:
            xml_path, symbol = candidate, parsed
        if stem_match is None and (parsed.get("name") or "") == file_stem:
            stem_match = (candidate, parsed)
        if (parsed.get("name") or "") == symbol_name:
            xml_path, symbol = candidate, parsed
            stem_match = None
            break
    if symbol is None:
        return {}
    if stem_match is not None and (symbol.get("name") or "") != symbol_name:
        xml_path, symbol = stem_match
    labels: dict[str, int] = {}
    for index, name in sorted((symbol.get("labels") or {}).items()):
        name = str(name).strip()
        if name and name not in labels:
            labels[name] = int(index)
    return labels


def load_expression_plans(
    args: Any,
    project_root: Path,
    manifest: dict[str, Any],
    report: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """汇总表情导出计划：--export-expressions 的白名单 XFL 标签 + --expression-map 覆盖。

    plan = {"labels": {表情名: 0 基帧号}, "default": 表情名|None, "source": str}
    """
    plans: dict[str, dict[str, Any]] = {}
    skin_keys = manifest.get("skinKeys") or {}
    if getattr(args, "export_expressions", False):
        for key in sorted(EXPRESSION_SKIN_KEYS):
            entry = skin_keys.get(key) or {}
            asset = entry.get("asset") or {}
            labels = expression_labels_for_asset(project_root, asset)
            if labels:
                plans[key] = {
                    "labels": labels,
                    "default": DEFAULT_FACE_EXPRESSION,
                    "source": "xfl-labels",
                }
            else:
                report.setdefault("assetExport", {}).setdefault("expressionLabelsMissing", []).append(
                    {"skinKey": key, "swf": asset.get("swf") or "", "symbolName": asset.get("symbolName") or ""}
                )
    expression_map = getattr(args, "expression_map", "") or ""
    if expression_map:
        map_path = resolve_path(expression_map, project_root)
        raw = json.loads(map_path.read_text(encoding="utf-8-sig"))
        for key, spec in raw.items():
            if not isinstance(spec, dict):
                continue
            if "labels" in spec:
                labels = {
                    str(name): int(index)
                    for name, index in (spec.get("labels") or {}).items()
                }
                default = spec.get("default")
            else:
                labels = {str(name): int(index) for name, index in spec.items()}
                default = None
            if labels:
                plans[str(key)] = {
                    "labels": labels,
                    "default": default,
                    "source": "expression-map",
                }
    return plans


def attach_expression_entries(
    skin_entry: dict[str, Any],
    skin_key: str,
    plan: dict[str, Any],
    frames: list[Path],
    frames_written: list[Path],
    frame_entries: list[dict[str, Any]],
    asset_dir: Path,
    asset_dir_name: str,
    file_prefix: str,
    no_write: bool,
    origins: dict[int, tuple[float, float]] | None,
    export_report: dict[str, Any],
) -> set[str]:
    """按 plan.labels 把已导出的源帧落成表情帧，并写 skin_entry.expressions。

    - expressions[表情名] 与主 frames[] 条目同构（uri/width/height/originX/originY +
      frame/sourceFrame=真实 SWF 帧号），渲染器按表情名直接取条目，不需要二次索引。
    - 与默认导出逐像素相同的表情（典型如“普通”=首帧）复用已有 uri，不重复落盘；
      其余写 <file_prefix>_expr_<SWF帧号>.png（非数字后缀，天然避开
      purge_unreferenced_frame_files 的数字后缀清理）。
    """
    labels = plan.get("labels") or {}
    ordered = sorted(labels.items(), key=lambda item: (item[1], item[0]))
    frames_by_number = {int(path.stem): path for path in frames if path.stem.isdigit()}
    digest_to_entry: dict[str, dict[str, Any]] = {}
    for path, entry in zip(frames_written, frame_entries):
        digest_to_entry[frame_pixel_digest(path)] = entry

    expressions: dict[str, Any] = {}
    referenced_names: set[str] = set()
    for name, label_index in ordered:
        source_frame = label_index + 1
        source_path = frames_by_number.get(source_frame)
        if source_path is None:
            export_report["missingExpressionFrame"].append(
                {"skinKey": skin_key, "expression": name, "sourceFrame": source_frame}
            )
            continue
        digest = frame_pixel_digest(source_path)
        existing = digest_to_entry.get(digest)
        if existing is not None:
            expr_entry = {
                "uri": existing["uri"],
                "frame": source_frame,
                "sourceFrame": source_frame,
            }
            for field in ("width", "height", "originX", "originY"):
                if field in existing:
                    expr_entry[field] = existing[field]
        else:
            file_name = f"{file_prefix}_expr_{source_frame}__{bake_guard.digest(source_path)[:20]}.png"
            if not no_write:
                shutil.copy2(source_path, asset_dir / file_name)
            size = image_size(source_path)
            expr_entry = {
                "uri": f"{asset_dir_name}/{file_name}",
                "frame": source_frame,
                "sourceFrame": source_frame,
            }
            if size:
                expr_entry["width"] = size[0]
                expr_entry["height"] = size[1]
            if origins and source_frame in origins:
                expr_entry["originX"] = round(origins[source_frame][0], 6)
                expr_entry["originY"] = round(origins[source_frame][1], 6)
            digest_to_entry[digest] = expr_entry
            export_report["expressionFrameImages"] += 1
        expressions[name] = expr_entry
        referenced_names.add(Path(expr_entry["uri"]).name)
        export_report["expressionFrames"] += 1

    if expressions:
        skin_entry["expressions"] = expressions
        default = plan.get("default")
        if not default or default not in expressions:
            default = DEFAULT_FACE_EXPRESSION if DEFAULT_FACE_EXPRESSION in expressions else ordered[0][0]
        skin_entry["defaultExpression"] = default
        skin_entry["expressionSource"] = {
            "kind": plan.get("source") or "unknown",
            "labels": {name: int(index) for name, index in ordered},
        }
        export_report["expressionSkinKeys"] += 1
    return referenced_names


def crimson_parent_space_frames(ffdec, project_root, tmp_dir, swf_rel, root_id, source_sha256, layers, zoom, timeout):
    """Rasterize the reviewed child through its placement scale before Flash's blur/glow."""
    if (source_sha256 != CRIMSON_SOURCE_SHA256 or root_id != 812 or zoom != 2
            or [layer["placementPath"] for layer in layers] !=
            [[{"parent": 812, "depth": depth, "generation": 1, "child": 811}] for depth in (13, 15, 17)]):
        raise ValueError("Unreviewed Crimson Queen source, export scale or nested placements")
    tree = ET.parse(raw_xml_export_path(tmp_dir, swf_rel))
    parent = next(tag for tag in tree.iter("item") if tag.get("type") == "DefineSpriteTag"
                  and tag.get("spriteId") == str(root_id))
    tags = parent.find("subTags")
    template = next(tag for tag in tags if tag.get("characterId") == "811" and tag.get("depth") == "13")
    parent.set("frameCount", "15")
    del tags[:]
    # Two zero-alpha bounds placements keep FFDec from cropping the filtered
    # fringe at its geometric sprite rectangle. They exist only in this private
    # export copy. The committed SWF and the three runtime instances stay intact.
    for depth, offset in ((1, 0), (2, -160), (3, 160)):
        placement = copy.deepcopy(template)
        placement.set("depth", str(depth))
        matrix = placement.find("matrix")
        matrix.set("translateX", str(offset))
        matrix.set("translateY", str(offset))
        if depth != 1:
            placement.set("placeFlagHasColorTransform", "true")
            ET.SubElement(placement, "colorTransform", {"type": "CXFORMWITHALPHA", "hasAddTerms": "false",
                "hasMultTerms": "true", "nbits": "10", "redMultTerm": "256", "greenMultTerm": "256",
                "blueMultTerm": "256", "alphaMultTerm": "0"})
        tags.append(placement)
    for _ in range(15):
        ET.SubElement(tags, "item", {"type": "ShowFrameTag"})
    folder = tmp_dir / "crimson-placement"
    folder.mkdir()
    xml, swf = folder / "placement.xml", folder / "placement.swf"
    tree.write(xml, encoding="utf-8", xml_declaration=True)
    error = xml2swf(ffdec, project_root, xml, swf, swf_rel, timeout)
    if error:
        raise ValueError(f"Cannot build Crimson Queen parent-space surface: {error}")
    png, svg = folder / "png", folder / "svg"
    for export, dest in ((export_sprites_from_swf, png), (export_sprite_svgs_from_swf, svg)):
        failure, _ = export(ffdec, project_root, swf, dest, swf_rel, [root_id], zoom, timeout)
        if failure:
            raise ValueError(f"Incomplete Crimson Queen parent-space export: {failure}")
    frames = find_exported_frame_paths_in_dir(png, root_id)
    digests = [frame_pixel_digest(frame) for frame in frames]
    if len(frames) != 15 or len(set(digests)) != 8 or digests[:-1:2] != digests[1::2]:
        raise ValueError("Unexpected Crimson Queen pose sequence")
    for frame in frames:
        with Image.open(frame) as image:
            bounds = image.convert("RGBA").getchannel("A").getbbox()
            if not bounds or bounds[0] == 0 or bounds[1] == 0 or bounds[2] == image.width or bounds[3] == image.height:
                raise ValueError(f"Crimson Queen glow reaches the export boundary at {frame.name}")
    for layer in layers:
        source_matrix = layer["matrix"]
        layer["parentSpaceRaster"] = {"recipe": "crimson-filtered-placement-v1", "sourceMatrix": source_matrix}
        layer["rasterSprite"] = root_id
        layer["reviewedPlacement"] = True
        # Geometry scaling already contributed to the filtered pixels. Retain
        # the independent position of each of the three source placements.
        layer["matrix"] = Matrix(tx=source_matrix["tx"], ty=source_matrix["ty"]).to_json()
    return png, svg


def attach_direct_layer_exports(
    playback: dict[str, Any],
    layer_plans: list[dict[str, Any]],
    layer_frame_dir: Path,
    layer_svg_dir: Path,
    asset_dir: Path,
    asset_dir_name: str,
    file_prefix: str,
    no_write: bool,
    zoom: int,
    fps: float,
    export_report: dict[str, Any],
) -> None:
    if not layer_plans:
        return

    def export_layer(layer: dict[str, Any]) -> dict[str, Any] | None:
        character_id = int(layer["characterId"])
        raster_id = layer.get("rasterSprite", character_id)
        frames = find_exported_frame_paths_in_dir(layer_frame_dir, raster_id)
        if not frames:
            export_report["missingNestedLayerFrame"].append(
                {"characterId": character_id, "sourceParentId": layer.get("sourceParentId")}
            )
            if layer.get("reviewedPlacement"):
                raise ValueError(f"Missing animated surface for reviewed placement {layer['path']}")
            return None
        origins = svg_frame_origins(find_exported_svg_paths_in_dir(layer_svg_dir, raster_id))
        if layer.get("reviewedPlacement") and (
                len(frames) != layer["sourceFrameCount"] or set(origins) != set(range(1, len(frames) + 1))):
            raise ValueError(f"Incomplete PNG/SVG frames for reviewed placement {layer['path']}")
        layer_prefix = f"{file_prefix}_layer{character_id}"
        frame_entries = exported_frame_entries(
            frames,
            asset_dir,
            asset_dir_name,
            layer_prefix,
            no_write,
            origins,
            export_report,
            placement_effect=layer.get("placementEffect"),
        )
        referenced_file_names = {Path(entry["uri"]).name for entry in frame_entries}
        export_report["purgedStaleFrames"] += purge_unreferenced_frame_files(
            asset_dir,
            layer_prefix,
            referenced_file_names,
            no_write,
        )
        timeline_entries = compressed_timeline_entries(
            frame_entries,
            export_report,
            owner=f"{file_prefix}#layer{character_id}",
            identity_keys=DRESSUP_TIMELINE_IDENTITY_KEYS,
        )
        layer_export = export_metadata(frame_entries, zoom, fps, timeline_entries=timeline_entries)
        child_exports: list[dict[str, Any]] = []
        for child in layer.get("layers") or []:
            child_export = export_layer(child)
            if child_export is not None:
                child_exports.append(child_export)
        if child_exports:
            layer_export["nestedAnimation"] = {
                "strategy": "direct-layered",
                "layers": child_exports,
            }
        exported = {
            "characterId": character_id,
            "sourceParentId": layer.get("sourceParentId"),
            "sourceFrameCount": layer.get("sourceFrameCount"),
            "matrix": layer.get("matrix"),
            "drawOrder": layer.get("drawOrder") or "over",
            "path": layer.get("path"),
            "placementPath": layer["placementPath"],
            "export": layer_export,
            "frames": frame_entries,
        }
        if layer.get("placementEffect"):
            exported["bakedPlacementEffect"] = layer["placementEffect"]
        if layer.get("parentSpaceRaster"):
            exported["parentSpaceRaster"] = layer["parentSpaceRaster"]
        if len(timeline_entries) < len(frame_entries):
            exported["timelineFrames"] = timeline_entries
        if layer.get("compositeNote"):
            exported["compositeNote"] = layer.get("compositeNote")
        if layer.get("compositedDescendants"):
            exported["compositedDescendants"] = layer.get("compositedDescendants")
        export_report["exportedNestedLayerKeys"] += 1
        export_report["exportedNestedLayerFrames"] += len(frame_entries)
        return exported

    exported_layers = [
        exported
        for exported in (export_layer(layer) for layer in layer_plans)
        if exported is not None
    ]
    if exported_layers:
        nested = playback.setdefault("nestedAnimation", {})
        nested["strategy"] = "direct-layered"
        nested["layers"] = exported_layers
        if len(exported_layers) < len(layer_plans):
            nested["missingLayerExports"] = len(layer_plans) - len(exported_layers)


def iter_basic_holders_by_source(manifest: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    """Yield (source SWF, holder) for every basic fallback holder.

    Dialogue rig bare parts come from 对话框界面.swf, battle rig bare parts come from
    things0.swf: the two SWFs keep separate 女变装-裸体身体 / 男变装-裸体身体 art, so the
    battle rig (used by the in-game dialogue hero portrait) must not reuse the dialogue
    SWF's older body export.
    """
    holders: list[tuple[str, dict[str, Any]]] = []

    def consider(swf_rel: str, holder: dict[str, Any]) -> None:
        basic = holder.get("basic")
        if holder.get("fallbackBasic") and isinstance(basic, dict) and basic.get("linkageId"):
            holders.append((swf_rel, holder))

    # 对话框 rig（遗留顶层 rig 字段）
    for gender_data in (manifest.get("rig", {}).get("genders") or {}).values():
        for holder in gender_data.get("holders", []):
            consider("flashswf/UI/对话框界面.swf", holder)
    # 具名 rig（dialogue / battle 等）：gender → holders（对话框）或 gender → state → holders（battle）。
    # 同 (源 SWF, linkageId) 的 holder 共享同一次导出。
    for rig_name, rig in (manifest.get("rigs") or {}).items():
        swf_rel = "flashswf/arts/things0.swf" if rig_name == "battle" else "flashswf/UI/对话框界面.swf"
        for gender_data in (rig.get("genders") or {}).values():
            for holder in gender_data.get("holders", []):
                consider(swf_rel, holder)
            for state in (gender_data.get("states") or {}).values():
                for holder in state.get("holders", []):
                    consider(swf_rel, holder)
    return holders


def iter_basic_holders(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    holders: list[dict[str, Any]] = []
    seen: set[int] = set()
    for _swf_rel, holder in iter_basic_holders_by_source(manifest):
        if id(holder) in seen:
            continue
        seen.add(id(holder))
        holders.append(holder)
    return holders


def new_export_report() -> dict[str, Any]:
    return {
        "selectedSkinKeys": 0,
        "resolvedSkinKeys": 0,
        "exportedSkinKeys": 0,
        "exportedFrames": 0,
        "resolvedBasicKeys": 0,
        "exportedBasicKeys": 0,
        "exportedBasicFrames": 0,
        "missingSymbol": [],
        "missingBasicSymbol": [],
        "symbolErrors": [],
        "exportErrors": [],
        "metadataErrors": [],
        "exportFallbacks": [],
        "missingFrame": [],
        "missingBasicFrame": [],
        "timelineScriptErrors": [],
        "spriteGraphErrors": [],
        "staticStopSkinKeys": 0,
        "staticStopCollapsedFrames": 0,
        "purgedStaleFrames": 0,
        "staticStopSamples": [],
        "nestedAnimationSkinKeys": 0,
        "nestedAnimationSamples": [],
        "nestedLayerUnsupportedDescendants": 0,
        "nestedLayerCompositedDescendants": 0,
        "exportedNestedLayerKeys": 0,
        "exportedNestedLayerFrames": 0,
        "missingNestedLayerFrame": [],
        "uniqueFrameImages": 0,
        "duplicateFrameRefs": 0,
        "timelineLogicalFrames": 0,
        "timelineFrameEntries": 0,
        "timelineCompressedFrameRefs": 0,
        "timelineCompressionSamples": [],
        "conditionalVariantSkinKeys": 0,
        "conditionalVariantFrames": 0,
        "conditionalVariantRemovedPlaceObjects": 0,
        "conditionalVariantSamples": [],
        "expressionSkinKeys": 0,
        "expressionFrames": 0,
        "expressionFrameImages": 0,
        "missingExpressionFrame": [],
    }


def export_skin_assets(
    manifest: dict[str, Any],
    report: dict[str, Any],
    project_root: Path,
    output_dir: Path,
    asset_dir_name: str,
    tmp_dir: Path,
    ffdec: Path,
    zoom: int,
    names: set[str],
    limit: int,
    require_name_match: bool,
    no_write: bool,
    fps: float,
    static_stop_policy: str,
    timeout_seconds: int,
    export_basics: bool = True,
    expression_plans: dict[str, dict[str, Any]] | None = None,
) -> None:
    if not ffdec.exists():
        raise SystemExit(f"Missing FFDec CLI: {ffdec}")
    validate_tmp_dir(tmp_dir, project_root)
    if tmp_dir.exists():
        remove_tree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    asset_dir = output_dir / asset_dir_name
    if not no_write:
        asset_dir.mkdir(parents=True, exist_ok=True)

    export_report: dict[str, Any] = new_export_report()

    keys = selected_skin_keys(manifest, names, limit, require_name_match=require_name_match)
    reviewed_keys = set(keys) & REVIEWED_BODY_EFFECT_KEYS
    unresolved = (names & REVIEWED_BODY_EFFECT_KEYS) - set(keys)
    if unresolved and not limit:
        raise ValueError(f"Missing or ambiguous source for requested body linkages: {sorted(unresolved)}")
    if reviewed_keys and static_stop_policy == "off":
        raise ValueError("The reviewed A-Corps body requires the nested animation export (static-stop-policy auto)")
    export_report["selectedSkinKeys"] = len(keys)
    by_swf: dict[str, list[tuple[str, int]]] = defaultdict(list)

    symbol_maps: dict[str, dict[str, int]] = {}
    for key in keys:
        asset = manifest["skinKeys"][key]["asset"]
        swf_rel = asset.get("swf") or ""
        if not swf_rel:
            if key in reviewed_keys:
                raise ValueError(f"{key}: missing source SWF")
            export_report["missingSymbol"].append({"skinKey": key, "reason": "missing_swf"})
            continue
        if swf_rel not in symbol_maps:
            symbol_map, error = load_symbol_class(
                ffdec,
                project_root,
                tmp_dir,
                swf_rel,
                timeout_seconds,
            )
            symbol_maps[swf_rel] = symbol_map
            if error:
                export_report["symbolErrors"].append(error)
        symbol_map = symbol_maps[swf_rel]
        char_id = symbol_map.get(key)
        if key in reviewed_keys and char_id is None:
            raise ValueError(f"{swf_rel}: missing reviewed ExportAssets linkage {key}")
        if char_id is None and asset.get("symbolName"):
            char_id = symbol_map.get(asset["symbolName"])
        if char_id is None:
            export_report["missingSymbol"].append(
                {
                    "skinKey": key,
                    "swf": swf_rel,
                    "symbolName": asset.get("symbolName") or "",
                }
            )
            continue
        by_swf[swf_rel].append((key, char_id))
        export_report["resolvedSkinKeys"] += 1

    for swf_rel, targets in by_swf.items():
        effect_roots = tuple(char_id for key, char_id in targets if key in reviewed_keys)
        source_digest = bake_guard.digest(project_root / swf_rel)
        error, fallback = export_sprites(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            [char_id for _, char_id in targets],
            zoom,
            timeout_seconds,
        )
        if fallback:
            export_report["exportFallbacks"].append(fallback)
        if error:
            export_report["exportErrors"].append(error)
        metadata_error, _metadata_fallback = export_sprite_svgs(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            [char_id for _, char_id in targets],
            zoom,
            timeout_seconds,
        )
        if metadata_error:
            export_report["metadataErrors"].append(metadata_error)

        timeline_controls: dict[int, dict[str, Any]] = {}
        sprite_graph: dict[int, dict[str, Any]] = {}
        if static_stop_policy != "off":
            script_error = export_scripts(ffdec, project_root, tmp_dir, swf_rel, timeout_seconds)
            if script_error:
                export_report["timelineScriptErrors"].append(script_error)
                if effect_roots:
                    raise ValueError(f"{swf_rel}: unable to verify scripts for reviewed body placements")
            else:
                timeline_controls = collect_timeline_scripts(tmp_dir, swf_rel)
            xml_path, graph_error = export_swf_xml(
                ffdec,
                project_root,
                tmp_dir,
                swf_rel,
                timeout_seconds,
            )
            if graph_error:
                export_report["spriteGraphErrors"].append(graph_error)
            elif xml_path:
                try:
                    sprite_graph = parse_sprite_graph(xml_path, effect_roots)
                except Exception as exc:
                    export_report["spriteGraphErrors"].append(
                        {
                            "swf": swf_rel,
                            "error": "swf_xml_parse_failed",
                            "message": str(exc),
                        }
                    )

        target_context: dict[str, dict[str, Any]] = {}
        layer_removals: set[tuple[int, int, int, int]] = set()
        layer_child_ids: set[int] = set()
        layer_parent_ids: set[int] = set()
        conditional_removals: set[tuple[int, int, int]] = set()
        conditional_parent_ids: set[int] = set()

        for key, char_id in targets:
            frames = find_exported_frame_paths(tmp_dir, swf_rel, char_id)
            if not frames:
                if key in reviewed_keys:
                    raise ValueError(f"{swf_rel}: missing complete parent sprite for {key} ({char_id})")
                export_report["missingFrame"].append(
                    {"skinKey": key, "swf": swf_rel, "characterId": char_id}
                )
                continue
            playback = playback_metadata(timeline_controls, sprite_graph, char_id, len(frames), static_stop_policy)
            layer_plans, flat_layer_plans, removals, unsupported_layers, composited_layers = (
                nested_layer_plans(sprite_graph, playback) if sprite_graph else ([], [], set(), 0, 0)
            )
            if key in reviewed_keys:
                try:
                    if unsupported_layers or composited_layers:
                        raise ValueError("unresolved nested placement")
                    effect = reviewed_body_effect(sprite_graph, char_id, layer_plans, source_digest, timeline_controls)
                    layer_plans[0]["reviewedPlacement"] = True
                    layer_plans[0]["placementEffect"] = effect
                except (ValueError, KeyError, OverflowError) as exc:
                    raise ValueError(f"{key} ({swf_rel}, sprite {char_id}): {exc}") from exc
            else:
                for layer in flat_layer_plans:
                    for edge in layer["placementPath"]:
                        parent_id, child_id, depth = edge["parent"], edge["child"], edge["depth"]
                        instance = sprite_graph[parent_id]["frame1ByDepth"][depth]
                        risks = instance.get("placementEffects") or []
                        if risks:
                            diagnostic = {"skinKey": key, "swf": swf_rel, "path": layer["path"],
                                          "parent": parent_id, "child": child_id, "depth": depth, "unsupported": risks}
                            export_report.setdefault("unreviewedNestedPlacements", []).append(diagnostic)
            export_report["nestedLayerUnsupportedDescendants"] += unsupported_layers
            export_report["nestedLayerCompositedDescendants"] += composited_layers
            if unsupported_layers and playback.get("nestedAnimation"):
                playback["nestedAnimation"]["unsupportedDescendantCount"] = unsupported_layers
            if composited_layers and playback.get("nestedAnimation"):
                playback["nestedAnimation"]["compositedDescendantCount"] = composited_layers
            if layer_plans and playback.get("nestedAnimation"):
                playback["nestedAnimation"]["directLayerCandidateCount"] = len(flat_layer_plans)
            layer_removals.update(removals)
            for layer in flat_layer_plans:
                layer_child_ids.add(int(layer["characterId"]))
            if layer_plans:
                layer_parent_ids.add(char_id)
            conditional_visibility = attack_mode_visible_clip_actions(timeline_controls.get(char_id) or {})
            if not conditional_visibility and len(frames) == 1 and not playback.get("nestedAnimation"):
                conditional_visibility = initially_hidden_clip_actions(timeline_controls.get(char_id) or {})
            if conditional_visibility:
                conditional_parent_ids.add(char_id)
                for removal in conditional_visibility.get("neutralRemovals") or []:
                    conditional_removals.add(
                        (
                            char_id,
                            int(removal["characterId"]),
                            int(removal["depth"]),
                        )
                    )
            target_context[key] = {
                "characterId": char_id,
                "frames": frames,
                "playback": playback,
                "layerPlans": layer_plans,
                "conditionalVisibility": conditional_visibility,
            }

        base_frame_dir: Path | None = None
        base_svg_dir: Path | None = None
        layer_frame_dir: Path | None = None
        layer_svg_dir: Path | None = None
        conditional_frame_dir: Path | None = None
        conditional_svg_dir: Path | None = None
        if layer_removals and static_stop_policy != "off":
            xml_path = raw_xml_export_path(tmp_dir, swf_rel)
            if xml_path.exists():
                base_xml = raw_layer_base_xml_path(tmp_dir, swf_rel)
                base_swf = raw_layer_base_swf_path(tmp_dir, swf_rel)
                removed = remove_direct_layer_children(xml_path, base_xml, layer_removals)
                if removed:
                    layer_error = xml2swf(
                        ffdec,
                        project_root,
                        base_xml,
                        base_swf,
                        swf_rel,
                        timeout_seconds,
                    )
                    if layer_error:
                        export_report["exportErrors"].append(layer_error)
                    else:
                        base_frame_dir = raw_layer_base_export_dir(tmp_dir, swf_rel)
                        base_svg_dir = raw_layer_base_svg_dir(tmp_dir, swf_rel)
                        base_error, base_fallback = export_sprites_from_swf(
                            ffdec,
                            project_root,
                            base_swf,
                            base_frame_dir,
                            f"{swf_rel}#layer-base",
                            sorted(layer_parent_ids),
                            zoom,
                            timeout_seconds,
                        )
                        if base_fallback:
                            export_report["exportFallbacks"].append(base_fallback)
                        if base_error:
                            export_report["exportErrors"].append(base_error)
                            base_frame_dir = None
                        base_svg_error, _base_svg_fallback = export_sprite_svgs_from_swf(
                            ffdec,
                            project_root,
                            base_swf,
                            base_svg_dir,
                            f"{swf_rel}#layer-base",
                            sorted(layer_parent_ids),
                            zoom,
                            timeout_seconds,
                        )
                        if base_svg_error:
                            export_report["metadataErrors"].append(base_svg_error)
                            base_svg_dir = None
                layer_frame_dir = raw_nested_layer_export_dir(tmp_dir, swf_rel)
                layer_svg_dir = raw_nested_layer_svg_dir(tmp_dir, swf_rel)
                layer_error, layer_fallback = export_sprites_from_swf(
                    ffdec,
                    project_root,
                    project_root / swf_rel,
                    layer_frame_dir,
                    f"{swf_rel}#nested-layer",
                    sorted(layer_child_ids),
                    zoom,
                    timeout_seconds,
                )
                if layer_fallback:
                    export_report["exportFallbacks"].append(layer_fallback)
                if layer_error:
                    export_report["exportErrors"].append(layer_error)
                    layer_frame_dir = None
                layer_svg_error, _layer_svg_fallback = export_sprite_svgs_from_swf(
                    ffdec,
                    project_root,
                    project_root / swf_rel,
                    layer_svg_dir,
                    f"{swf_rel}#nested-layer",
                    sorted(layer_child_ids),
                    zoom,
                    timeout_seconds,
                )
                if layer_svg_error:
                    export_report["metadataErrors"].append(layer_svg_error)
                    layer_svg_dir = None

        if conditional_removals and static_stop_policy != "off":
            xml_path = raw_xml_export_path(tmp_dir, swf_rel)
            if xml_path.exists():
                conditional_xml = raw_conditional_base_xml_path(tmp_dir, swf_rel)
                conditional_swf = raw_conditional_base_swf_path(tmp_dir, swf_rel)
                removed = remove_frame1_place_objects(xml_path, conditional_xml, conditional_removals)
                export_report["conditionalVariantRemovedPlaceObjects"] += removed
                if removed:
                    conditional_error = xml2swf(
                        ffdec,
                        project_root,
                        conditional_xml,
                        conditional_swf,
                        swf_rel,
                        timeout_seconds,
                    )
                    if conditional_error:
                        export_report["exportErrors"].append(conditional_error)
                    else:
                        conditional_frame_dir = raw_conditional_base_export_dir(tmp_dir, swf_rel)
                        conditional_svg_dir = raw_conditional_base_svg_dir(tmp_dir, swf_rel)
                        conditional_export_error, conditional_fallback = export_sprites_from_swf(
                            ffdec,
                            project_root,
                            conditional_swf,
                            conditional_frame_dir,
                            f"{swf_rel}#conditional-base",
                            sorted(conditional_parent_ids),
                            zoom,
                            timeout_seconds,
                        )
                        if conditional_fallback:
                            export_report["exportFallbacks"].append(conditional_fallback)
                        if conditional_export_error:
                            export_report["exportErrors"].append(conditional_export_error)
                            conditional_frame_dir = None
                        conditional_svg_error, _conditional_svg_fallback = export_sprite_svgs_from_swf(
                            ffdec,
                            project_root,
                            conditional_swf,
                            conditional_svg_dir,
                            f"{swf_rel}#conditional-base",
                            sorted(conditional_parent_ids),
                            zoom,
                            timeout_seconds,
                        )
                        if conditional_svg_error:
                            export_report["metadataErrors"].append(conditional_svg_error)
                            conditional_svg_dir = None

        for key, context in target_context.items():
            char_id = int(context["characterId"])
            playback = context["playback"]
            layer_plans = context["layerPlans"]
            conditional_visibility = context.get("conditionalVisibility")
            frames = context["frames"]
            if key in reviewed_keys and hashlib.sha256((project_root / swf_rel).read_bytes()).hexdigest() != source_digest:
                raise ValueError(f"{swf_rel}: source changed during the placement bake")
            if key in reviewed_keys and not (base_frame_dir and base_svg_dir and layer_frame_dir and layer_svg_dir
                    and find_exported_frame_paths_in_dir(base_frame_dir, char_id)
                    and find_exported_svg_paths_in_dir(base_svg_dir, char_id)):
                raise ValueError(f"{key}: incomplete FFDec base/layer exports")
            selected_layer_png, selected_layer_svg = layer_frame_dir, layer_svg_dir
            if key == CRIMSON_KEY:
                if not (base_frame_dir and base_svg_dir and find_exported_frame_paths_in_dir(base_frame_dir, char_id)
                        and find_exported_svg_paths_in_dir(base_svg_dir, char_id)):
                    raise ValueError("Crimson Queen requires the independently stripped static base")
                selected_layer_png, selected_layer_svg = crimson_parent_space_frames(
                    ffdec, project_root, tmp_dir, swf_rel, char_id, source_digest, layer_plans, zoom, timeout_seconds)
            origins = svg_frame_origins(find_exported_svg_paths(tmp_dir, swf_rel, char_id))
            if layer_plans and base_frame_dir:
                base_frames = find_exported_frame_paths_in_dir(base_frame_dir, char_id)
                if base_frames:
                    frames = base_frames
                    origins = svg_frame_origins(find_exported_svg_paths_in_dir(base_svg_dir, char_id)) if base_svg_dir else origins
            frames_to_write = frames[:1] if parent_timeline_collapses(playback) else frames
            file_prefix = safe_key(key)
            frame_entries = exported_frame_entries(
                frames_to_write,
                asset_dir,
                asset_dir_name,
                file_prefix,
                no_write,
                origins,
                export_report,
            )
            if layer_plans and base_frame_dir and selected_layer_png and selected_layer_svg:
                attach_direct_layer_exports(
                    playback,
                    layer_plans,
                    selected_layer_png,
                    selected_layer_svg,
                    asset_dir,
                    asset_dir_name,
                    file_prefix,
                    no_write,
                    zoom,
                    fps,
                    export_report,
                )
            expression_plan = (expression_plans or {}).get(key)
            expression_referenced_names: set[str] = set()
            if expression_plan:
                expression_referenced_names = attach_expression_entries(
                    manifest["skinKeys"][key],
                    key,
                    expression_plan,
                    frames,
                    frames_to_write,
                    frame_entries,
                    asset_dir,
                    asset_dir_name,
                    file_prefix,
                    no_write,
                    origins,
                    export_report,
                )
            runtime_variants: dict[str, Any] = {}
            if conditional_visibility and conditional_frame_dir:
                variant_frames = find_exported_frame_paths_in_dir(conditional_frame_dir, char_id)
                if variant_frames:
                    variant_origins = (
                        svg_frame_origins(find_exported_svg_paths_in_dir(conditional_svg_dir, char_id))
                        if conditional_svg_dir
                        else origins
                    )
                    variant_frames_to_write = (
                        variant_frames[:1] if parent_timeline_collapses(playback) else variant_frames
                    )
                    variant_entries = exported_frame_entries(
                        variant_frames_to_write,
                        asset_dir,
                        asset_dir_name,
                        f"{file_prefix}_neutral",
                        no_write,
                        variant_origins,
                        export_report,
                    )
                    variant_timeline_entries = compressed_timeline_entries(
                        variant_entries,
                        export_report,
                        owner=f"{key}#neutral",
                        identity_keys=DRESSUP_TIMELINE_IDENTITY_KEYS,
                    )
                    variant_playback = dict(playback)
                    variant_playback["conditionalVariant"] = "neutral"
                    runtime_variants["neutral"] = {
                        "export": export_metadata(
                            variant_entries,
                            zoom,
                            fps,
                            variant_playback,
                            variant_timeline_entries,
                        ),
                        "frames": variant_entries,
                    }
                    if len(variant_timeline_entries) < len(variant_entries):
                        runtime_variants["neutral"]["timelineFrames"] = variant_timeline_entries
                    if conditional_visibility.get("property") == "initialVisibility":
                        # No light-state input exists in static dressup consumers.
                        # Use the unloaded/off image as the default, including its
                        # own bounds and registration point, not a runtime variant.
                        frame_entries = variant_entries
                        playback["hiddenOnLoadCount"] = len(conditional_visibility["neutralRemovals"])
                        runtime_variants = {}
                    export_report["conditionalVariantSkinKeys"] += 1
                    export_report["conditionalVariantFrames"] += len(variant_entries)
                    export_report["conditionalVariantSamples"].append(
                        {
                            "skinKey": key,
                            "characterId": char_id,
                            "visibleWhen": conditional_visibility.get("visibleWhen"),
                            "removed": conditional_visibility.get("neutralRemovals"),
                        }
                    )
            referenced_file_names = {Path(entry["uri"]).name for entry in frame_entries}
            referenced_file_names.update(expression_referenced_names)
            for variant in runtime_variants.values():
                referenced_file_names.update(Path(entry["uri"]).name for entry in variant.get("frames") or [])
            export_report["purgedStaleFrames"] += purge_unreferenced_frame_files(
                asset_dir,
                file_prefix,
                referenced_file_names,
                no_write,
            )
            note_static_collapse(export_report, key, char_id, playback)
            note_nested_animation(export_report, key, char_id, playback)
            timeline_entries = compressed_timeline_entries(
                frame_entries,
                export_report,
                owner=key,
                identity_keys=DRESSUP_TIMELINE_IDENTITY_KEYS,
            )
            skin_entry = manifest["skinKeys"][key]
            skin_entry["bakeProvenance"] = {
                "source": swf_rel, "sourceSha256": source_digest, "rootId": char_id,
                "linkage": key if key in symbol_maps[swf_rel] else skin_entry["asset"]["symbolName"],
            }
            skin_entry["export"] = export_metadata(frame_entries, zoom, fps, playback, timeline_entries)
            skin_entry["frames"] = frame_entries
            if runtime_variants:
                skin_entry["runtimeVariants"] = runtime_variants
                skin_entry["conditionalVisibility"] = {
                    field: value
                    for field, value in (conditional_visibility or {}).items()
                    if field != "neutralRemovals"
                }
            else:
                skin_entry.pop("runtimeVariants", None)
                skin_entry.pop("conditionalVisibility", None)
            if not expression_plan:
                # 本轮重导出但未带表情计划：清掉可能由增量 preserve 留下的旧映射，
                # 避免 expressions 与全新 frames/uri 失配后还自称有效。
                skin_entry.pop("expressions", None)
                skin_entry.pop("defaultExpression", None)
                skin_entry.pop("expressionSource", None)
            if len(timeline_entries) < len(frame_entries):
                skin_entry["timelineFrames"] = timeline_entries
            else:
                skin_entry.pop("timelineFrames", None)
            export_report["exportedSkinKeys"] += 1
            export_report["exportedFrames"] += len(frame_entries)

    if export_basics:
        export_basic_assets(
            manifest,
            export_report,
            project_root,
            asset_dir,
            asset_dir_name,
            tmp_dir,
            ffdec,
            zoom,
            no_write,
            fps,
            symbol_maps,
            timeout_seconds,
        )

    for list_key in (
        "missingSymbol",
        "missingBasicSymbol",
        "symbolErrors",
        "exportErrors",
        "metadataErrors",
        "exportFallbacks",
        "missingFrame",
        "missingBasicFrame",
        "timelineScriptErrors",
        "spriteGraphErrors",
        "staticStopSamples",
        "nestedAnimationSamples",
        "missingNestedLayerFrame",
        "timelineCompressionSamples",
        "conditionalVariantSamples",
        "missingExpressionFrame",
    ):
        export_report[list_key] = export_report[list_key][:200]
    report["assetExport"] = export_report
    report["counts"]["exportedSkinKeys"] = export_report["exportedSkinKeys"]
    report["counts"]["exportedFrames"] = export_report["exportedFrames"]
    report["counts"]["exportedBasicKeys"] = export_report["exportedBasicKeys"]
    report["counts"]["exportedBasicFrames"] = export_report["exportedBasicFrames"]
    report["counts"]["metadataErrors"] = len(export_report["metadataErrors"])
    report["counts"]["timelineScriptErrors"] = len(export_report["timelineScriptErrors"])
    report["counts"]["spriteGraphErrors"] = len(export_report["spriteGraphErrors"])
    report["counts"]["staticStopSkinKeys"] = export_report["staticStopSkinKeys"]
    report["counts"]["staticStopCollapsedFrames"] = export_report["staticStopCollapsedFrames"]
    report["counts"]["purgedStaleFrames"] = export_report["purgedStaleFrames"]
    report["counts"]["nestedAnimationSkinKeys"] = export_report["nestedAnimationSkinKeys"]
    report["counts"]["nestedLayerUnsupportedDescendants"] = export_report["nestedLayerUnsupportedDescendants"]
    report["counts"]["nestedLayerCompositedDescendants"] = export_report["nestedLayerCompositedDescendants"]
    report["counts"]["exportedNestedLayerKeys"] = export_report["exportedNestedLayerKeys"]
    report["counts"]["exportedNestedLayerFrames"] = export_report["exportedNestedLayerFrames"]
    report["counts"]["uniqueFrameImages"] = export_report["uniqueFrameImages"]
    report["counts"]["duplicateFrameRefs"] = export_report["duplicateFrameRefs"]
    report["counts"]["timelineLogicalFrames"] = export_report["timelineLogicalFrames"]
    report["counts"]["timelineFrameEntries"] = export_report["timelineFrameEntries"]
    report["counts"]["timelineCompressedFrameRefs"] = export_report["timelineCompressedFrameRefs"]
    report["counts"]["conditionalVariantSkinKeys"] = export_report["conditionalVariantSkinKeys"]
    report["counts"]["conditionalVariantFrames"] = export_report["conditionalVariantFrames"]
    report["counts"]["conditionalVariantRemovedPlaceObjects"] = export_report["conditionalVariantRemovedPlaceObjects"]
    report["counts"]["expressionSkinKeys"] = export_report["expressionSkinKeys"]
    report["counts"]["expressionFrames"] = export_report["expressionFrames"]
    report["counts"]["expressionFrameImages"] = export_report["expressionFrameImages"]
    report["counts"]["missingExpressionFrame"] = len(export_report["missingExpressionFrame"])
    attach_animation_summary(manifest, report)


def export_basic_assets(
    manifest: dict[str, Any],
    export_report: dict[str, Any],
    project_root: Path,
    asset_dir: Path,
    asset_dir_name: str,
    tmp_dir: Path,
    ffdec: Path,
    zoom: int,
    no_write: bool,
    fps: float,
    symbol_maps: dict[str, dict[str, int]],
    timeout_seconds: int | None = None,
) -> None:
    holders_by_source: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for swf_rel, holder in iter_basic_holders_by_source(manifest):
        linkage_id = holder["basic"].get("linkageId")
        if linkage_id:
            holders_by_source.setdefault(swf_rel, {}).setdefault(linkage_id, []).append(holder)
    if not holders_by_source:
        return

    for swf_rel in sorted(holders_by_source):
        by_linkage = holders_by_source[swf_rel]
        file_prefix_base = "basic_battle" if swf_rel == "flashswf/arts/things0.swf" else "basic"
        if swf_rel not in symbol_maps:
            symbol_map, error = load_symbol_class(ffdec, project_root, tmp_dir, swf_rel, timeout_seconds)
            symbol_maps[swf_rel] = symbol_map
            if error:
                export_report["symbolErrors"].append(error)
        symbol_map = symbol_maps[swf_rel]

        targets: list[tuple[str, int]] = []
        for linkage_id in sorted(by_linkage):
            char_id = symbol_map.get(linkage_id)
            if char_id is None:
                export_report["missingBasicSymbol"].append({"linkageId": linkage_id, "swf": swf_rel})
                continue
            targets.append((linkage_id, char_id))
            export_report["resolvedBasicKeys"] += 1
        if not targets:
            continue

        error, fallback = export_sprites(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            [char_id for _, char_id in targets],
            zoom,
            timeout_seconds,
        )
        if fallback:
            export_report["exportFallbacks"].append(fallback)
        if error:
            export_report["exportErrors"].append(error)
        metadata_error, _metadata_fallback = export_sprite_svgs(
            ffdec,
            project_root,
            tmp_dir,
            swf_rel,
            [char_id for _, char_id in targets],
            zoom,
            timeout_seconds,
        )
        if metadata_error:
            export_report["metadataErrors"].append(metadata_error)

        for linkage_id, char_id in targets:
            frames = find_exported_frame_paths(tmp_dir, swf_rel, char_id)
            if not frames:
                export_report["missingBasicFrame"].append(
                    {"linkageId": linkage_id, "swf": swf_rel, "characterId": char_id}
                )
                continue
            origins = svg_frame_origins(find_exported_svg_paths(tmp_dir, swf_rel, char_id))
            file_prefix = f"{file_prefix_base}_{safe_key(linkage_id)}"
            frame_entries = exported_frame_entries(
                frames,
                asset_dir,
                asset_dir_name,
                file_prefix,
                no_write,
                origins,
                export_report,
            )
            referenced_file_names = {Path(entry["uri"]).name for entry in frame_entries}
            export_report["purgedStaleFrames"] += purge_unreferenced_frame_files(
                asset_dir,
                file_prefix,
                referenced_file_names,
                no_write,
            )
            timeline_entries = compressed_timeline_entries(
                frame_entries,
                export_report,
                owner=f"basic:{swf_rel}:{linkage_id}",
                identity_keys=DRESSUP_TIMELINE_IDENTITY_KEYS,
            )
            metadata = export_metadata(frame_entries, zoom, fps, timeline_entries=timeline_entries)
            for holder in by_linkage[linkage_id]:
                holder["basic"]["export"] = metadata
                holder["basic"]["frames"] = frame_entries
                if len(timeline_entries) < len(frame_entries):
                    holder["basic"]["timelineFrames"] = timeline_entries
                else:
                    holder["basic"].pop("timelineFrames", None)
            export_report["exportedBasicKeys"] += 1
            export_report["exportedBasicFrames"] += len(frame_entries)


def attach_animation_summary(manifest: dict[str, Any], report: dict[str, Any]) -> None:
    animated: list[dict[str, Any]] = []
    static_collapsed: list[dict[str, Any]] = []
    nested_animation: list[dict[str, Any]] = []
    for key, entry in manifest["skinKeys"].items():
        export = entry.get("export") or {}
        frame_count = int(export.get("frameCount") or 0)
        nested = export.get("nestedAnimation")
        if nested:
            layers = nested.get("layers") or []
            nested_animation.append(
                {
                    "skinKey": key,
                    "playback": export.get("playback"),
                    "frameCount": frame_count,
                    "sourceFrameCount": export.get("sourceFrameCount"),
                    "descendantCount": nested.get("descendantCount"),
                    "maxDescendantFrameCount": nested.get("maxDescendantFrameCount"),
                    "layerCount": len(layers),
                    "strategy": nested.get("strategy"),
                    "unsupportedDescendantCount": nested.get("unsupportedDescendantCount", 0),
                    "compositedDescendantCount": nested.get("compositedDescendantCount", 0),
                    "uses": entry.get("uses", []),
                    "uri": export.get("uri"),
                }
            )
        if frame_count > 1:
            animated.append(
                {
                    "skinKey": key,
                    "frameCount": frame_count,
                    "playback": export.get("playback"),
                    "uses": entry.get("uses", []),
                    "uri": export.get("uri"),
                }
            )
        elif int(export.get("sourceFrameCount") or 0) > 1:
            static_collapsed.append(
                {
                    "skinKey": key,
                    "sourceFrameCount": export.get("sourceFrameCount"),
                    "playback": export.get("playback"),
                    "staticReason": export.get("staticReason"),
                    "nestedAnimation": bool(nested),
                    "uses": entry.get("uses", []),
                    "uri": export.get("uri"),
                }
            )
    animated.sort(key=lambda item: (-item["frameCount"], item["skinKey"]))
    static_collapsed.sort(key=lambda item: (-int(item["sourceFrameCount"] or 0), item["skinKey"]))
    nested_animation.sort(
        key=lambda item: (-int(item["maxDescendantFrameCount"] or 0), item["skinKey"])
    )
    report["counts"]["animatedSkinKeys"] = len(animated)
    report["counts"]["staticCollapsedSkinKeys"] = len(static_collapsed)
    report["counts"]["nestedAnimationSkinKeys"] = len(nested_animation)
    report["animatedSkinKeys"] = animated[:200]
    report["staticCollapsedSkinKeys"] = static_collapsed[:200]
    report["nestedAnimationSkinKeys"] = nested_animation[:200]

    # P2: 增量运行只把以下 6 个计数累加到本次导出的子集上（相对全量可差 ~78x），
    # 与上方按全量 manifest 计算的 animatedSkinKeys 等不同 scope。此处用 manifest
    # 里持久化的 frames/timelineFrames 在全量上重算，使 report.counts 同一 scope。
    unique_frame_images = 0
    duplicate_frame_refs = 0
    timeline_logical_frames = 0
    timeline_frame_entries = 0
    timeline_compressed_refs = 0
    exported_frames = 0

    def _tally_frames(frames: Any, timeline: Any) -> tuple[int, int, int]:
        frame_list = frames if isinstance(frames, list) else []
        logical = len(frame_list)
        dup = sum(1 for frame in frame_list if isinstance(frame, dict) and "duplicateOfFrame" in frame)
        unique = logical - dup
        timeline_list = timeline if isinstance(timeline, list) else frame_list
        timeline_len = len(timeline_list)
        return unique, dup, timeline_len

    for entry in manifest["skinKeys"].values():
        frames = entry.get("frames")
        if not isinstance(frames, list):
            continue
        unique, dup, timeline_len = _tally_frames(frames, entry.get("timelineFrames"))
        unique_frame_images += unique
        duplicate_frame_refs += dup
        timeline_logical_frames += len(frames)
        timeline_frame_entries += timeline_len
        timeline_compressed_refs += len(frames) - timeline_len
        exported_frames += len(frames)

    # 基本款（rig holder 裸体兜底）帧同样喂给 dedupe / timeline 计数，但不计入
    # exportedFrames（那是 exportedBasicFrames 的范畴）。按 basic 身份去重，避免共享
    # 同一连接的多个 holder 重复计数（与按连接导出一次的增量逻辑一致）。
    seen_basic: set[tuple[Any, ...]] = set()
    for holder in iter_rig_holders(manifest):
        basic = holder.get("basic")
        if not isinstance(basic, dict):
            continue
        frames = basic.get("frames")
        if not isinstance(frames, list):
            continue
        identity = holder_basic_identity(holder)
        if identity is not None:
            if identity in seen_basic:
                continue
            seen_basic.add(identity)
        unique, dup, timeline_len = _tally_frames(frames, basic.get("timelineFrames"))
        unique_frame_images += unique
        duplicate_frame_refs += dup
        timeline_logical_frames += len(frames)
        timeline_frame_entries += timeline_len
        timeline_compressed_refs += len(frames) - timeline_len

    report["counts"]["uniqueFrameImages"] = unique_frame_images
    report["counts"]["duplicateFrameRefs"] = duplicate_frame_refs
    report["counts"]["timelineLogicalFrames"] = timeline_logical_frames
    report["counts"]["timelineFrameEntries"] = timeline_frame_entries
    report["counts"]["timelineCompressedFrameRefs"] = timeline_compressed_refs
    report["counts"]["exportedFrames"] = exported_frames


def collect_entry_asset_uris(entry: dict[str, Any]) -> set[str]:
    uris: set[str] = set()

    def collect_frames(owner: dict[str, Any]) -> None:
        for field in ("frames", "timelineFrames"):
            for frame in owner.get(field) or []:
                uri = frame.get("uri")
                if isinstance(uri, str):
                    uris.add(uri)
        export = owner.get("export") or {}
        for field in ("frames", "timelineFrames"):
            for frame in export.get(field) or []:
                uri = frame.get("uri")
                if isinstance(uri, str):
                    uris.add(uri)
        for frame in (owner.get("expressions") or {}).values():
            uri = frame.get("uri") if isinstance(frame, dict) else None
            if isinstance(uri, str):
                uris.add(uri)
        nested = export.get("nestedAnimation") or owner.get("nestedAnimation") or {}
        for layer in nested.get("layers") or []:
            collect_frames(layer)

    collect_frames(entry)
    for variant in (entry.get("runtimeVariants") or {}).values():
        if isinstance(variant, dict):
            collect_frames(variant)
    return uris


def collect_manifest_asset_uris(manifest: dict[str, Any], asset_dir_name: str) -> set[str]:
    prefix = f"{asset_dir_name.strip('/')}/"
    uris: set[str] = set()
    for skin in (manifest.get("skinKeys") or {}).values():
        uris.update(collect_entry_asset_uris(skin))
    for holder in iter_basic_holders(manifest):
        basic = holder.get("basic") or {}
        uris.update(collect_entry_asset_uris(basic))
    return {
        uri
        for uri in uris
        if uri.startswith(prefix) and not uri.startswith(("http:", "https:", "data:", "blob:", "/"))
    }


def prune_orphan_asset_files(
    manifest: dict[str, Any],
    output_dir: Path,
    asset_dir_name: str,
    no_write: bool,
) -> tuple[int, list[str]]:
    asset_dir = output_dir / asset_dir_name
    if no_write or not asset_dir.exists():
        return 0, []
    referenced = collect_manifest_asset_uris(manifest, asset_dir_name)
    purged: list[str] = []
    for path in sorted(asset_dir.glob("*.png")):
        rel = path.relative_to(output_dir).as_posix()
        if rel in referenced:
            continue
        path.unlink()
        purged.append(rel)
    return len(purged), purged[:40]


def basic_exports_missing(manifest: dict[str, Any], existing_manifest: dict[str, Any] | None) -> bool:
    if existing_manifest is None:
        return True
    exported_linkage: set[str] = set()
    for holder in iter_basic_holders(existing_manifest):
        basic = holder.get("basic") or {}
        linkage_id = basic.get("linkageId") or ""
        if linkage_id and basic.get("export") and basic.get("frames"):
            exported_linkage.add(linkage_id)
    for holder in iter_basic_holders(manifest):
        linkage_id = ((holder.get("basic") or {}).get("linkageId") or "")
        if linkage_id and linkage_id not in exported_linkage:
            return True
    return False


def refresh_basic_assets(args, project_root, output_dir, stage, inputs, manifest, report, existing_manifest):
    if (existing_manifest is None or not args.export_assets or args.expressions_only
            or args.export_missing_assets or args.prune_orphan_assets or args.limit
            or args.name or args.skip_basic_assets):
        raise SystemExit(
            "--basic-assets-only requires an existing manifest and --export-assets; "
            "no name/skip-basic-assets/expressions-only/export-missing-assets/prune-orphan-assets/limit flags."
        )
    ffdec = resolve_path(args.ffdec, project_root)
    if not ffdec.exists():
        raise SystemExit(f"Missing FFDec CLI: {ffdec}")
    tmp_dir = resolve_path(args.tmp_dir, project_root)
    validate_tmp_dir(tmp_dir, project_root)
    if tmp_dir.exists():
        remove_tree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    asset_dir = stage / args.asset_dir
    if not args.no_write:
        asset_dir.mkdir(parents=True, exist_ok=True)
    basic_sources = {
        project_root / "flashswf/UI/对话框界面.swf",
        project_root / "flashswf/arts/things0.swf",
    }
    inputs.update(bake_guard.snapshot(basic_sources))
    prefix = args.asset_dir.rstrip("/") + "/"
    old_basic_uris = {uri for holder in iter_basic_holders(existing_manifest)
                      for uri in collect_entry_asset_uris(holder.get("basic") or {})}
    old_basic_images = {output_dir / uri for uri in old_basic_uris if uri.startswith(prefix)}
    if not args.no_write:
        inputs.update(bake_guard.snapshot({path for path in old_basic_images if path.is_file()}))
    export_report = new_export_report()
    export_basic_assets(
        manifest,
        export_report,
        project_root,
        asset_dir,
        args.asset_dir,
        tmp_dir,
        ffdec,
        args.zoom,
        args.no_write,
        args.fps,
        {},
        args.ffdec_timeout_seconds,
    )
    # A holder whose basic linkage already stayed unexported in the existing manifest
    # is not a new regression of this refresh; a previously exported one turning missing is.
    previously_exported = {
        (swf_rel, (holder.get("basic") or {}).get("linkageId"))
        for swf_rel, holder in iter_basic_holders_by_source(existing_manifest)
        if (holder.get("basic") or {}).get("export")
    }
    export_report["missingBasicSymbol"] = [
        entry for entry in export_report["missingBasicSymbol"]
        if (entry.get("swf"), entry.get("linkageId")) in previously_exported
    ]
    errors = bake_guard.publication_errors({"assetExport": export_report})
    if errors:
        raise bake_guard.Quarantined(errors)
    if not args.no_write:
        previous_by_source: dict[tuple[str, str], dict[str, Any]] = {}
        for swf_rel, holder in iter_basic_holders_by_source(existing_manifest):
            basic = holder.get("basic") or {}
            linkage_id = basic.get("linkageId") or ""
            if linkage_id and (swf_rel, linkage_id) not in previous_by_source:
                previous_by_source[(swf_rel, linkage_id)] = basic
        canonical_dir = project_root / "launcher/web/assets/dressup"
        for swf_rel, holder in iter_basic_holders_by_source(manifest):
            basic = holder.get("basic") or {}
            linkage_id = basic.get("linkageId") or ""
            previous = previous_by_source.get((swf_rel, linkage_id))
            if previous and basic.get("export"):
                bake_guard.retain_identical_uris(
                    basic,
                    collect_entry_asset_uris(basic),
                    collect_entry_asset_uris(previous),
                    stage,
                    (output_dir, canonical_dir),
                )
        new_uris = collect_manifest_asset_uris(manifest, args.asset_dir)
        if asset_dir.exists():
            for image in asset_dir.glob("*.png"):
                if image.relative_to(stage).as_posix() not in new_uris:
                    image.unlink()
        retired_uris = sorted(uri for uri in old_basic_uris - new_uris if uri.startswith(prefix))
        export_report["retiredImageUris"] = retired_uris
        retire_images = {uri: inputs[output_dir / uri] for uri in retired_uris
                         if inputs.get(output_dir / uri)}
        report["assetExport"] = {**(report.get("assetExport") or {}), **export_report}
        counts = report.setdefault("counts", {})
        counts.update({
            "exportedBasicKeys": export_report["exportedBasicKeys"],
            "exportedBasicFrames": export_report["exportedBasicFrames"],
            "metadataErrors": len(export_report["metadataErrors"]),
            "retiredBasicImageCount": len(retire_images),
        })
        write_json(stage / "manifest.json", manifest)
        write_json(stage / "report.json", report)
        bake_guard.promote(stage, output_dir, args.asset_dir, lambda: bake_guard.verify_snapshot(inputs), retire_images)
    if not args.keep_tmp and tmp_dir.exists():
        remove_tree(tmp_dir, required=False)
    print(json.dumps(report.get("counts", {}), ensure_ascii=False, indent=2))
    return 0


def build_candidate(args, project_root, output_dir, stage, inputs):
    genders = genders_from_arg(args.genders)
    tmp_dir = resolve_path(args.tmp_dir, project_root)
    preserved_skin_exports = 0
    preserved_basic_exports = 0
    export_basics_ran = False
    old_selected_uris = set()
    existing_manifest: dict[str, Any] | None = None
    existing_manifest_path = output_dir / "manifest.json"
    if existing_manifest_path.exists():
        existing_manifest = json.loads(existing_manifest_path.read_text(encoding="utf-8-sig"))
    historical = existing_manifest
    canonical_manifest = project_root / "launcher/web/assets/dressup/manifest.json"
    if historical is None and canonical_manifest.exists():
        historical = json.loads(canonical_manifest.read_bytes())
    if args.audit_nested_sources:
        if historical is None:
            raise ValueError("Missing dressup manifest to audit")
        current = {"skinKeys": {key: {"asset": asset} for key, asset in load_asset_map(project_root).items()}}
        records = bake_guard.source_audit(project_root, historical, current, set(args.name) or None)
        print(json.dumps({"records": records, "quarantined": [r for r in records if "reason" in r]},
                         ensure_ascii=False, indent=2))
        return 0
    if args.basic_assets_only:
        if (existing_manifest is None or not args.export_assets or args.expressions_only
                or args.export_missing_assets or args.prune_orphan_assets or args.limit
                or args.name or args.skip_basic_assets):
            raise SystemExit(
                "--basic-assets-only requires an existing manifest and --export-assets; "
                "no name/skip-basic-assets/expressions-only/export-missing-assets/prune-orphan-assets/limit flags."
            )
        manifest = copy.deepcopy(existing_manifest)
        manifest["generatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        old_report = output_dir / "report.json"
        report = json.loads(old_report.read_text(encoding="utf-8-sig")) if old_report.exists() else {"counts": {}}
        return refresh_basic_assets(args, project_root, output_dir, stage, inputs, manifest, report, existing_manifest)
    if args.expressions_only:
        if (existing_manifest is None or not args.export_assets or not args.export_expressions
                or not args.skip_basic_assets or args.export_missing_assets or args.prune_orphan_assets
                or args.limit or not args.name or not set(args.name).issubset(EXPRESSION_SKIN_KEYS)):
            raise SystemExit("--expressions-only requires an existing manifest, explicit face names, --export-assets --export-expressions --skip-basic-assets; no missing/prune/limit sweep.")
        manifest = copy.deepcopy(existing_manifest)
        manifest["generatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        current_assets = load_asset_map(project_root)
        for key in args.name:
            if key in manifest["skinKeys"]:
                manifest["skinKeys"][key]["asset"] = current_assets.get(key)
        old_report = output_dir / "report.json"
        report = json.loads(old_report.read_text(encoding="utf-8-sig")) if old_report.exists() else {"counts": {}}
    elif args.export_assets and args.name and args.skip_basic_assets and not args.export_missing_assets and existing_manifest is not None:
        # Re-select these skins from current item/linkage data. Unrelated rigs need
        # neither rebuilding nor replacing when refreshing a named skin.
        items, raw_skins = load_items(project_root, genders)
        manifest = {"skinKeys": finalize_skin_keys(raw_skins, load_asset_map(project_root)), "items": items,
                    "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        old_report = output_dir / "report.json"
        report = json.loads(old_report.read_bytes()) if old_report.is_file() else {"counts": {}}
    else:
        manifest, report = build_manifest(project_root, genders)
    expression_plans = load_expression_plans(args, project_root, manifest, report)
    if args.export_assets:
        export_names = set(args.name)
        missing_export_targets: list[str] = []
        ffdec = resolve_path(args.ffdec, project_root)
        tools = bake_guard.tool_files(project_root, ffdec)
        tool_identity = {name: inputs[path] for name, path in tools.items()}
        tool_identity["Pillow"] = getattr(Image, "__version__", None)
        tool_identity["webRenderer"] = inputs[project_root / "launcher/web/modules/dressup-doll-renderer.js"]
        recipe = {"zoom": args.zoom, "fps": args.fps, "staticStopPolicy": args.static_stop_policy,
                  "toolSha256": bake_guard.evidence_digest(tool_identity)}
        if args.export_missing_assets:
            missing_export_targets = missing_export_skin_keys(manifest, existing_manifest, expression_plans)
            for key, entry in (existing_manifest or {}).get("skinKeys", {}).items():
                proof = entry.get("bakeProvenance")
                if not proof or key not in manifest["skinKeys"]:
                    continue
                swf = project_root / proof["source"]
                if swf not in inputs:
                    inputs.update(bake_guard.snapshot({swf}))
                if (any(proof.get(k) != v for k, v in recipe.items())
                        or inputs[swf] != proof["sourceSha256"]
                        or proof.get("expressionPlanSha256") != (
                            bake_guard.evidence_digest(expression_plans[key]) if key in expression_plans else None)):
                    if key not in missing_export_targets:
                        missing_export_targets.append(key)
            export_names.update(missing_export_targets)
            report.setdefault("assetExport", {})["missingExportSkinKeys"] = len(missing_export_targets)
            report.setdefault("assetExport", {})["missingExportSamples"] = missing_export_targets[:40]
            report.setdefault("counts", {})["missingExportSkinKeys"] = len(missing_export_targets)
        require_name_match = bool(export_names or args.export_missing_assets)
        target_keys = set(selected_skin_keys(manifest, export_names, args.limit, require_name_match))
        absent_names = set(args.name) - target_keys
        if absent_names and not args.limit:
            raise bake_guard.Quarantined({"unresolvedSkinKeys": sorted(absent_names)})
        source_paths = {project_root / manifest["skinKeys"][k]["asset"]["swf"] for k in target_keys}
        if not args.skip_basic_assets:
            source_paths.add(project_root / "flashswf/UI/对话框界面.swf")
        inputs.update(bake_guard.snapshot(source_paths - inputs.keys()))
        if not args.no_write:
            old_selected_uris = {uri for key in target_keys for uri in
                                 collect_entry_asset_uris((existing_manifest or {}).get("skinKeys", {}).get(key, {}))}
            reference_dirs = {output_dir, canonical_manifest.parent}
            old_images = {folder / uri for key in target_keys for folder in reference_dirs
                          for uri in collect_entry_asset_uris((historical or {}).get("skinKeys", {}).get(key, {}))}
            inputs.update(bake_guard.snapshot({p for p in old_images if p.is_file()}))
        named_update = args.name and args.skip_basic_assets and not args.export_missing_assets and existing_manifest is not None
        if existing_manifest is not None:
            # The selector intentionally skips conflicts/missing sources. That must
            # never implicitly remove or relabel an existing published export.
            bake_guard.verify_retained_sources(project_root, existing_manifest, manifest, inputs,
                                               rebuilding=target_keys, scoped=bool(named_update))
        bindings = bake_guard.source_audit(project_root, historical or {}, manifest, target_keys, include_proven=True)
        rejected = [r for r in bindings if "reason" in r]
        if rejected:
            raise bake_guard.Quarantined(rejected)
        if any(record["layerCount"] for record in bindings) and args.static_stop_policy == "off":
            raise ValueError("Cannot bypass placement analysis for existing nested skins")
        if named_update:
            changed = {key: manifest["skinKeys"][key] for key in target_keys}
            item_names = {name for entry in changed.values() for name in entry.get("items", [])}
            items = {name: manifest["items"][name] for name in item_names if name in manifest["items"]}
            updated_at = manifest["generatedAt"]
            manifest = copy.deepcopy(existing_manifest)
            manifest["generatedAt"] = updated_at
            manifest["skinKeys"].update(changed)
            manifest["items"].update(items)
            old_report_path = output_dir / "report.json"
            if old_report_path.is_file():
                report = json.loads(old_report_path.read_bytes())
            preserved_skin_exports = sum(bool(v.get("export")) for k, v in manifest["skinKeys"].items() if k not in target_keys)
        elif (export_names or args.limit > 0 or args.export_missing_assets) and existing_manifest is not None:
            preserved_skin_exports = preserve_incremental_skin_exports(
                manifest,
                existing_manifest,
                target_keys,
            )
        export_basics_ran = (not args.skip_basic_assets
                             and not (args.export_missing_assets
                                      and not basic_exports_missing(manifest, existing_manifest)))
        export_skin_assets(
            manifest,
            report,
            project_root,
            stage,
            args.asset_dir,
            tmp_dir,
            resolve_path(args.ffdec, project_root),
            args.zoom,
            export_names,
            args.limit,
            require_name_match,
            args.no_write,
            args.fps,
            args.static_stop_policy,
            args.ffdec_timeout_seconds,
            export_basics=export_basics_ran,
            expression_plans=expression_plans,
        )
        errors = bake_guard.publication_errors(report)
        if errors:
            raise bake_guard.Quarantined(errors)
        if not args.no_write:
            superseded_uris = set()
            expected_bindings = {binding["skinKey"]: binding for binding in bindings}
            for key in sorted(target_keys):
                entry = manifest["skinKeys"][key]
                proof = entry["bakeProvenance"]
                if inputs[project_root / proof["source"]] != proof["sourceSha256"]:
                    raise ValueError("SWF changed during export: " + proof["source"])
                binding = expected_bindings.get(key)
                if binding and (binding["resolvedRoot"] != proof["rootId"]
                                or binding["sourceSha256"] != proof["sourceSha256"]):
                    raise bake_guard.Quarantined({"skinKey": key, "reason": "FFDecBindingMismatch",
                                                  "binding": binding, "exportedRoot": proof["rootId"]})
                previous = (historical or {}).get("skinKeys", {}).get(key, {})
                superseded_uris.update(bake_guard.retain_identical_uris(
                    entry, collect_entry_asset_uris(entry), collect_entry_asset_uris(previous),
                    stage, (output_dir, canonical_manifest.parent)))
                images = {}
                for uri in sorted(collect_entry_asset_uris(entry)):
                    path = stage / uri
                    pixel_hash = frame_pixel_digest(path)
                    if not pixel_hash.startswith("rgba:"):
                        raise ValueError("Cannot decode RGBA for " + uri)
                    # The reviewed RGB recipe already names frames by decoded pixels.
                    # Keep their delivered encoding when another Pillow produces the same image.
                    retained = output_dir / uri
                    if not retained.exists() and existing_manifest is not None:
                        retained = canonical_manifest.parent / uri
                    if (key in REVIEWED_BODY_EFFECT_KEYS and retained.is_file()
                            and frame_pixel_digest(retained) == pixel_hash):
                        shutil.copy2(retained, path)
                    images[uri] = {"fileSha256": bake_guard.digest(path),
                                   "rgbaSha256": pixel_hash.removeprefix("rgba:")}
                placements = (entry["export"].get("nestedAnimation") or {}).get("layers") or []
                proof.update(recipe, placements=list(bake_guard.placement_records(placements)), images=images)
                if key in expression_plans:
                    proof["expressionPlanSha256"] = bake_guard.evidence_digest(expression_plans[key])
            report.setdefault("assetExport", {})["toolIdentity"] = tool_identity
            report.setdefault("bakeToolchains", {})[recipe["toolSha256"]] = tool_identity
            if superseded_uris:
                for uri in superseded_uris - collect_manifest_asset_uris(manifest, args.asset_dir):
                    (stage / uri).unlink()
                attach_animation_summary(manifest, report)
            if args.export_missing_assets:
                report["assetExport"]["missingExportSkinKeys"] = len(missing_export_targets)
                report["assetExport"]["missingExportSamples"] = sorted(missing_export_targets)[:40]
        if preserved_skin_exports:
            report.setdefault("assetExport", {})["preservedSkinKeyExports"] = preserved_skin_exports
            report.setdefault("counts", {})["preservedSkinKeyExports"] = preserved_skin_exports
    elif existing_manifest is not None:
        bake_guard.verify_retained_sources(project_root, existing_manifest, manifest, inputs)
        preserved_skin_exports = preserve_incremental_skin_exports(
            manifest,
            existing_manifest,
            set(),
        )
        if preserved_skin_exports:
            report.setdefault("assetExport", {})["preservedSkinKeyExports"] = preserved_skin_exports
            report.setdefault("counts", {})["preservedSkinKeyExports"] = preserved_skin_exports
    if existing_manifest is not None and not (args.export_assets and named_update) and not export_basics_ran:
        preserved_basic_exports = preserve_basic_holder_exports(manifest, existing_manifest)
        if preserved_basic_exports:
            report.setdefault("assetExport", {})["preservedBasicHolderExports"] = preserved_basic_exports
            report.setdefault("counts", {})["preservedBasicHolderExports"] = preserved_basic_exports
    if not args.export_assets:
        attach_animation_summary(manifest, report)
    retired = (old_selected_uris - collect_manifest_asset_uris(manifest, args.asset_dir)
               if old_selected_uris else set())
    if args.prune_orphan_assets:
        referenced = collect_manifest_asset_uris(manifest, args.asset_dir)
        orphans = sorted(p for p in (output_dir / args.asset_dir).glob("*.png")
                         if p.relative_to(output_dir).as_posix() not in referenced)
        purged, samples = len(orphans), [p.relative_to(output_dir).as_posix() for p in orphans[:40]]
        retired.update(p.relative_to(output_dir).as_posix() for p in orphans)
        report.setdefault("assetExport", {})["orphanAssetsPurged"] = purged
        report.setdefault("assetExport", {})["orphanAssetSamples"] = samples
        report.setdefault("counts", {})["orphanAssetsPurged"] = purged
    if not args.no_write:
        retire_images = {uri: inputs[output_dir / uri] for uri in sorted(retired)
                         if uri.startswith(args.asset_dir.rstrip("/") + "/") and inputs.get(output_dir / uri)}
        if retire_images:
            report.setdefault("assetExport", {})["retiredImageUris"] = sorted(retire_images)
        write_json(stage / "manifest.json", manifest)
        write_json(stage / "report.json", report)
        bake_guard.promote(stage, output_dir, args.asset_dir, lambda: bake_guard.verify_snapshot(inputs), retire_images)
    if args.export_assets and not args.keep_tmp and tmp_dir.exists():
        remove_tree(tmp_dir, required=False)
    print(json.dumps(report["counts"], ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    args = parse_args()
    project_root = Path(__file__).resolve().parents[1]
    global ASSET_MAP_OVERRIDE
    ASSET_MAP_OVERRIDE = resolve_path(args.asset_map, project_root) if args.asset_map else None
    output = resolve_path(args.output_dir, project_root).resolve()
    asset_dir = Path(args.asset_dir)
    if asset_dir.is_absolute() or ".." in asset_dir.parts or not asset_dir.parts:
        raise ValueError("Asset directory must be a relative subdirectory of the output")
    if args.audit_nested_sources:
        return build_candidate(args, project_root, output, output, {})
    with ExitStack() as stack:
        lock_root = project_root / "tmp/dressup-bake-locks"
        scratch = resolve_path(args.tmp_dir, project_root).resolve()
        if args.export_assets:
            validate_tmp_dir(scratch, project_root)
            stack.enter_context(bake_guard.file_lock(lock_root / (bake_guard.evidence_digest(str(scratch)) + ".lock")))
        if output == (project_root / "launcher/web/assets/dressup").resolve() and not args.no_write:
            stack.enter_context(importlib.import_module("asset-workbench.core").workspace_lock())
        if not args.no_write:
            stack.enter_context(bake_guard.file_lock(lock_root / (bake_guard.evidence_digest(str(output)) + ".lock")))
            bake_guard.recover_publication(output)
        input_paths = {ASSET_MAP_OVERRIDE or project_root / "data/items/asset_source_map.xml",
                       output / "manifest.json", output / "report.json"}
        if args.export_assets:
            input_paths.add(project_root / "launcher/web/assets/dressup/manifest.json")
        if args.prune_orphan_assets:
            input_paths.update((output / args.asset_dir).glob("*.png"))
        if args.export_assets:
            input_paths.update(bake_guard.tool_files(project_root, resolve_path(args.ffdec, project_root)).values())
            input_paths.add(project_root / "launcher/web/modules/dressup-doll-renderer.js")
        if not args.expressions_only:
            input_paths.update(project_root / p for p in presentation_input_paths(project_root))
        if args.expression_map:
            input_paths.add(resolve_path(args.expression_map, project_root))
        inputs = bake_guard.BakeInputs(input_paths)
        stage = output
        if not args.no_write:
            output.parent.mkdir(parents=True, exist_ok=True)
            stage = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix=".dressup-stage-", dir=output.parent)))
        try:
            with inputs.tracking():
                return build_candidate(args, project_root, output, stage, inputs)
        except bake_guard.Quarantined as error:
            print(str(error), file=sys.stderr)
            return 2


if __name__ == "__main__":
    raise SystemExit(main())
