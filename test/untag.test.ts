import { describe, expect, it } from "vitest";
import { untag } from "../src/untag.js";

describe("the voice app's tags in a reply", () => {
  it("go, the text between them stays", () => {
    expect(untag("<tell>One **two**.\n\n- three</tell>")).toBe("One **two**.\n\n- three");
    expect(untag("A <insert>b</insert> c")).toBe("A b c");
    expect(untag("<insert>\n**d** e\n</insert>")).toBe("\n**d** e\n");
  });
  it("stay in code, and other tags stay", () => {
    expect(untag("Write `<tell>` or\n```\n<insert>x</insert>\n```\n<b>y</b>")).toBe("Write `<tell>` or\n```\n<insert>x</insert>\n```\n<b>y</b>");
  });
});
