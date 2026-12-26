import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFlatCommit } from "../src/sources/flat.ts";
import { findPlace } from "../src/sources/index.ts";
import type { Place } from "../src/sources/source.ts";
import { forgetToken, getToken, hasTokens, saveToken } from "../src/sources/tokens.ts";

class MemoryStorage implements Storage {
	private readonly items = new Map<string, string>();

	get length(): number {
		return this.items.size;
	}

	clear(): void {
		this.items.clear();
	}

	getItem(key: string): string | null {
		return this.items.get(key) ?? null;
	}

	key(index: number): string | null {
		return [...this.items.keys()][index] ?? null;
	}

	removeItem(key: string): void {
		this.items.delete(key);
	}

	setItem(key: string, value: string): void {
		this.items.set(key, value);
	}
}

const TOKEN = "not-a-real-token";
/** Cut-down versions of what the platforms send. */
type Answer = Array<
	| { name: string; path_with_namespace?: string; description?: null }
	| { sha: string; commit: { message: string; committer: { date: string } } }
>;

const asked: Array<{ url: string; headers: Headers }> = [];
let answers: Record<string, Answer> = {};

function place(address: string): Place {
	const found = findPlace(address, "");
	if (typeof found === "string" || !("fileRequests" in found)) {
		throw new TypeError(`${address} isn't a file or repository`);
	}
	return found;
}

beforeEach(() => {
	asked.length = 0;
	answers = {};
	vi.stubGlobal("sessionStorage", new MemoryStorage());
	vi.stubGlobal("localStorage", new MemoryStorage());
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		asked.push({ url, headers: new Headers(init.headers) });
		const key = Object.keys(answers).find((part) => url.includes(part));
		return await Promise.resolve(
			key === undefined ? new Response("{}", { status: 404 }) : Response.json(answers[key]),
		);
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("tokens", () => {
	it("keeps them for the tab, or for longer when asked", () => {
		saveToken("github.com", TOKEN, false);
		expect(sessionStorage.length).toBe(1);
		expect(localStorage.length).toBe(0);
		saveToken("github.com", TOKEN, true);
		expect(sessionStorage.length).toBe(0);
		expect(getToken("github.com")).toBe(TOKEN);
		forgetToken("github.com");
		expect(hasTokens()).toBe(false);
	});

	it("only sends one to the site it is for", async () => {
		saveToken("github.com", TOKEN, false);
		const [raw, api] = place("/github.com/a/b/x.csv").fileRequests();
		expect(raw?.headers).toBeUndefined();
		expect(api).toEqual({
			url: "https://api.github.com/repos/a/b/contents/x.csv",
			headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/vnd.github.raw+json" },
		});
		expect(place("/gitlab.com/a/b/x.csv").fileRequests()[0]?.headers).toBeUndefined();
		expect(place("/github.com.example.org/a/x.csv").fileRequests()[0]?.headers).toBeUndefined();

		answers = { "api.github.com": [], "gitlab.com": [] };
		await place("/github.com/a/b/x.csv").listVersions?.(1);
		await place("/gitlab.com/a/b/x.csv").listVersions?.(1);
		expect(asked.map(({ headers }) => headers.get("authorization"))).toEqual([
			`Bearer ${TOKEN}`,
			null,
		]);
	});

	it("forgets lists when the token changes", async () => {
		answers = { "api.github.com": [] };
		const { listVersions } = place("/github.com/a/b/x.csv");
		await listVersions?.(1);
		await listVersions?.(1);
		expect(asked).toHaveLength(1);
		saveToken("github.com", TOKEN, false);
		await listVersions?.(1);
		expect(asked).toHaveLength(2);
	});
});

describe("versions", () => {
	it("finds the one before, with what Flat's Action wrote", async () => {
		const message = `Flat: latest data (2021-05-01)\n${JSON.stringify({
			files: [{ name: "x.csv", deltaBytes: -12, source: "https://example.com/x" }],
		})}`;
		const commit = (sha: string): Answer[number] => ({
			sha,
			commit: { message, committer: { date: "2021-05-01" } },
		});
		answers = { "/commits": [commit("aaaaaaa"), commit("bbbbbbb")] };
		const found = await place("/github.com/a/b/x.csv").findVersion?.("aaaaaaa");
		expect(asked[0]?.url).toContain("path=x.csv&per_page=2&sha=aaaaaaa");
		expect(found?.previous?.id).toBe("bbbbbbb");
		expect(found?.current).toMatchObject({
			message: "Flat: latest data (2021-05-01)",
			sizeChange: -12,
			source: "https://example.com/x",
		});
	});

	it("ignores commits that only look like Flat's", () => {
		expect(readFlatCommit('Fix "deltaBytes" { oops', "x.csv")).toEqual({});
		const files = [{ name: "x.csv", deltaBytes: 1, source: "javascript:alert(1)" }];
		expect(readFlatCommit(JSON.stringify({ files }), "x.csv").source).toBeUndefined();
	});
});

describe("branches and owners", () => {
	it("opens the same file on another branch", async () => {
		answers = { "/branches": [{ name: "main" }, { name: "new/look" }], "/tags": [{ name: "v1" }] };
		const list = await place("/github.com/a/b/data/x.csv").listRefs?.(1);
		expect(list?.refs.map(({ address }) => address)).toEqual([
			"/github.com/a/b/blob/main/data/x.csv",
			"/github.com/a/b/blob/new%2Flook/data/x.csv",
			"/github.com/a/b/blob/v1/data/x.csv",
		]);
	});

	it("looks for a GitLab person when there is no such group", async () => {
		answers = { "/users/": [{ name: "X", path_with_namespace: "me/x", description: null }] };
		const owner = findPlace("/gitlab.com/me", "");
		if (typeof owner === "string" || !("listRepositories" in owner)) {
			throw new TypeError("Not an owner");
		}
		const { repositories } = await owner.listRepositories(1);
		expect(repositories).toEqual([
			{ name: "X", about: "", address: "/gitlab.com/me/x", isTagged: false },
		]);
	});
});
