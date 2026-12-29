// Loads a WHO eEML export (the Excel file plus the Word file of the same day) into the knowledge tables. Every row arrives switched off and unreviewed.
//
//   node tools/kb-import/load.ts --file <export.xlsx> --details <export.docx> --release <label, e.g. 2027-01-05> [--dry-run]
//
// --dry-run reads the file and prints what would be sent; it starts no process and touches no database.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chunk, cliArgs, tagFor } from "../drug-import/load.ts";
import { docxLines, parseDetails } from "./docx.ts";
import { buildRows } from "./eeml.ts";
import { readXlsx } from "./xlsx.ts";

const SOURCE = "who_eeml";
// More unmatched rows than this means the Word layout changed: stop instead of loading rows without limits.
const MAX_WITHOUT_DETAILS = 0.1;

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};

function run(sql: string, dir: string, name: string): string {
  const file = join(dir, name);
  writeFileSync(file, sql);
  const shell = process.platform === "win32";
  const r = spawnSync("npx", cliArgs(file, shell), { encoding: "utf8", shell, maxBuffer: 32 * 1024 * 1024 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status !== 0) throw new Error(`${name} failed:\n${out.slice(0, 2000)}`);
  return out;
}

function main(): void {
  const path = arg("--file");
  const detailsPath = arg("--details");
  const release = arg("--release") ?? "";
  if (!path || !detailsPath || !/^[A-Za-z0-9._-]{1,60}$/.test(release) || release === "reviewer") {
    throw new Error("Usage: node tools/kb-import/load.ts --file <export.xlsx> --details <export.docx> --release <label> [--dry-run]");
  }
  const bytes = readFileSync(path);
  const detailBytes = readFileSync(detailsPath);
  const built = buildRows(readXlsx(bytes), parseDetails(docxLines(detailBytes)));
  console.log(`Headers: ${built.headers.join(" | ")}`);
  console.log(`Rows: ${built.rows.length}; indications: ${new Set(built.rows.map((r) => r.condition_label)).size}`);
  console.log(`Left out: ${JSON.stringify(built.rejected)}`);
  console.log(`Limits not found in the Word file: ${built.withoutDetails}`);
  if (built.rows.length === 0) throw new Error("Nothing to load");
  if (built.withoutDetails > built.rows.length * MAX_WITHOUT_DETAILS) {
    throw new Error("Too many rows without limits: check that both files are full exports from the same day");
  }
  if (process.argv.includes("--dry-run")) {
    console.log(`First row: ${JSON.stringify(built.rows[0])}`);
    console.log("Dry run: nothing was sent.");
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "kb-import-"));
  chunk(built.rows, 500).forEach((rows, i) => {
    const payload = JSON.stringify(rows);
    const tag = tagFor(payload);
    const out = run(`SELECT public.import_kb_batch('${SOURCE}', '${release}', $${tag}$${payload}$${tag}$::jsonb) AS result;\n`, dir, `batch-${i + 1}.sql`);
    console.log(`Batch ${i + 1}: ${/"result":[\s\S]*?\n\s*\}\s*\]/.exec(out)?.[0].slice(0, 600) ?? out.slice(0, 600)}`);
  });
  const sha = createHash("sha256").update(bytes).update(detailBytes).digest("hex");
  console.log(run(`SELECT public.finish_kb_release('${SOURCE}', '${release}', '${sha}') AS result;\n`, dir, "finish.sql").slice(0, 600));
}

main();
