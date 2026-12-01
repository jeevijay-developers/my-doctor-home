import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stripComments = (s: string) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "")
    .join("\n");

describe("commissionSplit (pricing helpers) client/edge parity", () => {
  const client = readFileSync(path.resolve(__dirname, "commissionSplit.ts"), "utf8");
  const edge = readFileSync(path.resolve(__dirname, "../../supabase/functions/_shared/commissionSplit.ts"), "utf8");

  it("are identical apart from comments", () => {
    expect(stripComments(edge)).toBe(stripComments(client));
  });
  it("comment stripping leaves real code (sanity)", () => {
    expect(stripComments(client)).toContain("export function resolveAuthoritativePrice");
  });
});
