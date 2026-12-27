/**
 * Files from the visitor's own computer. They are never sent anywhere, so nobody else can open their
 * addresses, and the page forgets them when it is reloaded.
 */
import type { Place } from "./source.ts";

/** GitHub names can't have an underscore, so this is never one of flatgithub.com's old addresses. */
export const LOCAL_PATH = "/your_file";

/** The files chosen since the page was loaded, by their addresses. */
const chosen = new Map<string, File>();

/** Returns the file's address on this site. It leaves out the name, as Cloudflare sees addresses. */
export function keepFile(file: File, address?: string): string {
	const kept = address ?? `${LOCAL_PATH}/${crypto.randomUUID().slice(0, 8)}`;
	chosen.set(kept, file);
	return kept;
}

export function isLocal(pathname: string): boolean {
	return pathname === LOCAL_PATH || pathname.startsWith(`${LOCAL_PATH}/`);
}

/** Returns "forgotten" for a file that was chosen before the page was reloaded. */
export function findLocal(pathname: string): Place | "forgotten" | undefined {
	if (!isLocal(pathname)) {
		return undefined;
	}
	const file = chosen.get(pathname);
	return file
		? {
				site: "your computer",
				title: "Your computer",
				homeAddress: pathname,
				address: pathname,
				path: file.name,
				file,
				fileRequests: () => [],
			}
		: "forgotten";
}

/**
 * Filters and searches can hold words from the file, and browsers send the query to Cloudflare. They
 * never send what is after the #, so a local file's query is kept there: /your_file/1#?sort=name,asc
 */
export function hideQuery(address: string): string {
	const [, path = "", rest = ""] = /^([^?#]*)(.*)$/su.exec(address) ?? [];
	return isLocal(path) && rest.startsWith("?") ? `${path}#${rest}` : address;
}

/** Undoes hideQuery. */
export function readAddress(href: string): URL {
	const url = new URL(href);
	return isLocal(url.pathname) && url.hash.startsWith("#?")
		? new URL(url.pathname + url.hash.slice(1), url.origin)
		: url;
}
