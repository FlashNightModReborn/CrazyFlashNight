"""Portable source/payload checks only; this never invokes CS6 or a player."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--repo",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    args=parser.parse_args()
    folder=Path(__file__).resolve().parent
    manifest=json.loads((folder/"source-manifest.json").read_text(encoding="utf-8"))
    checks=[]
    def check(name,value): checks.append({"name":name,"passed":bool(value)})
    payloads=["CFN489NativeTest.as","CFN489StaticKernel.as","CFN489SweepKernel.as",
              "TestLoader.as.template","run-chain-ballistics-489.ps1"]
    payload_hashes={}
    for name in payloads:
        data=(folder/name).read_bytes()
        payload_hashes[name]=hashlib.sha256(data).hexdigest()
        check("single UTF8 BOM "+name,data[:3]==b"\xef\xbb\xbf" and data[3:6]!=b"\xef\xbb\xbf")
        data.decode("utf-8-sig")
    for name in payloads[:3]:
        source=(folder/name).read_text(encoding="utf-8-sig")
        expected="org.flashNight.dev."+name[:-3]
        check("class path "+name,bool(re.search(r"class\s+"+re.escape(expected)+r"\s*\{",source)))
        # Lexical guard, explicitly not an AS2 parser/compiler.
        without_comments=re.sub(r"/\*.*?\*/|//[^\n]*","",source,flags=re.S)
        check("no AS3 package/types "+name,not re.search(r"\bpackage\b|:\s*(?:int|uint)\b|Vector\s*\.\s*<",without_comments))
    template=(folder/"TestLoader.as.template").read_text(encoding="utf-8-sig")
    check("two focused identity placeholders",template.count("__FOCUSED_RUN_ID__")==2)
    check("one suite call",len(re.findall(r"org\.flashNight\.dev\.CFN489NativeTest\.runAllTests\(\);",template))==1)
    check("no premature Complete", "Complete:" not in template)
    suite=(folder/"CFN489NativeTest.as").read_text(encoding="utf-8-sig")
    check("runtime identity observed", "System.capabilities.version" in suite and 'row.backend = "AVM1"' in suite)
    check("async benchmark callback", "perfWorker.onEnterFrame=" in suite and "delete layer.onEnterFrame" in suite)
    check("NULL one segment evidence", "b.hitCount==1 && countEvent" in suite)
    source_counts={"disk":0,"frozen_git_blob":0}
    for relative,expected in manifest["sources"].items():
        path=args.repo/relative
        if path.exists():
            data=path.read_bytes(); source_counts["disk"]+=1
        else:
            data=subprocess.check_output(["git","show",manifest["frozen_commit"]+":"+relative],cwd=args.repo)
            source_counts["frozen_git_blob"]+=1
        check("frozen source "+relative,hashlib.sha256(data.replace(b"\r\n",b"\n")).hexdigest()==expected)
    result={"schema":1,"evidence":"STATIC_SOURCE_CHECK_ONLY","checks":checks,
            "passed":sum(c["passed"] for c in checks),"failed":sum(not c["passed"] for c in checks),
            "payload_sha256":payload_hashes,"source_counts":source_counts,
            "cs6_compile":"NOT_RUN","avm1_execution":"NOT_RUN","powershell_execution":"NOT_RUN",
            "powershell_ast_parse":"NOT_RUN","limitations":["Lexical checks do not prove AS2 compilation.",
            "Sparse-checkout omissions are checked against the frozen Git blob, not a missing disk file.",
            "Functional results and runtime performance require fresh native execution."]}
    args.out.mkdir(parents=True,exist_ok=True)
    (args.out/"native-static-check.json").write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({k:result[k] for k in ("evidence","passed","failed","source_counts")}))
    raise SystemExit(bool(result["failed"]))


if __name__=="__main__": main()
