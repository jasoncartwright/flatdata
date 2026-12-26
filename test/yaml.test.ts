import { describe, expect, it } from "vitest";

import { parseYaml } from "../src/data/yaml.ts";

describe("YAML", () => {
	it.each([
		["nested mappings", "a:\n  b: 1\n  c: x\nd: ~", { a: { b: 1, c: "x" }, d: null }],
		["a list at its key's indent", "a:\n- 1\n- 2\nb: 3", { a: [1, 2], b: 3 }],
		[
			"a list of mappings",
			"- id: 1\n  tags: [a, b]\n- id: 2\n",
			[{ id: 1, tags: ["a", "b"] }, { id: 2 }],
		],
		["lists within lists", "- - 1\n  - 2\n- 3", [[1, 2], 3]],
		[
			"comments and web addresses",
			"# top\na: http://x.org/#b # end\nc: d#e",
			{ a: "http://x.org/#b", c: "d#e" },
		],
		[
			"quotes",
			`a: "x\\ty\\u00e9"\nb: 'it''s'\n"c d": yes`,
			{ a: "x\ty\u00E9", b: "it's", "c d": "yes" },
		],
		["quotes over several lines", 'a: "one\n  two\n\n  three"', { a: "one two\nthree" }],
		[
			"codes that look like numbers",
			"a: 007\nb: 1.50\nc: 12345678901234567890",
			{ a: "007", b: 1.5, c: "12345678901234567890" },
		],
		["text kept as it is", "a: |\n  x\n    y\n\n  z\nb: |-\n  x\n", { a: "x\n  y\n\nz\n", b: "x" }],
		["folded text", "a: >\n  one\n  two\n\n  three\nb: 1", { a: "one two\nthree\n", b: 1 }],
		["text over several lines", "a: one\n  two\nb: 1", { a: "one two", b: 1 }],
		[
			"flow collections over several lines",
			"a: {b: [1,\n  two words], c: , 'd':e}",
			{ a: { b: [1, "two words"], c: null, d: "e" } },
		],
		[
			"anchors and merges",
			"base: &x\n  a: 1\n  b: 2\nmore:\n  <<: *x\n  b: 3\nsame: *x",
			{ base: { a: 1, b: 2 }, more: { a: 1, b: 3 }, same: { a: 1, b: 2 } },
		],
		["tags", "a: !!str 12\nb: !thing x", { a: "12", b: "x" }],
		["one marked document", "%YAML 1.2\n---\na: 1\n...\n", { a: 1 }],
		["several documents", "a: 1\n---\na: 2", [{ a: 1 }, { a: 2 }]],
		["Windows line endings", "a: 1\r\nb: 2\r\n", { a: 1, b: 2 }],
		["nothing", "# only a comment\n", null],
	])("reads %s", (_, text, value) => {
		expect(parseYaml(text)).toEqual(value);
	});

	it("keeps keys that objects already have", () => {
		expect(Object.keys(parseYaml("__proto__: 1\nconstructor: 2") ?? {})).toEqual([
			"__proto__",
			"constructor",
		]);
	});

	it.each([
		["a: 'open", "line 1"],
		["a: 1\n   b: 2\nc: [1, 2", "line"],
		["a:\n  b: 1\n    c: 2", "line 3"],
		["a: *missing", "missing"],
		["a: 1\n- b", "line 2"],
	])("says where %j goes wrong", (text, message) => {
		expect(() => parseYaml(text)).toThrow(message);
	});
});
