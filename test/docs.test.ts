import { describe, expect, it } from "vitest";
import page from "../docs.html?raw";
import { findPlace } from "../src/sources/index.ts";
import { VIEW_PARAMS } from "../src/view.ts";

const [content = "", contents = ""] = page.split("<nav");

function textOf(html: string): string {
	return html.replaceAll(/\s+/gu, " ").trim();
}

const headings = [...content.matchAll(/<h[23] id="([^"]+)">([^<]+)<\/h[23]>/gu)].map(
	([, id = "", text = ""]) => ({ id, text: textOf(text) }),
);
const listed = [...contents.matchAll(/<a href="#([^"]+)"\s*>([^<]+)<\/a\s*>/gu)].map(
	([, id = "", text = ""]) => ({ id, text: textOf(text) }),
);
const links = [...content.matchAll(/href="(\/[^"]+)"/gu)].flatMap(([, address = ""]) =>
	address === "/docs" || address === "/icon.svg" ? [] : [address.replaceAll("&amp;", "&")],
);

describe("the docs page", () => {
	it("lists every heading beside the text, in order", () => {
		expect(headings.length).toBeGreaterThan(10);
		expect(headings).toHaveLength(content.match(/<h[23]/gu)?.length ?? 0);
		expect(listed).toEqual(headings);
		expect(new Set(headings.map(({ id }) => id)).size).toBe(headings.length);
	});

	it("only links to sections that are there", () => {
		const ids = headings.map(({ id }) => id);
		for (const [, id] of content.matchAll(/href="#([^"]+)"/gu)) {
			expect(ids).toContain(id);
		}
	});

	it("describes every parameter", () => {
		for (const name of VIEW_PARAMS) {
			expect(content).toContain(`<th scope="row"><code>${name}</code></th>`);
		}
	});

	it.each(links)("has an example that opens something: %s", (address) => {
		const { pathname, search } = new URL(address, "https://flatdata.app");
		expect(findPlace(pathname, search)).toBeTypeOf("object");
	});
});
