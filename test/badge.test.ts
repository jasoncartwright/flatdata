import { describe, expect, it } from "vitest";
import docs from "../docs/writing-links.html?raw";
import llms from "../public/llms.txt?raw";
import { badgeHtml, badgeMarkdown } from "../src/badge.ts";

const FILE = "/github.com/givefood/data/foodbanks.csv";

describe("the badge", () => {
	it("links to the file", () => {
		expect(badgeMarkdown(FILE)).toBe(
			`[![Open in Flat Data](https://flatdata.app/badge.svg)](https://flatdata.app${FILE})`,
		);
		expect(badgeHtml(`${FILE}?q=a&map=`)).toBe(
			`<a href="https://flatdata.app${FILE}?q=a&amp;map="><img src="https://flatdata.app/badge.svg" alt="Open in Flat Data"></a>`,
		);
	});

	it("keeps awkward addresses in one piece", () => {
		expect(badgeMarkdown('/example.com/a (1)|"b".csv')).toContain(
			"(https://flatdata.app/example.com/a%20%281%29%7C%22b%22.csv)",
		);
	});

	it("is written the same way in the docs and llms.txt", () => {
		expect(docs).toContain(badgeMarkdown(FILE));
		expect(docs).toContain(badgeHtml(FILE).replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
		expect(llms).toContain(badgeMarkdown(FILE));
	});
});
