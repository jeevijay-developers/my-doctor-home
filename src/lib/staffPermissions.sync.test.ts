import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Both files must declare exactly the same permission-key set. They're
// duplicated by hand (Deno edge functions can't import from src/), so this
// test is what catches one file getting a key the other doesn't.
function extractKeys(source: string): string[] {
  const matches = source.matchAll(/"([a-z_]+\.[a-z_]+)"/g);
  return [...new Set([...matches].map((m) => m[1]))].sort();
}

describe("staffPermissions client/edge sync", () => {
  it("declares the same permission keys in both files", () => {
    const client = readFileSync(resolve(__dirname, "staffPermissions.ts"), "utf-8");
    const edge = readFileSync(resolve(__dirname, "../../supabase/functions/_shared/staffPermissions.ts"), "utf-8");
    expect(extractKeys(edge)).toEqual(extractKeys(client));
  });
});
