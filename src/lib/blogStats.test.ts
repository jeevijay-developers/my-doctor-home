import { describe, expect, it } from "vitest";
import { blogStats, htmlToPlainText } from "./blogStats";

describe("blogStats", () => {
  it("is empty for no content", () => {
    expect(blogStats("")).toEqual({ words: 0, characters: 0, readingMinutes: 0, guidance: "empty" });
    expect(blogStats("<p></p>").words).toBe(0);
  });
  it("strips tags and separates blocks", () => {
    expect(htmlToPlainText("<h2>Hi</h2><p>one&nbsp;two <strong>three</strong></p><ul><li>a</li><li>b</li></ul>")).toBe("Hi one two three a b");
    expect(blogStats("<p>one two</p><p>three</p>").words).toBe(3);
  });
  it("counts characters of visible text only", () => {
    expect(blogStats('<p class="x">abc</p>').characters).toBe(3);
  });
  it("estimates reading time and length guidance", () => {
    const body = (n: number) => `<p>${"word ".repeat(n)}</p>`;
    expect(blogStats(body(100))).toMatchObject({ guidance: "short", readingMinutes: 1 });
    expect(blogStats(body(800))).toMatchObject({ guidance: "good", readingMinutes: 4 });
    expect(blogStats(body(3000)).guidance).toBe("long");
  });
});
