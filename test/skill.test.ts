// bb drops a skill whose frontmatter isn't valid YAML, and then rejects Desk's whole agent configuration (an unquoted "): " in the description is enough). Every value must be a plain word
// or a double-quoted string, which is valid YAML for any parser.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("skills/desk/SKILL.md", () => {
  const text = readFileSync(new URL("../skills/desk/SKILL.md", import.meta.url), "utf8");
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  it("has frontmatter with name desk and a description", () => {
    expect(m).not.toBeNull();
    const fields = Object.fromEntries(
      m![1]!.split("\n").map((line) => {
        const i = line.indexOf(": ");
        expect(i, `"${line}" isn't key: value`).toBeGreaterThan(0);
        const key = line.slice(0, i);
        const raw = line.slice(i + 2);
        const value = raw.startsWith('"') ? JSON.parse(raw) : raw;
        if (!raw.startsWith('"')) expect(raw, `${key} must be one plain word or a double-quoted string`).toMatch(/^[A-Za-z0-9_-]+$/);
        return [key, value];
      }),
    );
    expect(fields.name).toBe("desk");
    expect(String(fields.description).length).toBeGreaterThan(20);
  });
});
