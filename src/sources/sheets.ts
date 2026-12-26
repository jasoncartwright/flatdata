/** Google Sheets that anyone with the link can see. Each tab opens as a file of its own. */
import type { ReadOptions } from "./api.ts";
import { readText } from "./api.ts";
import type { FileList, Place, Source } from "./source.ts";
import { decodeSegment, protectQuery } from "./source.ts";

const HOST = "docs.google.com";
const ROUTES = new Set(["", "edit", "view", "htmlview", "preview", "export", "pub", "pubhtml"]);
const ID = /^[\w-]{10,200}$/u;
const TAB_ID = /^\d+$/u;
const TAB = /items\.push\(\{\s*name:\s*"(?<name>(?:[^"\\]|\\.)*)".*?gid:\s*"(?<id>\d+)"/gsu;
const TITLE = /<title>(?<title>[^<]*)<\/title>/iu;
const OPTIONS: ReadOptions = { thing: "Sheet", isPublicOnly: true };
const HELP =
	"Flat Data can only open sheets that anyone can see. In Google Sheets, choose Share, then change General access to “Anyone with the link”, and try again.";

const ENTITIES = new Map([
	["&amp;", "&"],
	["&lt;", "<"],
	["&gt;", ">"],
	["&quot;", '"'],
	["&#39;", "'"],
]);

interface Location {
	id: string;
	/** Published to the web, which gives a sheet a second address of its own. */
	isPublished: boolean;
	/** The tab. Absent means the first one. */
	tab?: string;
}

interface Sheet {
	title: string;
	tabs: Array<{ id: string; name: string }>;
}

function addressOf({ id, isPublished, tab }: Location): string {
	const base = `/${HOST}/spreadsheets/d/${isPublished ? `e/${id}/pub` : `${id}/edit`}`;
	return tab === undefined ? base : `${base}%3F${protectQuery(`gid=${tab}`)}`;
}

/** Reads a string from a script, which can hold escapes that JSON doesn't have. */
function readString(text: string): string {
	const json = text
		.replaceAll(/\\x(?=[\da-f]{2})/giu, String.raw`\u00`)
		.replaceAll(String.raw`\'`, "'");
	try {
		return String(JSON.parse(`"${json}"`));
	} catch {
		return text;
	}
}

/** Google has no list of a sheet's tabs to ask for, but its plain web page names them. */
async function readSheet({ id }: Location): Promise<Sheet> {
	return await readText(
		`https://${HOST}/spreadsheets/d/${id}/htmlview`,
		(html) => ({
			title: (TITLE.exec(html)?.groups?.title ?? "")
				.replace(/ - Google (?:Drive|Sheets)$/u, "")
				.replaceAll(/&(?:amp|lt|gt|quot|#39);/gu, (entity) => ENTITIES.get(entity) ?? entity)
				.trim(),
			tabs: Array.from(html.matchAll(TAB), ({ groups }) => ({
				id: groups?.id ?? "",
				name: readString(groups?.name ?? ""),
			})),
		}),
		OPTIONS,
	);
}

async function listFiles(location: Location): Promise<FileList> {
	const { tabs } = await readSheet(location);
	return {
		files: tabs.map(({ id, name }, index) => ({
			path: name,
			// The first tab has the same address as the sheet, unless the address already names it.
			address: addressOf({
				...location,
				tab: index === 0 && location.tab === undefined ? undefined : id,
			}),
		})),
		isPartial: false,
		isOrdered: true,
	};
}

function toPlace(location: Location): Place {
	const { id, isPublished, tab } = location;
	const base = `https://${HOST}/spreadsheets/d`;
	const query = new URLSearchParams(tab === undefined ? {} : { gid: tab });
	if (isPublished) {
		query.set("output", "csv");
		if (tab !== undefined) {
			query.set("single", "true");
		}
	} else {
		query.set("format", "csv");
	}
	const hash = tab === undefined ? "" : `#gid=${tab}`;
	return {
		site: "Google Sheets",
		thing: "sheet",
		title: "Google Sheets",
		homeAddress: addressOf({ id, isPublished }),
		address: addressOf(location),
		path: "Sheet",
		format: "csv",
		blockedHelp: HELP,
		fileRequests: () => [
			{ url: `${base}/${isPublished ? `e/${id}/pub` : `${id}/export`}?${query.toString()}` },
		],
		webUrl: () => (isPublished ? `${base}/e/${id}/pubhtml${hash}` : `${base}/${id}/edit${hash}`),
		// A published sheet doesn't say what its tabs are.
		listFiles: isPublished ? undefined : async () => await listFiles(location),
		readNames: isPublished
			? undefined
			: async () => {
					const { title, tabs } = await readSheet(location);
					const shown = tab === undefined ? tabs[0] : tabs.find((item) => item.id === tab);
					return { title, path: shown?.name };
				},
	};
}

/**
 * Google puts the tab after the # of an address, which this site uses for rows. This moves it to
 * the query, where the source reads it.
 */
export function moveTab(address: string): string {
	const tab = /#(?:.*&)?gid=(?<tab>\d+)/u.exec(address)?.groups?.tab;
	if (tab === undefined || !address.toLowerCase().includes(`${HOST}/spreadsheets/`)) {
		return address;
	}
	const start = address.slice(0, address.indexOf("#"));
	return `${start}${start.includes("?") ? "&" : "?"}gid=${tab}`;
}

export const sheets: Source = ({ host, segments, query }) => {
	const parts = segments.map(decodeSegment);
	if (host !== HOST || parts.shift() !== "spreadsheets") {
		return undefined;
	}
	if (parts[0] === "u") {
		// Which of someone's Google accounts they were using.
		parts.splice(0, 2);
	}
	if (parts.shift() !== "d") {
		return undefined;
	}
	const isPublished = parts[0] === "e";
	const [id = "", route = ""] = isPublished ? parts.slice(1) : parts;
	if (!ID.test(id) || !ROUTES.has(route)) {
		return undefined;
	}
	const tab = new URLSearchParams(query).getAll("gid").at(-1);
	return toPlace({ id, isPublished, tab: tab && TAB_ID.test(tab) ? tab : undefined });
};
