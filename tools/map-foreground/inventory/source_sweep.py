"""Full map-source and shared-scene sweep inherited from CFN #470 R0.

The traversal/counting boundaries are adapted from scan_background_sources.py,
scan_scene_objects.py and Scan.metrics in scan_foreground.py (see provenance.json).
Changes: immutable Git input, no lxml dependency, bounded FLA decoding, normalized
closures, deterministic structural IDs and reachable bitmap dependency reporting.
Signals remain source observations, never automatic migration permission.
"""
from collections import Counter
from pathlib import PurePosixPath
import re
import struct
import xml.etree.ElementTree as ET
import zlib

from audit import AuditError, digest, json_bytes, matrix, parse_xml, read_zip_local, xml_features

SCENE_LINKAGES = {"房间", "地下室1层", "健身房", "地下2层", "武器库", "基地1层", "佣兵酒吧", "医务室", "基地房顶", "基地车库", "基地门口"}
SIGNALS = ("Foreground", "WorldY", "__worldDepthDeclaration", "LightKey", "onEnterFrame", "setMask", "贴背景图",
           "swapDepths", "subscribeOnce", "onRelease", "onPress", "切换场景", "初始化NPC")


def sweep(inventory):
    repo = inventory.repo
    sources = [p for p in repo.paths if p.startswith(("flashswf/backgrounds/", "flashswf/levels/")) and p.endswith((".xfl", ".fla"))]
    projects, scene_symbols, scene_objects, closures, signal_rows = [], [], [], {}, []
    xml_index = {}
    for p in repo.paths:
        if "/LIBRARY/" in p and p.endswith(".xml"):
            xml_index.setdefault(p.split("/LIBRARY/", 1)[0] + "/", []).append(p)

    for source in sources:
        docs = {}
        missing = []
        parse_failures = []
        raw_project = repo.read(source)
        kind = "xfl-xml" if source.endswith(".xfl") else "zip-fla"
        record = {"source": source, "format": kind, "inspection": "source-only", "expectedXmlCount": 0, "readXmlCount": 0}
        if raw_project is None:
            record.update(inspection="unreadable", missingInputs=[source])
            projects.append(record)
            continue
        if source.endswith(".xfl"):
            prefix = str(PurePosixPath(source).parent) + "/"
            candidates = [prefix + "DOMDocument.xml"] + xml_index.get(prefix, [])
            record["expectedXmlCount"] = len(candidates)
            for path in candidates:
                raw = repo.read(path)
                if raw is None:
                    missing.append(path)
                    continue
                try:
                    docs[path] = (parse_xml(raw), raw)
                except (ET.ParseError, AuditError, ValueError) as error:
                    parse_failures.append({"path": path, "error": str(error)})
        else:
            if not raw_project.startswith(b"PK\x03\x04"):
                record.update(format="legacy-binary-fla", inspection="opaque", missingInputs=[], parseErrors=[],
                              reason="legacy binary format; no semantic assertion")
                projects.append(record)
                continue
            try:
                entries = read_zip_local(raw_project)
            except (AuditError, ValueError, zlib.error, struct.error) as error:
                record.update(inspection="unparsed", parseErrors=[str(error)])
                projects.append(record)
                continue
            candidates = sorted(p for p in entries if p == "DOMDocument.xml" or p.startswith("LIBRARY/") and p.endswith(".xml"))
            record["expectedXmlCount"] = len(candidates)
            for path in candidates:
                raw = entries[path]
                try:
                    docs[source + "!" + path] = (parse_xml(raw), raw)
                except (ET.ParseError, AuditError, ValueError) as error:
                    parse_failures.append({"path": source + "!" + path, "error": str(error)})
        by_name = {}
        ambiguous_names = set()
        features = {}
        scripts, masks, shapes, bitmaps, instances, max_end = 0, 0, 0, 0, 0, 0
        for path, (tree, raw) in sorted(docs.items()):
            if tree.get("name"):
                name = tree.get("name")
                if name in by_name or name in ambiguous_names:
                    inventory.issue("DUPLICATE_LIBRARY_NAME", source, name + "; ambiguous identity is excluded from closure, no last-writer inference")
                    by_name.pop(name, None)
                    ambiguous_names.add(name)
                else:
                    by_name[name] = path
            f = xml_features(tree)
            features[path] = f
            scripts += len(f["scripts"])
            masks += len(f["maskLayers"])
            shapes += sum(1 for _ in tree.iter("DOMShape"))
            bitmaps += sum(1 for _ in tree.iter("DOMBitmapInstance"))
            instances += sum(1 for _ in tree.iter("DOMSymbolInstance"))
            for frame in f["frames"]:
                max_end = max(max_end, int(frame.get("index", 0)) + int(frame.get("duration", 1)))
            for si, script in enumerate(f["scripts"]):
                hits = [token for token in SIGNALS if token in script]
                if hits:
                    signal_rows.append({"source": source, "path": path, "scriptIndex": si, "sha256": digest(script.encode("utf-8")),
                                        "hits": hits, "code": script, "runtimeReachability": "not-inferred"})
        record.update(readXmlCount=len(docs), missingInputs=sorted(missing), parseErrors=parse_failures,
                      ambiguousLibraryNames=sorted(ambiguous_names),
                      shapeDefinitions=shapes, symbolInstancesAuthored=instances, bitmapInstancesAuthored=bitmaps,
                      maxTimelineEnd=max_end, scriptCount=scripts, maskLayerCount=masks,
                      inspection="read-complete" if not missing and not parse_failures else "read-partial",
                      inputClosureSha256=digest(json_bytes([{ "path": p, "sha256": digest(b)} for p, (_, b) in sorted(docs.items())])),
                      warning="all authored library definitions, including unreachable art; counts are not runtime draw cost")
        projects.append(record)
        if not source.startswith("flashswf/levels/"):
            continue

        def closure(lib):
            cid = source + "#symbol:" + str(lib)
            if cid in closures:
                return cid
            todo, done, rows, missing_symbols = [lib] if lib else [], set(), [], []
            all_scripts, bitmap_deps, filters = [], set(), set()
            mask_layers, end_frame, shapes = 0, 0, 0
            imports = []
            while todo:
                name = todo.pop()
                if name in done:
                    continue
                done.add(name)
                path = by_name.get(name)
                if path is None:
                    missing_symbols.append(name)
                    continue
                tree, raw = docs[path]
                f = features[path]
                rows.append({"symbol": name, "path": path, "sha256": digest(raw)})
                all_scripts.extend(f["scripts"])
                bitmap_deps.update(f["bitmapDependencies"])
                filters.update(f["filters"])
                mask_layers += len(f["maskLayers"])
                imports.extend(f["imports"])
                shapes += sum(1 for _ in tree.iter("DOMShape"))
                for frame in f["frames"]:
                    end_frame = max(end_frame, int(frame.get("index", 0)) + int(frame.get("duration", 1)))
                todo.extend(f["references"])
            closures[cid] = {"id": cid, "source": source, "symbol": lib, "files": sorted(rows, key=lambda r: r["path"]),
                             "missingSymbols": sorted(missing_symbols), "closed": not missing_symbols and not imports,
                             "bitmapDependencies": sorted(bitmap_deps), "filters": sorted(filters), "maskLayerCount": mask_layers,
                             "maxTimelineEnd": end_frame, "shapeDefinitions": shapes, "scriptCount": len(all_scripts),
                             "scriptSignals": sorted({token for token in SIGNALS if any(token in code for code in all_scripts)}),
                             "externalImports": imports}
            return cid

        for path, (tree, _) in sorted(docs.items()):
            linkage = tree.get("linkageIdentifier", "")
            if tree.get("linkageExportForAS") != "true" or not (linkage.startswith(("地图-", "基地场景-")) or linkage in SCENE_LINKAGES):
                continue
            top_scripts = "\n".join(n.text or "" for n in tree.findall("./timeline/DOMTimeline/layers/DOMLayer/frames/DOMFrame/Actionscript/script"))
            bindings = dict(re.findall(r'登记门旁沙袋深度\(this\.([^,\s]+),\s*"(WorldY|Foreground)"\)', top_scripts))
            scene_symbols.append({"source": source, "symbolPath": path, "linkage": linkage, "name": tree.get("name"),
                                  "rootScriptSha256": digest(top_scripts.encode("utf-8")), "sourceOnly": True})
            for li, layer in enumerate(tree.findall("./timeline/DOMTimeline/layers/DOMLayer")):
                for fi, frame in enumerate(layer.findall("./frames/DOMFrame")):
                    for ei, node in enumerate(frame.findall("./elements/*")):
                        if node.tag not in ("DOMSymbolInstance", "DOMBitmapInstance", "DOMShape", "DOMGroup"):
                            continue
                        name, lib = node.get("name"), node.get("libraryItemName")
                        cid = closure(lib) if lib else None
                        dep = closures.get(cid, {})
                        instance_scripts = "\n".join(n.text or "" for n in node.iter("script"))
                        policy = bindings.get(name)
                        # This is the inherited #470 classification with provenance;
                        # no category grants production admission.
                        tokens = set(dep.get("scriptSignals", [])) | {t for t in SIGNALS if t in instance_scripts}
                        if policy == "Foreground":
                            category = "fixed-Foreground"
                        elif policy == "WorldY":
                            category = "WorldY"
                        elif name == "背景" and "贴背景图" in top_scripts:
                            category = "background-bake-target"
                        elif name == "地图":
                            category = "collision-unverified"
                        elif tokens & {"初始化NPC", "切换场景", "onRelease", "onPress"} or "商店" in instance_scripts:
                            category = "interaction-or-unit"
                        elif tokens & {"swapDepths", "__worldDepthDeclaration", "WorldY"} or "登记深度" in instance_scripts:
                            category = "world-sorting-script"
                        else:
                            category = "unknown-authored-object"
                        oid = path + "#layer:" + str(li) + ":frame:" + str(frame.get("index", fi)) + ":element:" + str(ei)
                        scene_objects.append({"id": oid, "source": source, "symbolPath": path, "scene": linkage,
                                              "layerIndex": li, "layerName": layer.get("name"), "frameIndex": frame.get("index", fi), "elementIndex": ei,
                                              "type": node.tag, "instanceName": name, "libraryItemName": lib, "matrix": matrix(node),
                                              "parent": "shared scene attached as gameworld; direct authored child", "explicitPolicy": policy,
                                              "classification": category, "closure": cid, "instanceScriptSha256": digest(instance_scripts.encode("utf-8")),
                                              "instanceScript": instance_scripts, "mask": {"layerType": layer.get("layerType"), "parentLayerIndex": layer.get("parentLayerIndex")},
                                              "lights": "not-inferred; correlate explicit AttachTo/LightKey", "scroll": "source-owned/unverified",
                                              "readyRelease": "SharedScenePlacement scene ownership; authored script timing remains source-owned",
                                              "decision": "retain" if category != "unknown-authored-object" else "unknown", "takeover": "not-taken-over",
                                              "admission": "separate reviewed instance policy required", "runtimeReachability": "not-proven-by-export-alone"})
    scene_map = []
    for env in inventory.environments.values():
        if not env["source"].endswith("scene_environment.xml"):
            continue
        key = env["key"]
        linkage = key if key.startswith("地图-") else "基地场景-" + key
        exporters = [s for s in scene_symbols if s["linkage"] == linkage]
        scene_map.append({"environmentKey": key, "linkage": linkage,
                          "exporters": [{"source": s["source"], "symbolPath": s["symbolPath"]} for s in exporters],
                          "status": "resolved-source" if len(exporters) == 1 else "ambiguous-or-missing",
                          "runtimeClaim": "source linkage closure only"})
    scene_summary = {"sceneXflRoots": sum(p.startswith("flashswf/levels/") and p.endswith(".xfl") for p in sources),
                     "sceneFlaSources": sum(p.startswith("flashswf/levels/") and p.endswith(".fla") for p in sources),
                     "exportedSceneSymbols": len(scene_symbols), "authoredObjects": len(scene_objects),
                     "explicitPolicies": sum(o["explicitPolicy"] is not None for o in scene_objects),
                     "sceneEnvironmentResolved": sum(s["status"] == "resolved-source" for s in scene_map),
                     "classifications": dict(sorted(Counter(o["classification"] for o in scene_objects).items()))}
    summary = {"trackedSourceProjects": len(sources), "sourceFormatCounts": dict(sorted(Counter(p["format"] for p in projects).items())),
               "inspectionCounts": dict(sorted(Counter(p["inspection"] for p in projects).items())),
               "backgroundSourceCount": sum(p.startswith("flashswf/backgrounds/") for p in sources),
               "sceneSourceCount": sum(p.startswith("flashswf/levels/") for p in sources),
               "allAuthoredXmlExpected": sum(p.get("expectedXmlCount", 0) for p in projects),
               "allAuthoredXmlRead": sum(p.get("readXmlCount", 0) for p in projects), "scriptSignals": len(signal_rows),
               "scene": scene_summary}
    return {"summary": summary, "projects": projects, "signals": signal_rows, "sceneSymbols": scene_symbols,
            "sceneObjects": scene_objects, "sceneClosures": sorted(closures.values(), key=lambda c: c["id"]),
            "sceneSourceMap": scene_map,
            "comparisonContract": "same full background/scene source sweep as #470; stricter background-bake classification now requires a source bake call"}
