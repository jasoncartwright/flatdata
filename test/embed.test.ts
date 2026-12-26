import { describe, expect, it } from "vitest";
import docs from "../docs/writing-links.html?raw";
import headers from "../public/_headers?raw";
import llms from "../public/llms.txt?raw";
import { EMBED_PARAMS, embedAddress, embedHtml, parseEmbed } from "../src/embed.ts";
import { findPlace } from "../src/sources/index.ts";
import { parseView } from "../src/view.ts";

const FILE = "/github.com/givefood/data/foodbanks.csv";

function reopen(address: string): ReturnType<typeof parseEmbed> {
	const { pathname, search } = new URL(address, "https://flatdata.app");
	return parseEmbed(pathname, search);
}

describe("embeds", () => {
	it("survive a round trip", () => {
		const columns = ["name", "Price, GBP", "50% & up", "naïve=yes"];
		const view = { filters: { country: "=Wales" }, search: "a b", map: "lat,lng" };
		const embed = reopen(embedAddress(FILE, view, { columns, isMapOnly: true }));
		expect(embed).toMatchObject({ pathname: FILE, columns, isMapOnly: true });
		expect(parseView(embed?.search ?? "", embed?.pathname)).toEqual(view);
	});

	it("stay short when there is little to say", () => {
		const view = { filters: {} };
		expect(embedAddress(FILE, view, { isMapOnly: false })).toBe(`/embed${FILE}`);
		expect(embedAddress(FILE, { ...view, map: "" }, { isMapOnly: true })).toBe(
			`/embed${FILE}?show=map`,
		);
		expect(embedAddress(FILE, { ...view, map: "" }, { isMapOnly: false })).toBe(
			`/embed${FILE}?map=`,
		);
	});

	it("leave out comparisons", () => {
		const view = { filters: {}, compare: "previous", matchBy: "id", only: "added" as const };
		expect(embedAddress(FILE, view, { isMapOnly: false })).toBe(`/embed${FILE}`);
	});

	it("keep a file's own query, even with the same names", () => {
		const place = findPlace("/example.com/export", "?columns=a,b&show=all");
		const address = typeof place === "object" ? place.address : "";
		const embed = reopen(
			embedAddress(address, { filters: {} }, { columns: ["a"], isMapOnly: false }),
		);
		expect(embed?.columns).toEqual(["a"]);
		const file = findPlace(embed?.pathname ?? "", embed?.search ?? "");
		expect(typeof file === "object" && "fileRequests" in file && file.fileRequests()).toEqual([
			{ url: "https://example.com/export?columns=a,b&show=all" },
		]);
	});

	it("count every address that other sites may frame, however it is written", () => {
		for (const path of ["/embed/", "/embed/x", "/Embed/x.com/a.csv", "/%65mbed/x.com/a.csv"]) {
			expect(parseEmbed(path, ""), path).toBeDefined();
		}
		for (const path of ["/", FILE, "/embedded/x", "/github.com/embed/x"]) {
			expect(parseEmbed(path, ""), path).toBeUndefined();
		}
	});

	it("are the only pages that other sites may frame", () => {
		const [site = "", embeds = ""] = headers.split("/embed/*");
		expect(site).toContain("frame-ancestors 'none'");
		expect(embeds).toContain("! Content-Security-Policy");
		expect(embeds).not.toContain("frame-ancestors");
	});

	it("can't break out of their HTML", () => {
		expect(embedHtml('/embed/x.com/"a".csv?a=1&b=2', '"><b>', 300)).toBe(
			'<iframe src="https://flatdata.app/embed/x.com/&quot;a&quot;.csv?a=1&amp;b=2" title="&quot;>&lt;b>" width="100%" height="300" loading="lazy" style="border:0"></iframe>',
		);
	});

	it("are written the same way in the docs and llms.txt", () => {
		const view = { filters: {}, search: "cornwall" };
		const choice = { columns: ["name", "phone"], isMapOnly: false };
		const html = embedHtml(embedAddress(FILE, view, choice), "foodbanks.csv", 420);
		expect(llms).toContain(html);
		expect(docs).toContain(
			html.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
		);
		for (const name of EMBED_PARAMS) {
			expect(llms).toContain(`- \`${name}\`: `);
			expect(docs).toContain(`<th scope="row"><code>${name}</code></th>`);
		}
	});
});
