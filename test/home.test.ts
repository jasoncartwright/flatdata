import { describe, expect, it } from "vitest";
import page from "../home.html?raw";
import { findPlace } from "../src/sources/index.ts";

const files = import.meta.glob("../public/favicons/*", { query: "?url" });

const links = [...page.matchAll(/<a href="(\/[^"]+)"/gu)].flatMap(([, address = ""]) =>
	address === "/docs" ? [] : [address],
);

describe("the home page", () => {
	it("has examples in its HTML", () => {
		expect(links.length).toBeGreaterThan(5);
	});

	it("has an icon for each example", () => {
		const icons = [...page.matchAll(/<img src="\/favicons\/([^"]+)"/gu)].map(([, name]) => name);
		expect(icons).toHaveLength(links.length);
		for (const name of icons) {
			expect(files).toHaveProperty([`../public/favicons/${name}`]);
		}
	});

	it.each(links)("links to a file with %s", (address) => {
		const { pathname, search } = new URL(address, "https://flatdata.app");
		expect(findPlace(pathname, search)).toHaveProperty("path");
	});
});
