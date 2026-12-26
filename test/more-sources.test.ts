import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findVersionByDate } from "../src/sources/find-version.ts";
import { findInput, findPlace } from "../src/sources/index.ts";
import { moveTab } from "../src/sources/sheets.ts";
import type { Owner, Place, Version } from "../src/sources/source.ts";
import { MemoryStorage } from "./memory-storage.ts";

type Answer = (url: URL, form?: URLSearchParams) => Response | undefined;

const asked: Array<string> = [];
let answer: Answer = () => undefined;

beforeEach(() => {
	asked.length = 0;
	vi.stubGlobal("sessionStorage", new MemoryStorage());
	vi.stubGlobal("localStorage", new MemoryStorage());
	vi.stubGlobal("fetch", async (url: string, { body }: { body?: URLSearchParams }) => {
		asked.push(url);
		return await Promise.resolve(answer(new URL(url), body) ?? new Response("", { status: 404 }));
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function find(address: string): Place | Owner {
	const url = new URL(address, "https://flatdata.app");
	const found = findPlace(url.pathname, url.search);
	if (typeof found === "string") {
		throw new TypeError(`${address} is ${found}`);
	}
	return found;
}

function place(address: string): Place {
	const found = find(address);
	if (!("fileRequests" in found)) {
		throw new TypeError(`${address} is an owner`);
	}
	return found;
}

function owner(address: string): Owner {
	const found = find(address);
	if (!("listRepositories" in found)) {
		throw new TypeError(`${address} is a place`);
	}
	return found;
}

const GIST = "0123456789abcdef0123";
const COMMIT = "a".repeat(40);
const SHEET = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
const EXPORT = `https://docs.google.com/spreadsheets/d/${SHEET}/export?`;
const FORGEJO = "https://codeberg.org/api/v1/repos/a/b/media";
const BITBUCKET = "https://api.bitbucket.org/2.0/repositories/a/b/src";
const DATASET = "https://huggingface.co/datasets/a/b/resolve";
const RAW_GIST = `https://gist.githubusercontent.com/a/${GIST}/raw`;

describe("addresses", () => {
	it.each([
		["/codeberg.org/a/b/data/x.csv", `${FORGEJO}/data/x.csv?`],
		["/codeberg.org/a/b/src/branch/main/x.csv", `${FORGEJO}/x.csv?ref=main`],
		["/codeberg.org/a/b/raw/tag/v1/x%20y.csv", `${FORGEJO}/x%20y.csv?ref=v1`],
		["/codeberg.org/a/b/src/commit/HEAD/src/branch/x.csv", `${FORGEJO}/src/branch/x.csv?`],
		[
			"/git.example.org/a/b/src/branch/new%252Flook/x.csv",
			"https://git.example.org/api/v1/repos/a/b/media/x.csv?ref=new%2Flook",
		],
		["/bitbucket.org/a/b/data/x.csv", `${BITBUCKET}/HEAD/data/x.csv`],
		["/bitbucket.org/a/b/src/main/x.csv", `${BITBUCKET}/main/x.csv`],
		["/bitbucket.org/a/b/src/HEAD/src/x.csv", `${BITBUCKET}/HEAD/src/x.csv`],
		["/huggingface.co/datasets/a/b/data/x.csv", `${DATASET}/main/data/x.csv`],
		["/hf.co/datasets/a/b/blob/v1/x.csv", `${DATASET}/v1/x.csv`],
		[
			"/huggingface.co/datasets/a/b/resolve/refs/convert/x/y.csv",
			`${DATASET}/refs%2Fconvert%2Fx/y.csv`,
		],
		["/huggingface.co/a/b/resolve/main/x.json", "https://huggingface.co/a/b/resolve/main/x.json"],
		[`/gist.github.com/a/${GIST}/x.csv`, `${RAW_GIST}/x.csv`],
		[`/gist.github.com/a/${GIST}/${COMMIT}/x.csv`, `${RAW_GIST}/${COMMIT}/x.csv`],
		[`/gist.githubusercontent.com/a/${GIST}/raw/${COMMIT}/x.csv`, `${RAW_GIST}/${COMMIT}/x.csv`],
		[`/gist.githubusercontent.com/a/${GIST}/raw/x.csv`, `${RAW_GIST}/x.csv`],
		[`/docs.google.com/spreadsheets/d/${SHEET}`, `${EXPORT}format=csv`],
		[
			`/docs.google.com/spreadsheets/d/${SHEET}/edit?usp=sharing&gid=7`,
			`${EXPORT}gid=7&format=csv`,
		],
		[`/docs.google.com/spreadsheets/u/0/d/${SHEET}/view%3Fgid%3D7`, `${EXPORT}gid=7&format=csv`],
		[
			"/docs.google.com/spreadsheets/d/e/2PACX-0123456789/pubhtml?gid=7&single=true",
			"https://docs.google.com/spreadsheets/d/e/2PACX-0123456789/pub?gid=7&output=csv&single=true",
		],
	])("opens %s, from an address that lasts", (address, file) => {
		const found = place(address);
		expect(found.fileRequests()[0]?.url).toBe(file);
		// Cloudflare decodes each part of a path once, and encodes it again.
		const path = found.address
			.split("/")
			.map((part) => encodeURIComponent(decodeURIComponent(part)))
			.join("/")
			.replaceAll("%2F", "/");
		expect(place(path).address).toBe(found.address);
		expect(place(path).fileRequests()[0]?.url).toBe(file);
	});

	it.each([
		["/codeberg.org/a", "/codeberg.org/a"],
		["/bitbucket.org/a/", "/bitbucket.org/a"],
		["/huggingface.co/a", "/huggingface.co/a"],
		["/gist.github.com/a", "/gist.github.com/a"],
	])("lists what %s holds", (address, expected) => {
		expect(owner(address).address).toBe(expected);
	});

	it("leaves pages that hold no data to be opened like any other site's", () => {
		expect(place("/huggingface.co/docs").site).toBe("huggingface.co");
		expect(place("/docs.google.com/document/d/abc/export").site).toBe("docs.google.com");
		expect(place("/example.org/a/b/src/x.csv").site).toBe("example.org");
		expect(findPlace("/huggingface.co/datasets/a", "")).toBe("incomplete");
		expect(findPlace("/gist.github.com/a/b", "")).toBe("invalid");
	});

	it("moves the tab of a sheet out of the hash", () => {
		const sheet = `https://docs.google.com/spreadsheets/d/${SHEET}/edit`;
		expect(moveTab(`${sheet}#gid=5`)).toBe(`${sheet}?gid=5`);
		expect(moveTab(`${sheet}?gid=0#gid=5`)).toBe(`${sheet}?gid=0&gid=5`);
		expect(moveTab("https://example.com/x.csv#gid=5")).toBe("https://example.com/x.csv#gid=5");
		expect(findInput(`${sheet}?gid=0#gid=5`)).toMatchObject({
			address: `/docs.google.com/spreadsheets/d/${SHEET}/edit%3Fgid%3D5`,
		});
	});
});

describe("versions by date", () => {
	const all = Array.from({ length: 95 }, (_, index): Version => ({
		id: String(index),
		date: new Date(Date.UTC(2026, 0, 200 - index)).toISOString(),
		message: "",
	}));
	const read = vi.fn(
		async (page: number) =>
			await Promise.resolve({
				versions: all.slice((page - 1) * 10, page * 10),
				hasMore: page * 10 < all.length,
			}),
	);

	it("finds each one, in a few steps", async () => {
		for (const { id, date } of all) {
			read.mockClear();
			const found = await findVersionByDate(read, date);
			expect(found?.id).toBe(id);
			expect(read.mock.calls.length).toBeLessThan(10);
		}
		expect(await findVersionByDate(read, "2020-01-01T00:00:00Z")).toBeUndefined();
	});
});

describe("Forgejo", () => {
	it("lists files over several pages", async () => {
		answer = ({ searchParams }) => {
			const page = Number(searchParams.get("page"));
			const tree = page === 1 ? ["a.csv", "b.txt"] : ["c.json"];
			return Response.json({
				tree: tree.map((path) => ({ path, type: "blob", size: 5 })),
				total_count: 3,
				truncated: true,
			});
		};
		const list = await place("/codeberg.org/a/b").listFiles?.();
		expect(list).toEqual({
			files: [
				{ path: "a.csv", size: 5, address: "/codeberg.org/a/b/a.csv" },
				{ path: "c.json", size: 5, address: "/codeberg.org/a/b/c.json" },
			],
			isPartial: false,
		});
	});

	it("reads a file's versions", async () => {
		answer = () =>
			Response.json(
				[{ sha: COMMIT, commit: { message: "One\n\nTwo", committer: { date: "2026-01-02" } } }],
				{ headers: { "x-total-count": "120" } },
			);
		const page = await place("/codeberg.org/a/b/x.csv").listVersions?.(2);
		expect(page).toMatchObject({ hasMore: true, lastPage: 3, versions: [{ message: "One" }] });
		expect(asked[0]).toContain("path=x.csv&limit=50&page=2");
	});
});

describe("Bitbucket", () => {
	it("follows the pages of a file list, on its own API only", async () => {
		answer = ({ href, searchParams }) => {
			expect(href.startsWith("https://api.bitbucket.org/")).toBe(true);
			const isFirst = !searchParams.has("page");
			return Response.json({
				values: [{ path: isFirst ? "a.csv" : "b.json", size: 1 }],
				next: isFirst ? `${BITBUCKET}/HEAD/?page=2` : "https://example.com/more",
			});
		};
		const list = await place("/bitbucket.org/a/b").listFiles?.();
		expect(list?.files.map(({ path }) => path)).toEqual(["a.csv", "b.json"]);
		expect(asked).toHaveLength(2);
	});

	it("opens a branch with a slash in its name by its commit", async () => {
		answer = () =>
			Response.json({
				values: [
					{ name: "new/look", type: "branch", target: { hash: COMMIT } },
					{ name: "v1", type: "tag", target: { hash: COMMIT } },
				],
			});
		const page = await place("/bitbucket.org/a/b/x.csv").listRefs?.(1);
		expect(page?.refs.map(({ address }) => address)).toEqual([
			`/bitbucket.org/a/b/src/${COMMIT}/x.csv`,
			"/bitbucket.org/a/b/src/v1/x.csv",
		]);
	});
});

describe("Gists", () => {
	it("uses the owner GitHub gives, and counts versions from the one asked for", async () => {
		answer = ({ pathname }) =>
			pathname.endsWith("/commits")
				? Response.json(["c", "b", "a"].map((version) => ({ version, committed_at: "2026-01-01" })))
				: Response.json({
						files: { "x.csv": { filename: "x.csv", size: 2 }, "x.md": { filename: "x.md" } },
						owner: { login: "someone" },
					});
		const list = await place(`/gist.github.com/${GIST}`).listFiles?.();
		expect(list?.files).toEqual([
			{ path: "x.csv", size: 2, address: `/gist.github.com/someone/${GIST}/x.csv` },
		]);
		const { listVersions, findVersion } = place(`/gist.github.com/a/${GIST}/x.csv`);
		expect((await listVersions?.(1, "b"))?.versions.map(({ id }) => id)).toEqual(["b", "a"]);
		expect(await findVersion?.()).toMatchObject({ current: { id: "c" }, previous: { id: "b" } });
	});
});

const toCommit = (id: number): object => ({
	id: String(id),
	title: `Commit ${String(id)}`,
	date: new Date(Date.UTC(2026, 0, id)).toISOString(),
});

describe("Hugging Face", () => {
	/** The file was added in 2, and changed in 12 and 15. The dataset has 20 commits. */
	const changes = [15, 12, 2];

	beforeEach(() => {
		answer = ({ pathname }, form) => {
			const rev = pathname.split("/").at(-1);
			const from = rev === "main" ? 20 : Number(rev);
			if (pathname.includes("/commits/")) {
				const commits = Array.from({ length: from }, (_, index) => toCommit(from - index));
				return Response.json(commits, { headers: { "x-total-count": String(from) } });
			}
			if (pathname.includes("/paths-info/")) {
				expect(form?.get("paths")).toBe("x.csv");
				const last = changes.find((id) => id <= from);
				return Response.json(last === undefined ? [] : [{ lastCommit: toCommit(last) }]);
			}
			return undefined;
		};
	});

	it("finds the commits that changed a file", async () => {
		const { listVersions, findVersion, findVersionAt } = place(
			"/huggingface.co/datasets/a/b/x.csv",
		);
		const page = await listVersions?.(1);
		expect(page?.versions.map(({ id }) => id)).toEqual(["15", "12", "2"]);
		expect(page?.hasMore).toBe(false);
		expect(await findVersion?.("12")).toMatchObject({
			current: { id: "12" },
			previous: { id: "2" },
		});
		expect(await findVersionAt?.("2026-01-13T00:00:00Z")).toMatchObject({ id: "12" });
	});

	it("lists Parquet files", async () => {
		answer = () =>
			Response.json([
				{ type: "file", path: "x.parquet", size: 9 },
				{ type: "directory", path: "y.csv" },
			]);
		const list = await place("/huggingface.co/datasets/a/b").listFiles?.();
		expect(list?.files).toEqual([
			{ path: "x.parquet", size: 9, address: "/huggingface.co/datasets/a/b/x.parquet" },
		]);
	});

	it("says a dataset isn't there when it is asked to sign in", async () => {
		answer = () => new Response("", { status: 401 });
		await expect(place("/huggingface.co/datasets/a/b").listFiles?.()).rejects.toMatchObject({
			code: "not_found",
			thing: "Dataset",
			isPublicOnly: true,
		});
	});
});

describe("Google Sheets", () => {
	it("reads the names of the sheet and its tabs", async () => {
		answer = () =>
			new Response(
				String.raw`<html><title>Class &amp; Data - Google Drive</title><script>items.push({name: "Class \x27A\x27", pageUrl: "https:\/\/x?gid=0", gid: "0",initialSheet: true});items.push({name: "B\/C", pageUrl: "y", gid: "12"});</script>`,
			);
		const sheet = `/docs.google.com/spreadsheets/d/${SHEET}/edit`;
		const list = await place(sheet).listFiles?.();
		expect(list?.files).toEqual([
			{ path: "Class 'A'", address: sheet },
			{ path: "B/C", address: `${sheet}%3Fgid%3D12` },
		]);
		expect(await place(`${sheet}?gid=12`).readNames?.()).toEqual({
			title: "Class & Data",
			path: "B/C",
		});
	});
});
