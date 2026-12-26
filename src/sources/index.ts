/** Works out which source an address belongs to. */
import { isPageSearch, VIEW_PARAMS } from "../view.ts";
import { bitbucket } from "./bitbucket.ts";
import { forgejo } from "./forgejo.ts";
import { gist } from "./gist.ts";
import { github } from "./github.ts";
import { gitlab } from "./gitlab.ts";
import { huggingface } from "./huggingface.ts";
import { moveTab, sheets } from "./sheets.ts";
import type { Owner, Place, Source, Target } from "./source.ts";
import { decodeSegment } from "./source.ts";
import { web } from "./web.ts";

/** Tried in order. The last one accepts anything. */
const SOURCES: Array<Source> = [github, gist, gitlab, forgejo, bitbucket, huggingface, sheets, web];

const HOST = /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d](?::\d{1,5})?$/iu;

export type Found = Place | Owner | "home" | "incomplete" | "invalid";

function find(path: string, query: string): Found {
	const segments = path
		.replace(/^\/+/u, "")
		.replace(/^https?(?::|%3a)\/*/iu, "")
		.split("/");
	// Folder addresses can end in a slash, and pasted ones can double them.
	const [start, ...rest] = segments.filter((segment) => segment !== "");
	if (start === undefined) {
		return "home";
	}
	const first = decodeSegment(start);
	const shared = { endsInSlash: path.endsWith("/"), query };
	// flatgithub.com addresses had no site name, only an owner and a repository.
	const target: Target = first.includes(".")
		? { host: first.toLowerCase(), segments: rest, ...shared }
		: { host: "github.com", segments: [first, ...rest], ...shared };
	if (!HOST.test(target.host)) {
		return "invalid";
	}
	for (const source of SOURCES) {
		const place = source(target);
		if (place) {
			return place;
		}
	}
	return "invalid";
}

/** Reads an address on this site. */
export function findPlace(pathname: string, search: string): Found {
	const split = pathname.search(/%3f/iu);
	const path = split === -1 ? pathname : pathname.slice(0, split);
	const queries = split === -1 ? [] : [decodeSegment(pathname.slice(split + 3))];
	// Someone who types flatdata.app/ in front of an address leaves its own query where it was.
	const names: ReadonlyArray<string> = VIEW_PARAMS;
	const others = search
		.replace(/^\?/u, "")
		.split("&")
		.filter((pair) => {
			const name = pair.split("=", 1)[0] ?? "";
			const isOwn = name === "filename" || (name === "q" && !isPageSearch(pathname));
			return pair !== "" && (isOwn || !names.includes(name));
		});
	return find(path.replaceAll(/%25(?=2f|3f)/giu, "%"), [...queries, ...others].join("&"));
}

/** Reads whatever someone pasted into the box on the home page. */
export function findInput(text: string): Found {
	const address = text.trim().replace(/^(?:https?:\/\/)?(?:www\.)?flatdata\.app(?:\/|$)/iu, "/");
	const [whole = ""] = moveTab(address).split("#", 1);
	const at = whole.indexOf("?");
	const path = at === -1 ? whole : whole.slice(0, at);
	if (address.startsWith("/")) {
		return findPlace(path, at === -1 ? "" : whole.slice(at));
	}
	return find(path.replaceAll(" ", "%20"), at === -1 ? "" : whole.slice(at + 1));
}
