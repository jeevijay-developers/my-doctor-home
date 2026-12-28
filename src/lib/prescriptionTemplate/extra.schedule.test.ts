import { describe, it, expect } from "vitest";
import { defaultTemplateConfig } from "./defaults";
import { cleanExtra, parseExtra } from "./extra";
import { parseTemplateConfig } from "./config";

describe("sys_schedule in extra", () => {
  it("is kept when valid and the template prints medicines", () => {
    for (const v of ["en", "hi", "both"]) expect(cleanExtra(defaultTemplateConfig(), { sys_schedule: v })).toEqual({ sys_schedule: v });
    expect(parseExtra({ sys_schedule: "hi" })).toEqual({ sys_schedule: "hi" });
  });
  it("is dropped when invalid, absent, or the template has no medicines block", () => {
    expect(cleanExtra(defaultTemplateConfig(), { sys_schedule: "fr" })).toEqual({});
    expect(cleanExtra(defaultTemplateConfig(), {})).toEqual({});
    const cfg = defaultTemplateConfig();
    cfg.blocks = cfg.blocks.filter((b) => b.type !== "medicines");
    expect(cleanExtra(cfg, { sys_schedule: "en" })).toEqual({});
  });
  it("custom block ids may still not start with sys_", () => {
    const cfg = defaultTemplateConfig();
    const parsed = parseTemplateConfig({
      ...cfg,
      blocks: [...cfg.blocks, { id: "sys_schedule", type: "custom", enabled: true, label: "X", fieldType: "text", options: [] }],
    });
    expect(parsed.blocks.some((b) => b.id === "sys_schedule")).toBe(false);
  });
});
