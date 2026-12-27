/**
 * Embeds: a table or map inside a page on another site. They have addresses of their own, starting
 * with /embed/, as those are the only pages that other sites may put in a frame.
 */
import { decodeSegment } from "./sources/source.ts";
import { splitNames, viewAddress } from "./view.ts";
import type { View } from "./view.ts";

const SITE = "https://flatdata.app";
const PREFIX = "/embed";
/**
 * These only mean something in an embed's address. Anywhere else they are left for the file's own
 * site, which may well use the same names.
 */
export const EMBED_PARAMS = ["columns", "show"] as const;

export interface EmbedChoice {
	/** The columns to show, by name. Absent means all of them. */
	columns?: Array<string>;
	/** Shows a map without its table. */
	isMapOnly: boolean;
}

export interface Embed extends EmbedChoice {
	/** The address of the same file on this site, outside an embed. */
	pathname: string;
	search: string;
}

/**
 * Reads an embed's address. However the first part is written, it counts as an embed if it could be
 * taken for one, so that the rest of the site is never shown in someone else's page.
 */
export function parseEmbed(pathname: string, search: string): Embed | undefined {
	const [, first = "", ...rest] = pathname.split("/");
	if (decodeSegment(first).toLowerCase() !== PREFIX.slice(1)) {
		return undefined;
	}
	const names: ReadonlyArray<string> = EMBED_PARAMS;
	const others = search
		.replace(/^\?/u, "")
		.split("&")
		.filter((pair) => pair !== "" && !names.includes(pair.split("=", 1)[0] ?? ""));
	const params = new URLSearchParams(search);
	const columns = splitNames(params.get("columns") ?? "");
	return {
		pathname: `/${rest.join("/")}`,
		search: others.length === 0 ? "" : `?${others.join("&")}`,
		columns: columns.length === 0 ? undefined : columns,
		isMapOnly: params.get("show") === "map",
	};
}

/** The address of an embed that shows a file as it is being looked at. */
export function embedAddress(address: string, view: View, choice: EmbedChoice): string {
	const { columns, isMapOnly } = choice;
	// Comparing needs lists of versions, which sites limit, so embeds leave it out.
	const base = viewAddress(address, {
		...view,
		// An embed has a shorter name for this.
		columns: undefined,
		map: isMapOnly && view.map === "" ? undefined : view.map,
		compare: undefined,
		matchBy: undefined,
		only: undefined,
	});
	const names = columns?.map((name) =>
		encodeURIComponent(name.replaceAll("%", "%25").replaceAll(",", "%2C")),
	);
	const extra = [
		...(names ? [`columns=${names.join(",")}`] : []),
		...(isMapOnly ? ["show=map"] : []),
	].join("&");
	const joined = extra === "" ? "" : `${base.includes("?") ? "&" : "?"}${extra}`;
	return PREFIX + base + joined;
}

function escapeAttribute(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/** The HTML for someone to paste into their own page. */
export function embedHtml(address: string, title: string, height: number): string {
	return `<iframe src="${escapeAttribute(SITE + address)}" title="${escapeAttribute(title)}" width="100%" height="${String(height)}" loading="lazy" style="border:0"></iframe>`;
}
