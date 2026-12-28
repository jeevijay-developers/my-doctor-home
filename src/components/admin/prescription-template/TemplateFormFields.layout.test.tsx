import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import TemplateFormFields, { emptyTemplateFormValues, type SectionInfo } from "./TemplateFormFields";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { newCustomBlock } from "@/lib/prescriptionTemplate/config";
import type { TemplateConfig } from "@/lib/prescriptionTemplate/types";

const noop = () => undefined;
const view = (config: TemplateConfig, extra: { renderSection?: (i: SectionInfo, c: ReactNode) => ReactNode; layout?: "stack" | "grid"; meds?: () => ReactNode } = {}) =>
  render(
    <TemplateFormFields
      config={config} idPrefix="t" values={emptyTemplateFormValues()} onChange={noop} extra={{}} onExtraChange={noop}
      renderMedicines={extra.meds ?? (() => <div>MEDS</div>)} renderSection={extra.renderSection} layout={extra.layout}
    />,
  );
const card = (i: SectionInfo, c: ReactNode) => <section data-testid={`card-${i.title}`} aria-label={i.title}>{c}</section>;

describe("TemplateFormFields renderSection / layout", () => {
  it("default render has no wrappers and visible Vitals/Advice headings", () => {
    const { container } = view(defaultTemplateConfig());
    expect(container.querySelector("section")).toBeNull();
    expect(container.querySelector("#t-vitals-heading")?.className).not.toContain("sr-only");
    expect(container.querySelector("#t-advice-heading")?.className).not.toContain("sr-only");
    expect(container.querySelector("div.space-y-4")).not.toBeNull();
  });

  it("wraps each built-in block with its title, in the template's order", () => {
    const { container } = view(defaultTemplateConfig(), { renderSection: card });
    const titles = Array.from(container.querySelectorAll("section")).map((s) => s.getAttribute("aria-label"));
    expect(titles).toEqual(expect.arrayContaining(["Clinical details", "Medicines", "Advice", "Follow-up"]));
    expect(titles.indexOf("Clinical details")).toBeLessThan(titles.indexOf("Medicines"));
    expect(titles.indexOf("Medicines")).toBeLessThan(titles.indexOf("Advice"));
    expect(titles.indexOf("Advice")).toBeLessThan(titles.indexOf("Follow-up"));
  });

  it("keeps the Vitals and Advice headings in the DOM as sr-only when wrapped", () => {
    const cfg = defaultTemplateConfig();
    const { container } = view(cfg, { renderSection: card });
    const advice = container.querySelector("#t-advice-heading");
    expect(advice?.className).toContain("sr-only");
    expect(screen.getByRole("group", { name: "Advice" })).toBeInTheDocument();
  });

  it("does not wrap a block that renders nothing", () => {
    const cfg = defaultTemplateConfig();
    const advice = cfg.blocks.find((b) => b.type === "advice")!;
    (advice as { fields: string[] }).fields = [];
    const { container } = view(cfg, { renderSection: card });
    expect(container.querySelector('[aria-label="Advice"]')).toBeNull();
  });

  it("skips the medicines wrapper when the editor renders nothing", () => {
    const { container } = view(defaultTemplateConfig(), { renderSection: card, meds: () => null });
    expect(container.querySelector('[aria-label="Medicines"]')).toBeNull();
  });

  it("wraps a section-placed custom field under its own label", () => {
    const cfg = defaultTemplateConfig();
    cfg.blocks.push(newCustomBlock(cfg.blocks, "text", "OPD number"));
    const { container } = view(cfg, { renderSection: card });
    expect(container.querySelector('[aria-label="OPD number"]')).not.toBeNull();
  });

  it("grid layout uses responsive columns", () => {
    const { container } = view(defaultTemplateConfig(), { layout: "grid" });
    const diag = screen.getByLabelText("Diagnosis").parentElement!;
    expect(diag.className).toContain("lg:col-span-2");
    expect(diag.parentElement!.className).toContain("sm:grid-cols-2");
    expect(screen.getByLabelText("Symptoms").parentElement!.className).toContain("lg:col-span-3");
    expect(screen.getByLabelText("General advice").parentElement!.className).toContain("lg:col-span-2");
    expect(screen.getByLabelText("General advice").parentElement!.parentElement!.className).toContain("lg:grid-cols-2");
    expect(container.querySelector(".grid.grid-cols-2.sm\\:grid-cols-3.xl\\:grid-cols-4")).not.toBeNull();
  });

  it("stack layout keeps the dialog vitals grid", () => {
    const { container } = view(defaultTemplateConfig());
    expect(container.querySelector(".xl\\:grid-cols-4")).toBeNull();
  });
});
