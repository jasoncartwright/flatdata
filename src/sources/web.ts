import type { Source } from "./source.ts";
import { decodeSegment, encodeSegment } from "./source.ts";

/**
 * Cloudflare tidies addresses before serving a page: each part of the path is decoded once and
 * encoded again, and doubled slashes are merged. These two are written so that they survive it.
 */
function protectPath(path: string): string {
	return path.replaceAll(/%(?=2f|3f)/giu, "%25");
}

function protectQuery(query: string): string {
	return encodeURIComponent(query.replaceAll("//", "%2F%2F")).replaceAll("%2F", "/");
}

/** Any file on any site that lets other sites read it. */
export const web: Source = ({ host, segments, endsInSlash, query }) => {
	const names = segments.map((segment) => encodeSegment(decodeSegment(segment)));
	const path = names.join("/") + (endsInSlash && names.length > 0 ? "/" : "");
	const url = `https://${host}/${path}${query === "" ? "" : `?${query}`}`;
	// The file's own query goes in the path here, so it can't be mistaken for sorting or filters.
	const address = `/${host}/${protectPath(path)}${query === "" ? "" : `%3F${protectQuery(query)}`}`;
	return {
		site: host,
		title: host,
		homeAddress: address,
		address,
		path: decodeSegment(segments.at(-1) ?? "") || host,
		fileRequests: () => [{ url }],
		webUrl: () => url,
	};
};
