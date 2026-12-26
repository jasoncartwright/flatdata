import { describe, expect, it } from "vitest";
import page from "../home.html?raw";
import { findPlace } from "../src/sources/index.ts";

const links = [...page.matchAll(/<a href="(\/[^"]+)"/gu)].map(([, address = ""]) => address);

describe("the home page", () => {
	it("has examples in its HTML", () => {
		expect(links.length).toBeGreaterThan(5);
	});

	it.each(links)("links to a file with %s", (address) => {
		const { pathname, search } = new URL(address, "https://flatdata.app");
		expect(findPlace(pathname, search)).toHaveProperty("path");
	});
});
