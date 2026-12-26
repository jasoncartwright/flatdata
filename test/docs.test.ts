import { describe, expect, it } from "vitest";
import oldPage from "../docs.html?raw";
import { addDocsLayout, DOCS_PAGES } from "../docs/layout.ts";
import { movedTo } from "../src/docs-moved.ts";
import { findPlace } from "../src/sources/index.ts";
import { VIEW_PARAMS } from "../src/view.ts";

const files = import.meta.glob<string>("../docs/*.html", {
	query: "?raw",
	import: "default",
	eager: true,
});
const pages = new Map([
	["/docs", oldPage],
	...DOCS_PAGES.map(({ path }) => [path, files[`..${path}.html`] ?? ""] as const),
]);

function idsOn(path: string): Array<string> {
	return [...(pages.get(path) ?? "").matchAll(/<h[23] id="([^"]+)"/gu)].map(([, id = ""]) => id);
}

/** Whether there is a page there, and a section too if the address names one. */
function leadsSomewhere(address: string): boolean {
	const [path = "", id] = address.split("#", 2);
	return pages.has(path) && (id === undefined || idsOn(path).includes(id));
}

const links = [...pages].flatMap(([page, html]) =>
	[...html.matchAll(/<a\s+href="([/#][^"]+)"/gu)].map(([, href = ""]) => {
		const address = href.replaceAll("&amp;", "&");
		return address.startsWith("#") ? page + address : address;
	}),
);

describe("the docs pages", () => {
	it("are all listed", () => {
		expect(Object.keys(files)).toHaveLength(DOCS_PAGES.length);
	});

	it.each(DOCS_PAGES)("$path has its title, address and lists", ({ path, title }) => {
		const page = pages.get(path) ?? "";
		expect(page).toContain(`<h1>${title}</h1>`);
		expect(page).toContain(`href="https://flatdata.app${path}"`);
		expect(oldPage).toContain(`<a href="${path}">${title}</a>`);
		const full = addDocsLayout(page, `${path}.html`);
		expect(full).toContain(`<a href="${path}" aria-current="page">${title}</a>`);
		const ids = idsOn(path);
		expect(ids.length).toBeGreaterThan(2);
		expect(ids).toHaveLength(page.match(/<h[23]/gu)?.length ?? 0);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of ids) {
			expect(full).toMatch(new RegExp(`<li[^>]*><a href="#${id}">`, "u"));
		}
	});

	it("describe every parameter", () => {
		for (const name of VIEW_PARAMS) {
			expect(pages.get("/docs/writing-links")).toContain(
				`<th scope="row"><code>${name}</code></th>`,
			);
		}
	});

	it.each(links)("have a link that works: %s", (address) => {
		if (address === "/") {
			return;
		}
		if (/^\/docs(?:[/#]|$)/u.test(address)) {
			expect(leadsSomewhere(address)).toBe(true);
			return;
		}
		const { pathname, search } = new URL(address, "https://flatdata.app");
		expect(findPlace(pathname, search)).toBeTypeOf("object");
	});

	it.each([
		["open", "/docs/opening-files"],
		["github", "/docs/opening-files#github"],
		["private", "/docs/opening-files#private"],
		["tabs", "/docs/using-the-table#tabs"],
		["history", "/docs/tracking-changes#history"],
		["parameters", "/docs/writing-links#parameters"],
		["problems", "/docs/fixing-problems"],
		["privacy", "/docs/privacy"],
	])("still open from the old page's #%s", (id, address) => {
		expect(movedTo("/docs", `#${id}`)).toBe(address);
		expect(leadsSomewhere(address)).toBe(true);
	});

	it("leave other addresses alone", () => {
		expect(movedTo("/docs", "")).toBeUndefined();
		expect(movedTo("/docs/opening-files", "#github")).toBeUndefined();
	});
});
