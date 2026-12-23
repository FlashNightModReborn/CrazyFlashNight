import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildWeaponSummaryConsumerCorpus, checkWeaponSummaryConsumers } from "@cf7-balance-tool/xml-io";

export function runWeaponSummaryConsumers(args: string[]): boolean {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (!["--repo", "--corpus-output"].includes(key) || !args[i+1] || options.has(key)) {
      throw new Error("usage: weapon-summary-consumers [--repo <game-repo>] [--corpus-output <temporary.json>]");
    }
    options.set(key, args[++i]!);
  }
  const repo = path.resolve(options.get("--repo") ?? fileURLToPath(new URL("../../../../../", import.meta.url)));
  const corpus = buildWeaponSummaryConsumerCorpus(repo);
  const output = options.get("--corpus-output");
  if (output) {
    const destination = path.resolve(output);
    const relative = path.relative(repo, destination).split(path.sep).join("/");
    if (!destination.endsWith(".json")
        || !(relative.startsWith("tmp/") || relative.startsWith("../") || path.isAbsolute(relative))) {
      throw new Error("corpus output must be a .json file outside the game repo or under tmp/");
    }
    // Always emit the producer fixture, including on a consumer-red baseline.
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(corpus, null, 2) + "\n");
  }
  const result = checkWeaponSummaryConsumers(repo, corpus, output);
  process.stdout.write(JSON.stringify(result) + "\n");
  return result.passed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { if (!runWeaponSummaryConsumers(process.argv.slice(2))) process.exitCode = 1; }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
