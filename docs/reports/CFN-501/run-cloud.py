#!/usr/bin/env python3
"""Reproduce #501 cloud evidence; never execute the Windows Host test assembly.

Requires Python 3.9+, Node.js, Git and the SDK already installed at --dotnet.
--out must name a new directory outside this checkout. Outputs are retained on
failure. --cross-build additionally restores/builds Launcher.Tests for Windows;
that result is compilation evidence, not Windows execution or runtime release.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


FROZEN_BASE = "1cb3975bc739d0d0d5b668af7229dd11ad5d5354"
REPO = Path(__file__).resolve().parents[3]
TFM = "net10.0"
LINKED_FILES = (
    "launcher/src/Guardian/AppActivationState.cs",
    "launcher/src/Guardian/InputOwnership/PhysicalReturnGesture.cs",
    "launcher/tests/Guardian/AppActivationStateTests.cs",
    "launcher/tests/Guardian/PhysicalReturnGestureTests.cs",
)
PACKAGES = ("Microsoft.NET.Test.Sdk", "xunit", "xunit.runner.visualstudio")
NEGATIVE_DRIVER = """using System;
using System.Threading;
using CF7Launcher.Guardian;

var state = new AppActivationState();
state.OnActivateApp(false);
Thread.Sleep(250);
bool beforeDuplicate = state.IsAppActive;
state.OnActivateApp(false);
bool afterDuplicate = state.IsAppActive;
Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new {
    beforeDuplicate, afterDuplicate
}));
return beforeDuplicate || afterDuplicate ? 1 : 0;
"""


class EvidenceError(Exception):
    pass


def executable(value):
    found = shutil.which(value)
    if not found:
        raise EvidenceError("Required executable is unavailable: " + value)
    return str(Path(found).resolve())


def write_project(path, sources, packages=None, test=False):
    project = ET.Element("Project", Sdk="Microsoft.NET.Sdk")
    properties = ET.SubElement(project, "PropertyGroup")
    values = {
        "TargetFramework": TFM,
        "EnableDefaultCompileItems": "false",
        "Nullable": "disable",
        "IsPackable": "false",
        "ManagePackageVersionsCentrally": "false",
    }
    if test:
        values.update(IsTestProject="true", RestorePackagesWithLockFile="true")
    else:
        values.update(OutputType="Exe")
    for key, value in values.items():
        ET.SubElement(properties, key).text = value
    items = ET.SubElement(project, "ItemGroup")
    for source in sources:
        ET.SubElement(items, "Compile", Include=str(source), Link=source.name)
    for name, version in (packages or {}).items():
        ET.SubElement(items, "PackageReference", Include=name, Version=version)
    if test:
        ET.SubElement(items, "None", Update="xunit.runner.json",
                      CopyToOutputDirectory="PreserveNewest")
    ET.indent(project)
    ET.ElementTree(project).write(path, encoding="utf-8", xml_declaration=True)


def package_versions():
    values = {}
    for row in ET.parse(REPO / "launcher/Directory.Packages.props").iter():
        if row.tag.rsplit("}", 1)[-1] != "PackageVersion":
            continue
        name = row.get("Include")
        if name in PACKAGES:
            if name in values or not row.get("Version"):
                raise EvidenceError("Missing or duplicate central package version: " + name)
            values[name] = row.get("Version")
    if set(values) != set(PACKAGES):
        raise EvidenceError("The three existing test package versions were not found")
    return values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", required=True, help="Installed dotnet executable")
    parser.add_argument("--out", required=True, type=Path, help="Fresh output directory outside checkout")
    parser.add_argument("--cross-build", action="store_true",
                        help="Also cross-compile Launcher.Tests; never run its Windows tests")
    args = parser.parse_args()
    out = args.out.expanduser().resolve()
    if out == REPO or REPO in out.parents:
        parser.error("--out must be outside the checkout (temporary C# must not enter SDK globs)")
    if out.exists():
        parser.error("--out must be fresh; an existing directory is never reused or deleted")
    try:
        out.mkdir(parents=True, exist_ok=False)
    except OSError as error:
        parser.error(str(error))

    summary = {
        "schema": "CFN-501-cloud-evidence-v1",
        "frozen_base": FROZEN_BASE,
        "checkout": str(REPO),
        "target_framework": TFM,
        "windows_tests_executed": False,
        "runtime_released": False,
        "cross_build_requested": args.cross_build,
        "cross_build_completed": False,
        "commands": [],
        "success": False,
    }
    environment = os.environ.copy()
    environment.update(DOTNET_CLI_TELEMETRY_OPTOUT="1", DOTNET_NOLOGO="1",
                       DOTNET_SKIP_FIRST_TIME_EXPERIENCE="1")

    def run(name, argv, cwd=REPO, expected=0):
        print("[run] " + name, flush=True)
        log = out / (name + ".log")
        started = time.monotonic()
        with log.open("w", encoding="utf-8") as stream:
            result = subprocess.run([str(arg) for arg in argv], cwd=cwd,
                                    env=environment, stdout=stream,
                                    stderr=subprocess.STDOUT, check=False)
        summary["commands"].append({
            "name": name, "argv": [str(arg) for arg in argv], "cwd": str(cwd),
            "exit_code": result.returncode, "expected_exit": expected,
            "seconds": round(time.monotonic() - started, 3), "log": log.name,
        })
        output = log.read_text(encoding="utf-8", errors="replace")
        if expected is not None and result.returncode != expected:
            raise EvidenceError(f"{name}: expected exit {expected}, got {result.returncode}; see {log}")
        return result.returncode, output

    try:
        dotnet, node, git = executable(args.dotnet), executable("node"), executable("git")
        sdk = json.loads((REPO / "global.json").read_text(encoding="utf-8"))["sdk"]["version"]
        _, actual_sdk = run("sdk-version", [dotnet, "--version"])
        if actual_sdk.strip() != sdk:
            raise EvidenceError(f"SDK mismatch: global.json={sdk}, executable={actual_sdk.strip()}")
        summary["sdk"] = sdk
        shutil.copyfile(REPO / "global.json", out / "global.json")
        _, node_version = run("node-version", [node, "--version"])
        summary["node"] = node_version.strip()
        _, head = run("candidate-head", [git, "rev-parse", "HEAD"])
        summary["candidate_head"] = head.strip()
        run("candidate-status", [git, "status", "--short"])
        run("frozen-base", [git, "cat-file", "-e", FROZEN_BASE + "^{commit}"])
        versions = package_versions()
        summary["package_versions"] = versions
        fixed_identity_files = LINKED_FILES + (
            "global.json", "launcher/Directory.Packages.props", "launcher/tests/xunit.runner.json",
            "launcher/contracts/window-topology.v1.json", "tools/validate-window-topology.js",
            "tools/test-window-topology.js",
            "docs/reports/CFN-501/run-cloud.py",
            "docs/reports/CFN-501/ACTIVATION_ADR.md",
        )
        summary["launcher_changed_paths"] = {}

        def source_identity(stage):
            _, changed = run("identity-tracked-" + stage,
                [git, "diff", "--name-only", "-z", FROZEN_BASE, "--", "launcher/"])
            _, untracked = run("identity-untracked-" + stage,
                [git, "ls-files", "--others", "--exclude-standard", "-z", "--", "launcher/"])
            current_paths = sorted(set(filter(None, (changed + "\0" + untracked).split("\0"))))
            summary["launcher_changed_paths"][stage] = current_paths
            names = set(fixed_identity_files)
            # Deleted baseline files have no current bytes. Re-enumerating both
            # sets at the end also detects a file added/deleted during the run.
            names.update(name for name in current_paths if (REPO / name).is_file())
            return {name: hashlib.sha256((REPO / name).read_bytes()).hexdigest()
                    for name in sorted(names)}

        summary["input_sha256"] = source_identity("before")

        # Reuse the current topology gate and its eight tests, in sequence.
        run("topology", [node, REPO / "tools/validate-window-topology.js", "--base", FROZEN_BASE])
        _, tap = run("topology-tests", [node, "--test", "--test-reporter=tap",
                                        REPO / "tools/test-window-topology.js"])
        tap_counts = {key: int(value) for key, value in re.findall(
            r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$", tap, re.MULTILINE)}
        summary["topology_tests"] = tap_counts
        if tap_counts != {"tests": 8, "pass": 8, "fail": 0, "cancelled": 0, "skipped": 0, "todo": 0}:
            raise EvidenceError("Expected all eight current topology tests to pass without skips")
        run("diff-check", [git, "diff", "--check", FROZEN_BASE, "--"])

        portable = out / "portable"
        portable.mkdir()
        runner_source = REPO / "launcher/tests/xunit.runner.json"
        runner = json.loads(runner_source.read_text(encoding="utf-8"))
        if runner.get("parallelizeTestCollections") is not False:
            raise EvidenceError("The existing xUnit runner must keep test collections serial")
        shutil.copyfile(runner_source, portable / "xunit.runner.json")
        project = portable / "CFN501.Portable.csproj"
        write_project(project, [REPO / name for name in LINKED_FILES], versions, test=True)
        results = out / "test-results"
        code, _ = run("portable-tests", [dotnet, "test", project, "-c", "Release", "--nologo",
                                       "--logger", "trx;LogFileName=portable.trx",
                                       "--results-directory", results], cwd=portable, expected=None)
        trx = results / "portable.trx"
        counter_element = ET.parse(trx).find(".//{*}Counters")
        if counter_element is None:
            raise EvidenceError("Portable TRX has no result counters")
        counters = {key: int(value) for key, value in counter_element.attrib.items()}
        summary["portable_tests"] = {"trx": str(trx.relative_to(out)), "counters": counters}
        total = counters.get("total", 0)
        if (code != 0 or total == 0 or counters.get("passed") != total
                or counters.get("executed") != total or counters.get("failed", 0) != 0
                or counters.get("notExecuted", 0) != 0):
            raise EvidenceError("Portable tests failed, skipped, or were not fully executed")

        # Same public API driver against the frozen single source and live source.
        negative = out / "duplicate-false"
        negative.mkdir()
        driver = negative / "DuplicateFalse.cs"
        driver.write_text(NEGATIVE_DRIVER, encoding="utf-8")
        _, baseline_source = run("baseline-source", [git, "show", FROZEN_BASE + ":" + LINKED_FILES[0]])
        baseline_file = negative / "AppActivationState.baseline.cs"
        baseline_file.write_text(baseline_source, encoding="utf-8")
        summary["duplicate_false"] = {}
        for label, source, expected in (
                ("baseline", baseline_file, 1), ("candidate", REPO / LINKED_FILES[0], 0)):
            folder = negative / label
            folder.mkdir()
            negative_project = folder / "DuplicateFalse.csproj"
            write_project(negative_project, [driver, source])
            run(label + "-negative-build", [dotnet, "build", negative_project,
                                           "-c", "Release", "--nologo"], cwd=folder)
            assembly = folder / "bin/Release" / TFM / "DuplicateFalse.dll"
            _, output = run(label + "-negative", [dotnet, assembly], cwd=folder, expected=expected)
            observed = json.loads(output.strip())
            wanted = {"beforeDuplicate": False, "afterDuplicate": label == "baseline"}
            summary["duplicate_false"][label] = {"expected_exit": expected, "observed": observed}
            if observed != wanted:
                raise EvidenceError(label + " duplicate-false observations did not match the negative control")

        if args.cross_build:
            test_project = REPO / "launcher/tests/Launcher.Tests.csproj"
            # The production lock is committed; Launcher.Tests has no committed
            # lock of its own. Do not claim otherwise or rewrite either project.
            summary["cross_build_lock_scope"] = "existing launcher/packages.lock.json"
            run("windows-production-locked-restore", [dotnet, "restore",
                REPO / "launcher/CRAZYFLASHER7MercenaryEmpire.csproj", "--locked-mode",
                "-p:EnableWindowsTargeting=true", "--verbosity", "quiet"])
            run("windows-tests-restore", [dotnet, "restore", test_project,
                "-p:EnableWindowsTargeting=true", "--verbosity", "quiet"])
            run("windows-cross-build", [dotnet, "build", test_project,
                "-p:EnableWindowsTargeting=true", "--no-restore", "--verbosity", "quiet"])
            summary["cross_build_completed"] = True
        final_identity = source_identity("after")
        if (summary["input_sha256"] != final_identity
                or summary["launcher_changed_paths"]["before"] != summary["launcher_changed_paths"]["after"]):
            raise EvidenceError("An evidence input changed during this run; rerun into a fresh output directory")
        summary["success"] = True
        print(f"PASS: portable {total}/{total}; topology 8/8; duplicate-false baseline=1, candidate=0")
        print("Windows execution: NOT RUN. Runtime release: NOT RUN.")
        print("Evidence: " + str(out / "summary.json"))
        return 0
    except (EvidenceError, OSError, ValueError, KeyError, ET.ParseError) as error:
        summary["error"] = str(error)
        print("FAIL: " + str(error), file=sys.stderr)
        return 1
    finally:
        (out / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
