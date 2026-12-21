#!/usr/bin/env python3
"""Generate the isolated E07 support class; never edit or compile production sources.

The in-memory domain/save ports and real full refresh setup are extracted from
the frozen, maintained joint test. Every adaptation has an exact occurrence
guard. The generated class uses the real authored actor and paper-doll renderer.
Scheduler/audio/UI remain declared peripheral substitutes, so this lane cannot
qualify shooting cadence, reload commits, standard entry, or real save behavior.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

BASE_COMMIT = "f568eaab27699bedbab6d2900ec5be61c3264739"
SOURCE = "scripts/类定义/org/flashNight/arki/item/CharacterBuildProductionLifecycleTest.as"
SOURCE_SHA256 = "0a3d72ec3029122952ef6159ebc3295de6dabc32e3a7d734bb27266cc455d5c3"
FIXTURE = "scripts/类定义/org/flashNight/arki/item/CharacterBuildServiceTest.as"
FIXTURE_SHA256 = "c0f70da2380d8ddf0dc8cbd62189690286c9ec1300b162dde9f496af5daccbb4"


def method(text: str, name: str) -> str:
    """Brace-aware extraction; strings and comments cannot terminate a method."""
    matches = list(re.finditer(r"    (?:private|public) static function " + re.escape(name) + r"\(", text))
    if len(matches) != 1:
        raise ValueError(f"expected exactly one method {name}, got {len(matches)}")
    start = matches[0].start()
    opening = text.index("{", matches[0].end())
    depth = 0
    quote = None
    line_comment = block_comment = False
    escaped = False
    i = opening
    while i < len(text):
        c, nxt = text[i], text[i:i + 2]
        if line_comment:
            if c == "\n":
                line_comment = False
        elif block_comment:
            if nxt == "*/":
                block_comment = False
                i += 1
        elif quote:
            if escaped:
                escaped = False
            elif c == "\\":
                escaped = True
            elif c == quote:
                quote = None
        elif nxt == "//":
            line_comment = True
            i += 1
        elif nxt == "/*":
            block_comment = True
            i += 1
        elif c in "\"'":
            quote = c
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return text[start:i + 1]
        i += 1
    raise ValueError(f"unterminated method {name}")


def generate(repo: Path, output: Path) -> dict:
    repo, output = repo.resolve(), output.resolve()
    for protected in (repo / "scripts", repo / "flashswf"):
        if output == protected or protected in output.parents:
            raise ValueError("output must be a separate research/generated classpath")
    inputs = {}
    for relative, expected in ((SOURCE, SOURCE_SHA256), (FIXTURE, FIXTURE_SHA256)):
        raw = (repo / relative).read_bytes()
        actual = hashlib.sha256(raw).hexdigest()
        if actual != expected:
            raise ValueError(f"frozen source mismatch: {relative}: {actual}")
        inputs[relative] = actual
    source = (repo / SOURCE).read_text(encoding="utf-8-sig")
    imports = "\n".join(line for line in source.splitlines() if line.startswith("import "))
    imports += "\nimport org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;"
    imports += "\nimport org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan;"
    keys = re.findall(r"    private static var rootKeys:Array=\[.*?\];", source, re.S)
    if len(keys) != 1:
        raise ValueError("rootKeys declaration extraction count != 1")
    setup = method(source, "setup")
    patches = []

    def patch(label: str, old: str, new: str) -> None:
        nonlocal setup
        count = setup.count(old)
        if count != 1:
            raise ValueError(f"patch {label}: expected 1 occurrence, found {count}")
        setup = setup.replace(old, new, 1)
        patches.append({"patch": label, "expected": 1, "actual": count})

    patch("retain_seed_for_catalog", "var seed:Object=fixture.fixtureRoot(1);",
          "var seed:Object=fixture.fixtureRoot(1);seedRoot=seed;")
    patch("isolated_save_owner", '_root.savePath="isolated-character-production-fixture";',
          '_root.savePath="isolated-cfn503-gear-"+caseId;')
    patch("unique_actor_name", '_root.控制目标="fixtureHero";',
          '_root.控制目标="cfn503GearHero"+serial;')
    patch("truthful_peripheral_comment",
          "// Rendering and scheduling ports are inert; all stat/dispatcher/BuffManager work stays real.",
          "// Scheduling/UI/audio are inert. Native actor, renderer, full refresh, dispatcher and BuffManager stay real.")
    patch("real_paper_doll_adapter", "_root.装备引用配置={刷新所有装扮:noOp};", """_root.装备引用配置={
            配置装扮:function(mc:MovieClip,skin:String,name:String,ref:String):MovieClip {
                return DressupReferenceManager.attach(mc,skin,name,ref);
            },
            刷新所有装扮:function(unit:MovieClip,key:String):Void {
                DressupReferenceManager.refreshAll(unit,key);
            }
        };
        _root.初始化玩家模板=function():Void {cfn503.GearSupport.initializeActor(this);};
        _root.初始化主角模板=_root.初始化玩家模板;
        _root.是否阴影=false;_root.播放音效=noOp;
        delete _root._agentHarnessBridge;""")
    patch("unique_world_name", 'world=_root.createEmptyMovieClip("__characterProductionWorld",_root.getNextHighestDepth());',
          'world=_root.createEmptyMovieClip("__cfn503GearWorld"+serial,_root.getNextHighestDepth());\n'
          '        world.__combatAdmitted=true;world.__stageReturnWorldIdentity={};')
    patch("native_actor_instead_of_blank", 'hero=world.createEmptyMovieClip(_root.控制目标,world.getNextHighestDepth());',
          'hero=world.attachMovie("主角-男",_root.控制目标,world.getNextHighestDepth(),{_x:300,_y:330,Z轴坐标:330});\n'
          '        if(typeof hero!="movieclip") throw new Error("CFN503 native actor linkage missing");\n'
          '        initializeActor(hero);')
    patch("no_synthetic_body_or_area", """        hero.createEmptyMovieClip("man",1);hero.createEmptyMovieClip("新版人物文字信息",2);
        var area:MovieClip=hero.createEmptyMovieClip("area",3);
        area.beginFill(0,0);area.moveTo(-10,-50);area.lineTo(10,-50);area.lineTo(10,0);area.lineTo(-10,0);area.endFill();""", """        // man/area are authored placements. Missing area is an environmental failure, never replaced by a stub.
        hero.__cfn503Actor={};hero.操控编号=-1;hero.身高=175;
        hero._x=300;hero._y=hero.Z轴坐标=330;hero.myxscale=100;
        hero.动作A=hero.动作B=hero.动作C=false;
        hero.左行=hero.右行=hero.上行=hero.下行=0;
        hero.浮空=hero.飞行浮空=hero.倒地=hero.硬直中=false;
        hero.syncRefs={};hero.dressupRegistry={};hero.生命周期函数列表=[];
        hero.空手动作类型="正常";hero.格斗架势=true;""")
    # The copied source remains recognizable; its original plain items are replaced
    # by GearProbe only after setup, before the first real full refresh.
    header = """
/** GENERATED isolated E07 support. Native execution is still required.
 * Exact frozen setup with auditable peripheral/actor adaptations; not production code.
 */
class cfn503.GearSupport {
    private static var world:MovieClip, hero:MovieClip;
    private static var coordinator:Object, fixture:Object, callbacks:Object, seedRoot:Object;
    private static var saved:Object, oldDepth:DepthManager, oldFactory:IColliderFactory, admission:Object;
    private static var activeMutationRoot:Object;
    private static var active:Boolean=false;
    private static var serial:Number=0;
    private static var caseId:String;
"""
    lifecycle = """
    public static function initializeActor(unit:MovieClip):Void {
        // Guard only the authored first-frame initializer. No body/ready proof is fabricated.
        if(unit.__cfn503GearInitialized===true)return;
        unit.__cfn503GearInitialized=true;unit.stop();
    }
    public static function begin(id:String):Object {
        if(active)throw new Error("CFN503 GearSupport already active");
        caseId=id;serial++;saved={};
        var extra:Array=["初始化玩家模板","初始化主角模板","是否阴影","播放音效","_agentHarnessBridge"];
        var all:Array=rootKeys.concat(extra);
        for(var i:Number=0;i<all.length;i++)saved[all[i]]=_root[all[i]];
        saved.__keys=all;
        oldDepth=DepthManager.instance;oldFactory=StaticInitializer.factory;
        fixture=org.flashNight.arki.item.CharacterBuildServiceTest;
        activeMutationRoot=fixture.__activeMutationRoot;
        active=true;admission=undefined;
        try {
            admission=LegacySettingsAdmissionFixture.begin();
            setup();
        } catch(error) {end();throw error;}
        return getContext();
    }
    public static function getContext():Object {
        return {hero:hero,world:world,fixture:fixture,callbacks:callbacks,coordinator:coordinator,
            seed:seedRoot,caseId:caseId,saveOwner:"in-memory-only",scheduler:"inert-no-cadence-acceptance"};
    }
    public static function end():Void {
        if(!active)return;
        // Teardown occurs after all measured and injected-callback observations.
        var faults:Array=[];
        try {if(hero.__persistentGunToken!=null)PersistentGunMan.retire(hero,hero.man);}catch(retireError){faults.push(String(retireError));}
        try {CharacterBuildService.testOnlyReset();}catch(resetError){faults.push(String(resetError));}
        try {if(coordinator!=null)coordinator.resetContext(null,"cfn503_fixture_finished",null);}catch(contextError){faults.push(String(contextError));}
        try {if(world!=undefined)world.removeMovieClip();}catch(worldError){faults.push(String(worldError));}
        try {if(DepthManager.instance!=null && DepthManager.instance!==oldDepth)DepthManager.instance.dispose();}catch(depthError){faults.push(String(depthError));}
        DepthManager.instance=oldDepth;StaticInitializer.factory=oldFactory;
        try {if(admission!=undefined)LegacySettingsAdmissionFixture.end(admission);}catch(admissionError){faults.push(String(admissionError));}
        fixture.__activeMutationRoot=activeMutationRoot;
        for(var i:Number=0;i<saved.__keys.length;i++)_root[saved.__keys[i]]=saved[saved.__keys[i]];
        world=hero=undefined;coordinator=callbacks=seedRoot=undefined;active=false;
        if(faults.length>0)throw new Error("CFN503 gear teardown: "+faults.join(" | "));
    }
"""
    generated = "\ufeff" + imports + header + keys[0] + "\n" + method(source, "noOp") + "\n" + method(source, "taskId")
    generated += lifecycle + setup + "\n" + method(source, "installGun") + "\n}\n"
    target = output / "cfn503" / "GearSupport.as"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(generated, encoding="utf-8", newline="\n")
    raw = target.read_bytes()
    manifest = {
        "schema": "cfn503.gear-support-generation.v1", "source_commit": BASE_COMMIT,
        "native_execution": "NOT_RUN", "production_sources_modified": False,
        "inputs": inputs, "patches": patches,
        "output": {"path": "cfn503/GearSupport.as", "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)},
        "real": ["authored 主角-男", "DressupReferenceManager", "CharacterBuildService", "PlayerStatRefreshCoordinator", "full player refresh", "dispatcher/BuffManager replacement"],
        "substitutions": ["in-memory catalog/inventory/save ports", "inert scheduler", "inert UI/audio", "guarded fixture actor first-frame initializer"],
        "unqualified": ["shoot/reload commits", "cadence", "standard entry", "real save IO", "full gameplay input/AI"],
    }
    (output / "gear-support-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="separate generated AS2 classpath root")
    args = parser.parse_args()
    print(json.dumps(generate(args.repo, args.output), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
