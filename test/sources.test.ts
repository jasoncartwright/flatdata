import { describe, expect, it } from "vitest";

import { findInput, findPlace } from "../src/sources/index.ts";
import type { Place } from "../src/sources/source.ts";

function place(address: string): Place {
	const url = new URL(address, "https://flatdata.app");
	const found = findPlace(url.pathname, url.search);
	if (typeof found === "string" || !("fileRequests" in found)) {
		throw new TypeError(`${address} didn't give a file or a repository`);
	}
	return found;
}

function fileUrl({ fileRequests }: Place, version?: string): string | undefined {
	return fileRequests(version)[0]?.url;
}

/** What Cloudflare does to an address before serving the page. */
function tidy(address: string): string {
	const [path = "", ...query] = address.split("?");
	const parts = path.split("/").map((part) => encodeURIComponent(decodeURIComponent(part)));
	return [
		parts
			.join("/")
			.replaceAll("%2F", "/")
			.replaceAll(/\/{2,}/gu, "/"),
		...query,
	].join("?");
}

const RAW = "https://raw.githubusercontent.com";

describe("GitHub addresses", () => {
	it.each([
		["/github.com/givefood/data/foodbanks.csv", `${RAW}/givefood/data/HEAD/foodbanks.csv`],
		["/givefood/data/foodbanks.csv", `${RAW}/givefood/data/HEAD/foodbanks.csv`],
		["/https://github.com/givefood/data/foodbanks.csv", `${RAW}/givefood/data/HEAD/foodbanks.csv`],
		["/github.com/a/b/blob/main/x/y%20z.csv?plain=1", `${RAW}/a/b/main/x/y%20z.csv`],
		["/a/b/blob/refs/heads/dev/x.csv", `${RAW}/a/b/dev/x.csv`],
		["/raw.githubusercontent.com/a/b/refs/heads/main/x.csv", `${RAW}/a/b/main/x.csv`],
		["/a/b.git/x.csv", `${RAW}/a/b/HEAD/x.csv`],
	])("opens %s", (address, file) => {
		expect(fileUrl(place(address))).toBe(file);
	});

	it("opens old flatgithub.com links", () => {
		const found = place("/githubocto/flat-demo?filename=data%2Fbtc.json&sha=abcdef1&sort=a,asc");
		expect(found.path).toBe("data/btc.json");
		expect(fileUrl(found, "abcdef1")).toBe(`${RAW}/githubocto/flat-demo/abcdef1/data/btc.json`);
	});

	it("tells repositories and folders from files", () => {
		expect(place("/a/b")).toMatchObject({ path: undefined, folder: undefined });
		expect(place("/a/b/tree/main/data")).toMatchObject({ path: undefined, folder: "data" });
	});

	it("gives an address that reopens the same place", () => {
		for (const address of [
			"/github.com/a/b",
			"/github.com/a/b/data/x.csv",
			"/github.com/a/b/tree/main",
			"/github.com/a/b/blob/main/x.csv",
			"/github.com/a/b/blob/HEAD/raw/x.csv",
			"/gitlab.com/a/b/-/blob/main/x.csv",
			"/gitlab.com/a/b",
			"/gitlab.example.org/a/b/c/-/tree/HEAD",
			"/example.com/data.csv",
			"/example.com/api/people/",
			"/example.com/api/people/%3Fformat%3Djson",
			"/example.com/export%3Fformat%3Dcsv%26sort%3Dup",
			"/example.com/what%253F.csv%3Fa%3D1",
		]) {
			expect(place(address).address).toBe(address);
		}
	});

	it("opens an owner's repositories when only the owner is given", () => {
		const owner = { title: "givefood", address: "/github.com/givefood" };
		expect(findPlace("/givefood", "")).toMatchObject(owner);
		expect(findPlace("/github.com/givefood/", "")).toMatchObject(owner);
		expect(findPlace("/gitlab.com/gitlab-org", "")).toMatchObject({ title: "gitlab-org" });
		expect(findPlace("/raw.githubusercontent.com/givefood", "")).toBe("incomplete");
		expect(findPlace("/github.com", "")).toBe("incomplete");
	});
});

describe("GitLab addresses", () => {
	const api = "https://gitlab.com/api/v4/projects";

	it("opens files", () => {
		expect(fileUrl(place("/gitlab.com/group/project/data/x.csv"))).toBe(
			`${api}/group%2Fproject/repository/files/data%2Fx.csv/raw?ref=HEAD`,
		);
		expect(fileUrl(place("/gitlab.com/a/b/c/-/blob/main/x.csv"))).toBe(
			`${api}/a%2Fb%2Fc/repository/files/x.csv/raw?ref=main`,
		);
	});

	it("recognises other GitLab servers by their addresses", () => {
		expect(fileUrl(place("/gitlab.gnome.org/GNOME/gtk/-/raw/main/x.json"))).toBe(
			"https://gitlab.gnome.org/api/v4/projects/GNOME%2Fgtk/repository/files/x.json/raw?ref=main",
		);
	});
});

describe("any other address", () => {
	it("opens a file without lists or versions", () => {
		const found = place("/example.com/data/x.csv");
		expect(fileUrl(found)).toBe("https://example.com/data/x.csv");
		expect(found.listFiles).toBeUndefined();
		expect(found.listVersions).toBeUndefined();
	});

	it("keeps the file's own query apart from sorting and filters", () => {
		const typed = place("/https://example.com/export?format=csv&id=3&sort=name,asc");
		expect(fileUrl(typed)).toBe("https://example.com/export?format=csv&id=3");
		expect(fileUrl(place(`${typed.address}?sort=name,asc`))).toBe(fileUrl(typed));
	});

	it("survives the way Cloudflare tidies addresses", () => {
		for (const url of [
			"https://example.com:8080/a%2Fb/what%3F.csv?q=a%26b&c=d%2Fe+f&from=http%3A%2F%2Fx.org%2Fy",
			"https://example.com/export?url=https://x.org/a.csv&n=1%25",
			"https://example.com/x+y,z%20(1).csv",
		]) {
			const found = findInput(url);
			const address = typeof found === "object" ? found.address : "";
			const reopened = new URL(fileUrl(place(tidy(address))) ?? "");
			expect(reopened.pathname).toBe(new URL(url).pathname);
			expect([...reopened.searchParams]).toEqual([...new URL(url).searchParams]);
			expect(place(tidy(address)).address).toBe(address);
		}
		expect(fileUrl(place(tidy("/https://example.com/x.csv")))).toBe("https://example.com/x.csv");
	});

	it("refuses things that aren't addresses", () => {
		expect(findPlace("/what is this.", "")).toBe("invalid");
		expect(findPlace("/../x", "")).toBe("invalid");
		expect(findPlace("/", "")).toBe("home");
	});
});

describe("pasted text", () => {
	it.each([
		["https://github.com/a/b/blob/main/x.csv?plain=1#L3", `${RAW}/a/b/main/x.csv`],
		["  github.com/a/b/x.csv ", `${RAW}/a/b/HEAD/x.csv`],
		["https://flatdata.app/github.com/a/b/x.csv?sort=a,asc", `${RAW}/a/b/HEAD/x.csv`],
		["https://example.com/x.csv?sort=up", "https://example.com/x.csv?sort=up"],
	])("opens %s", (text, file) => {
		const found = findInput(text);
		expect(fileUrl(place(typeof found === "object" ? found.address : ""))).toBe(file);
	});
});
