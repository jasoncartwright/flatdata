/** What each platform is asked for, and what is made of its answers. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MemoryStorage } from "./memory-storage.ts";
import { owner, place } from "./helpers.ts";

const asked: Array<URL> = [];
let answer: (url: URL) => Response | undefined = () => undefined;

beforeEach(() => {
	asked.length = 0;
	answer = () => undefined;
	vi.stubGlobal("sessionStorage", new MemoryStorage());
	vi.stubGlobal("localStorage", new MemoryStorage());
	vi.stubGlobal("fetch", async (address: string) => {
		const url = new URL(address);
		asked.push(url);
		return await Promise.resolve(answer(url) ?? new Response("", { status: 404 }));
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

const COMMIT = "a".repeat(40);
const GIST = "0123456789abcdef0123";

describe("the page to visit on a file's own site", () => {
	it.each([
		["/github.com/a/b", undefined, "https://github.com/a/b"],
		["/github.com/a/b/tree/dev/data", undefined, "https://github.com/a/b/tree/dev/data"],
		["/github.com/a/b/x%20y.csv", undefined, "https://github.com/a/b/blob/HEAD/x%20y.csv"],
		["/github.com/a/b/x.csv", COMMIT, `https://github.com/a/b/blob/${COMMIT}/x.csv`],
		["/gitlab.com/a/b", undefined, "https://gitlab.com/a/b/-/tree/HEAD"],
		["/gitlab.com/a/b/-/blob/dev/x.csv", undefined, "https://gitlab.com/a/b/-/blob/dev/x.csv"],
		["/codeberg.org/a/b/x.csv", undefined, "https://codeberg.org/a/b/src/HEAD/x.csv"],
		["/codeberg.org/a/b/src/tag/v1/x.csv", undefined, "https://codeberg.org/a/b/src/tag/v1/x.csv"],
		["/codeberg.org/a/b/x.csv", COMMIT, `https://codeberg.org/a/b/src/commit/${COMMIT}/x.csv`],
		["/bitbucket.org/a/b/x.csv", undefined, "https://bitbucket.org/a/b/src/HEAD/x.csv"],
		["/huggingface.co/datasets/a/b", undefined, "https://huggingface.co/datasets/a/b"],
		[
			"/huggingface.co/datasets/a/b/x.csv",
			undefined,
			"https://huggingface.co/datasets/a/b/blob/main/x.csv",
		],
		[
			`/gist.github.com/a/${GIST}/My Data.csv`,
			COMMIT,
			`https://gist.github.com/a/${GIST}/${COMMIT}#file-my-data-csv`,
		],
		["/example.com/x.csv", undefined, "https://example.com/x.csv"],
	])("for %s (%s) is %s", (address, version, url) => {
		expect(place(address).webUrl?.(version)).toBe(url);
	});
});

/** A commit, as GitHub lists it. */
function commit(sha: string, date: string): object {
	return { sha, commit: { message: "One\n\nTwo", committer: { date } } };
}

describe("GitHub", () => {
	it("lists data files, on the branch in the address", async () => {
		answer = () =>
			Response.json({
				tree: [
					{ path: "x.csv", type: "blob", size: 5 },
					{ path: "x.csv", type: "tree" },
					{ path: "package.json", type: "blob" },
				],
				truncated: true,
			});
		expect(await place("/github.com/a/b/tree/new%252Flook").listFiles?.()).toEqual({
			files: [{ path: "x.csv", size: 5, address: "/github.com/a/b/blob/new%252Flook/x.csv" }],
			isPartial: true,
		});
		expect(asked[0]?.pathname).toBe("/repos/a/b/git/trees/new%2Flook");
	});

	it("reads a page of versions, and how many pages there are", async () => {
		const link =
			'<https://api.github.com/x?page=3>; rel="next", <https://api.github.com/x?page=9>; rel="last"';
		answer = () => Response.json([commit("abc", "2026-01-02")], { headers: { link } });
		const { listVersions } = place("/github.com/a/b/x.csv");
		expect(await listVersions?.(2, COMMIT)).toEqual({
			versions: [{ id: "abc", date: "2026-01-02", message: "One" }],
			hasMore: true,
			lastPage: 9,
		});
		expect(Object.fromEntries(asked[0]?.searchParams ?? [])).toEqual({
			path: "x.csv",
			per_page: "100",
			page: "2",
			sha: COMMIT,
		});
	});

	it("finds a version by date", async () => {
		answer = () => Response.json([commit("abc", "2026-01-02")]);
		const { findVersionAt } = place("/github.com/a/b/blob/dev/x.csv");
		expect(await findVersionAt?.("2026-01-03T00:00:00Z")).toMatchObject({ id: "abc" });
		expect(asked[0]?.searchParams.get("until")).toBe("2026-01-03T00:00:00Z");
		expect(asked[0]?.searchParams.get("sha")).toBe("dev");
	});

	it("lists what an owner has, with those tagged flat-data picked out", async () => {
		answer = () =>
			Response.json([
				{ name: "b", description: null, topics: ["flat-data"] },
				{ name: "c", description: "Things" },
			]);
		expect(await owner("/github.com/a").listRepositories(1)).toEqual({
			repositories: [
				{ name: "b", about: "", address: "/github.com/a/b", isTagged: true },
				{ name: "c", about: "Things", address: "/github.com/a/c", isTagged: false },
			],
			hasMore: false,
		});
	});
});

describe("GitLab", () => {
	it("lists files a page at a time, until there are no more", async () => {
		answer = ({ searchParams }) => {
			const page = Number(searchParams.get("page"));
			return Response.json([{ path: `${String(page)}.csv`, type: "blob" }], {
				headers: { "x-next-page": page === 3 ? "" : String(page + 1) },
			});
		};
		const list = await place("/gitlab.com/a/b").listFiles?.();
		expect(list?.files.map(({ path }) => path)).toEqual(["1.csv", "2.csv", "3.csv"]);
		expect(list?.isPartial).toBe(false);
	});

	it("gives up on a very large project, and says so", async () => {
		answer = () =>
			Response.json([{ path: "x.csv", type: "blob" }], { headers: { "x-next-page": "2" } });
		expect((await place("/gitlab.com/a/b").listFiles?.())?.isPartial).toBe(true);
		expect(asked).toHaveLength(20);
	});

	it("reads versions, and finds one by date", async () => {
		answer = () =>
			Response.json([
				{ id: "new", title: "One", created_at: "2026-01-03", committed_date: "2026-01-02" },
				{ id: "old", title: "Two", created_at: "2026-01-01" },
			]);
		const { findVersion, findVersionAt } = place("/gitlab.com/a/b/-/blob/dev/x.csv");
		expect(await findVersion?.()).toEqual({
			current: { id: "new", date: "2026-01-02", message: "One" },
			previous: { id: "old", date: "2026-01-01", message: "Two" },
		});
		expect(asked[0]?.pathname).toBe("/api/v4/projects/a%2Fb/repository/commits");
		expect(asked[0]?.searchParams.get("ref_name")).toBe("dev");
		await findVersionAt?.("2026-01-03T00:00:00Z");
		expect(asked[1]?.searchParams.get("until")).toBe("2026-01-03T00:00:00Z");
	});

	it("lists branches and tags, with more while either has", async () => {
		answer = ({ pathname }) =>
			pathname.endsWith("/tags")
				? Response.json([{ name: "v1" }], { headers: { "x-next-page": "2" } })
				: Response.json([{ name: "main" }]);
		expect(await place("/gitlab.com/a/b/-/blob/dev/x.csv").listRefs?.(1)).toEqual({
			refs: [
				{ name: "main", kind: "Branch", address: "/gitlab.com/a/b/-/blob/main/x.csv" },
				{ name: "v1", kind: "Tag", address: "/gitlab.com/a/b/-/blob/v1/x.csv" },
			],
			hasMore: true,
		});
	});

	it("doesn't look for a person when it is only busy", async () => {
		answer = () => new Response("", { status: 429 });
		await expect(owner("/gitlab.com/a").listRepositories(1)).rejects.toMatchObject({
			code: "rate_limited",
		});
		expect(asked).toHaveLength(1);
	});
});

describe("Forgejo", () => {
	it("lists branches and tags, which name what they are", async () => {
		answer = ({ pathname }) =>
			Response.json(pathname.endsWith("/tags") ? null : [{ name: "new/look" }]);
		expect(await place("/codeberg.org/a/b/x.csv").listRefs?.(1)).toEqual({
			refs: [
				{
					name: "new/look",
					kind: "Branch",
					address: "/codeberg.org/a/b/src/branch/new%252Flook/x.csv",
				},
			],
			hasMore: false,
		});
	});

	it("lists what an owner has, and copes with an empty repository", async () => {
		answer = ({ pathname }) =>
			pathname.endsWith("/repos")
				? Response.json([{ name: "b", topics: null }], { headers: { "x-total-count": "51" } })
				: Response.json({ tree: null });
		const page = await owner("/codeberg.org/a").listRepositories(1);
		expect(page).toEqual({
			repositories: [{ name: "b", about: "", address: "/codeberg.org/a/b", isTagged: false }],
			hasMore: true,
		});
		expect(await place("/codeberg.org/a/b").listFiles?.()).toEqual({ files: [], isPartial: false });
	});
});

describe("Bitbucket", () => {
	it("reads versions, and lists what an owner has", async () => {
		answer = ({ pathname }) =>
			pathname.includes("/commits/")
				? Response.json({
						values: [
							{ hash: "new", date: "2026-01-02", message: "One\n\nTwo" },
							{ hash: "old", date: "2026-01-01", message: "" },
						],
						next: "https://api.bitbucket.org/more",
					})
				: Response.json({ values: [{ full_name: "a/b", name: "B" }] });
		const { listVersions, findVersion } = place("/bitbucket.org/a/b/x.csv");
		expect((await listVersions?.(1))?.hasMore).toBe(true);
		expect(await findVersion?.("new")).toEqual({
			current: { id: "new", date: "2026-01-02", message: "One" },
			previous: { id: "old", date: "2026-01-01", message: "" },
		});
		expect(asked[1]?.pathname).toMatch(/\/commits\/new$/u);
		expect(await owner("/bitbucket.org/a").listRepositories(1)).toEqual({
			repositories: [{ name: "B", about: "", address: "/bitbucket.org/a/b", isTagged: false }],
			hasMore: false,
		});
	});
});

/** A gist's files, as GitHub lists them. */
function files(...names: Array<string>): object {
	return Object.fromEntries(names.map((filename) => [filename, { filename }]));
}

describe("Gists", () => {
	it("lists only the owner's gists that hold data", async () => {
		answer = () =>
			Response.json([
				{ id: GIST, description: "Things", files: files("a.csv", "b.md", "c.json") },
				{ id: "1", description: null, files: files("b.md") },
			]);
		expect((await owner("/gist.github.com/a").listRepositories(1)).repositories).toEqual([
			{
				name: "a.csv, c.json",
				about: "Things",
				address: `/gist.github.com/a/${GIST}`,
				isTagged: false,
			},
		]);
	});

	it("finds a version by date", async () => {
		answer = () =>
			Response.json([
				{ version: "new", committed_at: "2026-01-09T00:00:00Z" },
				{ version: "old", committed_at: "2026-01-01T00:00:00Z" },
			]);
		const { findVersionAt } = place(`/gist.github.com/a/${GIST}/x.csv`);
		expect(await findVersionAt?.("2026-01-05T00:00:00Z")).toMatchObject({ id: "old" });
		expect(await findVersionAt?.("2025-01-05T00:00:00Z")).toBeUndefined();
	});
});

describe("Hugging Face", () => {
	it("lists branches and tags, and what an owner has", async () => {
		answer = ({ pathname }) =>
			pathname.endsWith("/refs")
				? Response.json({ branches: [{ name: "main" }], tags: [{ name: "v1" }] })
				: Response.json([{ id: "a/b", description: "\n\t Some   data " }]);
		const refs = await place("/huggingface.co/datasets/a/b/x.csv").listRefs?.(1);
		expect(refs?.refs.map(({ kind, address }) => [kind, address])).toEqual([
			["Branch", "/huggingface.co/datasets/a/b/blob/main/x.csv"],
			["Tag", "/huggingface.co/datasets/a/b/blob/v1/x.csv"],
		]);
		expect((await owner("/huggingface.co/a").listRepositories(1)).repositories).toEqual([
			{ name: "b", about: "Some data", address: "/huggingface.co/datasets/a/b", isTagged: false },
		]);
	});
});

describe("version messages", () => {
	it("hold what Flat's Action wrote only on the file it was about", async () => {
		const message = `Flat: latest data\n${JSON.stringify({ files: [{ name: "x.csv", deltaBytes: 9 }] })}`;
		answer = () =>
			Response.json([{ id: "new", title: "Flat: latest data", message, created_at: "2026-01-02" }]);
		const about = await place("/gitlab.com/a/b/x.csv").findVersion?.();
		expect(about?.current?.sizeChange).toBe(9);
		const other = await place("/gitlab.com/a/b/y.csv").findVersion?.();
		expect(other?.current?.sizeChange).toBeUndefined();
	});
});
