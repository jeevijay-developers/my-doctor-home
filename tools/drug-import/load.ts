// Loads the NRCeS "Common Drug Codes for India" package into drug_master through the batch import functions.
//
//   node tools/drug-import/load.ts --dir <unzipped folder> --release 2026-12-15 [--dry-run] [--batch-size 1000] [--out <folder>] [--allow-incomplete]
//
// It reads the five files (the route master turns route codes into names), builds the rows (cdci.ts), writes one SQL file per batch into a temp folder and, unless
// --dry-run is given, runs each file with `npx supabase db query --linked -f <file>`, one after the other, then calls
// finish_drug_source_release. A dry run never starts a process and never opens a connection.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRows, type CdciFiles } from "./cdci.ts";

const SOURCE = "nrces";
const MAX_BATCH = 2000; // import_drug_source_batch refuses more
const DEFAULT_BATCH = 1000;
const FILE_NAMES = {
  brand: "BrandMaster.txt",
  product: "ProductMaster.txt",
  generic: "GenericMaster.txt",
  supplier: "SupplierMaster.txt",
  route: "RouteOfAdministrationMaster.txt",
} as const;

// A build that leaves out more than this share of the records is refused unless --allow-incomplete is given.
const MAX_LEFT_OUT_SHARE = 0.05;

export interface Args {
  dir: string;
  release: string;
  dryRun: boolean;
  batchSize: number;
  out: string | null;
  allowIncomplete: boolean;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { dir: "", release: "", dryRun: false, batchSize: DEFAULT_BATCH, out: null, allowIncomplete: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--dir") args.dir = value();
    else if (a === "--release") args.release = value();
    else if (a === "--out") args.out = value();
    else if (a === "--batch-size") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1 || n > MAX_BATCH) {
        throw new Error(`--batch-size must be a whole number from 1 to ${MAX_BATCH}`);
      }
      args.batchSize = n;
    } else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--allow-incomplete") args.allowIncomplete = true;
    else throw new Error(`Unknown argument ${a}`);
  }
  if (args.dir === "") throw new Error("--dir <unzipped package folder> is required");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(args.release);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
    throw new Error("--release must be a real date written YYYY-MM-DD");
  }
  return args;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A dollar-quote tag that does not occur in the payload, so the data can never close the quote early. */
export function tagFor(payload: string, random: () => string = () => `d${randomBytes(8).toString("hex")}`): string {
  for (;;) {
    const tag = random();
    if (!payload.includes(`$${tag}$`)) return tag;
  }
}

export function batchSql(rows: unknown[], release: string, tag?: string): string {
  const payload = JSON.stringify(rows);
  const t = tag ?? tagFor(payload);
  if (payload.includes(`$${t}$`)) throw new Error("dollar-quote tag occurs in the payload");
  return (
    `SELECT public.import_drug_source_batch('${SOURCE}', '${release}'::date, $${t}$${payload}$${t}$::jsonb) AS result;\n`
  );
}

export function finishSql(release: string, sha256: string): string {
  return `SELECT public.finish_drug_source_release('${SOURCE}', '${release}'::date, '${sha256}') AS result;\n`;
}

// Finds the object with numeric counts (the function's answer) inside whatever the CLI printed.
function search(value: unknown, wanted: (o: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (typeof value === "string") {
    const t = value.trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        return search(JSON.parse(t), wanted);
      } catch {
        return null;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const f = search(v, wanted);
      if (f) return f;
    }
    return null;
  }
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (wanted(o)) return o;
    for (const v of Object.values(o)) {
      const f = search(v, wanted);
      if (f) return f;
    }
  }
  return null;
}

const isBatchAnswer = (o: Record<string, unknown>) => typeof o.inserted === "number" || typeof o.deactivated === "number";

export function findAnswer(output: string): Record<string, unknown> | null {
  try {
    const found = search(JSON.parse(output), isBatchAnswer);
    if (found) return found;
  } catch {
    // not one JSON document: look for a document inside the text
  }
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return search(JSON.parse(output.slice(start, end + 1)), isBatchAnswer);
    } catch {
      return null;
    }
  }
  return null;
}

// ---- package files ----------------------------------------------------------------------------

function findFile(dir: string, name: string, depth = 1): string | null {
  const wanted = name.toLowerCase();
  const entries = readdirSync(dir);
  for (const e of entries) {
    if (e.toLowerCase() === wanted && statSync(join(dir, e)).isFile()) return join(dir, e);
  }
  if (depth > 0) {
    for (const e of entries) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) {
        const f = findFile(p, name, depth - 1);
        if (f) return f;
      }
    }
  }
  return null;
}

function readPackage(dir: string): { files: CdciFiles; brandPath: string } {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`${dir} is not a folder`);
  const paths: Record<string, string> = {};
  const missing: string[] = [];
  for (const [k, name] of Object.entries(FILE_NAMES)) {
    const p = findFile(dir, name);
    if (p) paths[k] = p;
    else missing.push(name);
  }
  if (missing.length > 0) throw new Error(`Missing in ${dir}: ${missing.join(", ")}`);
  const read = (k: string) => readFileSync(paths[k], "utf8");
  return {
    files: {
      brand: read("brand"),
      product: read("product"),
      generic: read("generic"),
      supplier: read("supplier"),
      route: read("route"),
    },
    brandPath: paths.brand,
  };
}

// ---- running ----------------------------------------------------------------------------------

/**
 * The arguments of the CLI call. JSON is requested explicitly: without it the CLI prints a table (jsonb in Go map
 * syntax) unless it detects an AI agent, and the batch answer could not be read. With a shell (Windows) the arguments
 * are only joined with spaces, so a path with a space must be quoted.
 */
export function cliArgs(file: string, shell: boolean): string[] {
  return ["supabase", "db", "query", "--linked", "-o", "json", "-f", shell ? `"${file}"` : file];
}

function runFile(file: string): { ok: boolean; output: string } {
  const shell = process.platform === "win32";
  const r = spawnSync("npx", cliArgs(file, shell), {
    encoding: "utf8",
    shell,
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { ok: r.status === 0, output };
}

function add(counts: Record<string, number>, reason: unknown) {
  const k = typeof reason === "string" && reason !== "" ? reason : "UNKNOWN";
  counts[k] = (counts[k] ?? 0) + 1;
}

function printCounts(title: string, counts: Record<string, number>) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    console.log(`${title}: none`);
    return;
  }
  console.log(`${title}:`);
  for (const [k, n] of entries) console.log(`  ${k}: ${n}`);
}

export function main(argv: string[]): number {
  const args = parseArgs(argv);
  const { files, brandPath } = readPackage(args.dir);
  const sha256 = createHash("sha256").update(readFileSync(brandPath)).digest("hex");
  const built = buildRows(files);

  const leftOut = Object.values(built.problems).reduce((a, b) => a + b, 0);
  const share = built.rows.length + leftOut === 0 ? 1 : leftOut / (built.rows.length + leftOut);
  const brandRowCount = built.rows.filter((r) => r.source_code.startsWith("b:")).length;
  if (!args.allowIncomplete && (brandRowCount === 0 || share > MAX_LEFT_OUT_SHARE)) {
    console.error(`The build does not look complete: ${brandRowCount} brand rows, ${leftOut} records left out (${(share * 100).toFixed(1)}%).`);
    printCounts("Left out while building", built.problems);
    console.error("Check the column names and the files, or pass --allow-incomplete to go on anyway. Nothing was sent.");
    return 1;
  }
  const batches = chunk(built.rows, args.batchSize);

  const outDir = args.out ?? mkdtempSync(join(tmpdir(), "drug-import-"));
  mkdirSync(outDir, { recursive: true });
  const batchFiles = batches.map((rows, i) => {
    const file = join(outDir, `batch-${String(i + 1).padStart(4, "0")}.sql`);
    writeFileSync(file, batchSql(rows, args.release));
    return file;
  });
  const finishFile = join(outDir, "finish.sql");
  writeFileSync(finishFile, finishSql(args.release, sha256));

  console.log(`Release ${args.release}, BrandMaster.txt sha256 ${sha256}`);
  console.log(`Built ${built.rows.length} rows in ${batches.length} batch(es) of up to ${args.batchSize}; SQL in ${outDir}`);
  printCounts("Left out while building", built.problems);
  printCounts("Kept, with something missing", built.warnings);

  if (args.dryRun) {
    console.log("Dry run: nothing was sent. The database was not touched.");
    return 0;
  }

  const totals = { inserted: 0, updated: 0, skipped: 0 };
  const rejected: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  for (const [i, file] of batchFiles.entries()) {
    const run = runFile(file);
    const answer = run.ok ? findAnswer(run.output) : null;
    if (!answer) {
      console.error(`Batch ${i + 1}/${batchFiles.length} failed (${file}). Stopping before the release is finished.`);
      console.error(run.output.trim().slice(0, 2000));
      return 1;
    }
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) {
      if (typeof answer[k] === "number") totals[k] += answer[k] as number;
    }
    if (Array.isArray(answer.rejected)) for (const r of answer.rejected) add(rejected, (r as { reason?: unknown })?.reason);
    if (Array.isArray(answer.skipped_rows)) {
      for (const r of answer.skipped_rows) add(skipped, (r as { reason?: unknown })?.reason);
    }
    console.log(`Batch ${i + 1}/${batchFiles.length}: ${JSON.stringify({ inserted: answer.inserted, updated: answer.updated, skipped: answer.skipped })}`);
  }

  const finish = runFile(finishFile);
  const done = finish.ok ? findAnswer(finish.output) : null;
  if (!done) {
    console.error("Every batch ran but finishing the release failed. Run finish.sql again once the cause is fixed:");
    console.error(finishFile);
    console.error(finish.output.trim().slice(0, 2000));
    return 1;
  }
  console.log(`Totals: ${JSON.stringify(totals)}`);
  printCounts("Skipped by the database", skipped);
  printCounts("Rejected by the database", rejected);
  console.log(`Finished: ${JSON.stringify(done)}`);
  return 0;
}

const isMain = process.argv[1] !== undefined && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isMain) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
