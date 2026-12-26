/**
 * A source knows how to read data from one kind of site. Any site can hand over a file. Some can
 * also list their data files or a file's earlier versions, and the page offers whatever is there.
 *
 * To support another platform, write a function that returns a Place and add it to index.ts.
 */

import type { DataFormat } from "../data/format.ts";
import type { FileRequest } from "../data/protocol.ts";
import type { FlatDetails } from "./flat.ts";

export interface DataFile {
	path: string;
	/** In bytes, when the site says. */
	size?: number;
	/** The file's address on this site. */
	address: string;
}

export interface FileList {
	files: Array<DataFile>;
	/** True when the site holds more files than it would list. */
	isPartial: boolean;
	/** True when the order means something, as it does for the tabs of a sheet. */
	isOrdered?: boolean;
	/** How many files hold data that can't be opened yet, when the source counts them. */
	parquetCount?: number;
}

export interface Version extends FlatDetails {
	id: string;
	date: string;
	message: string;
}

export interface VersionPage {
	versions: Array<Version>;
	hasMore: boolean;
	/** The number of the last page, when the site says. */
	lastPage?: number;
}

export interface Neighbours {
	/** The version being shown. */
	current?: Version;
	/** The one before it. Absent for a file's first version. */
	previous?: Version;
}

export interface Ref {
	name: string;
	kind: "Branch" | "Tag";
	/** The same file or folder on this branch or tag, as an address on this site. */
	address: string;
}

export interface RefPage {
	refs: Array<Ref>;
	hasMore: boolean;
}

/** How to get a token that opens private repositories. */
export interface Access {
	host: string;
	/** The page on the site that makes one. */
	createUrl: string;
	/** What to choose on that page. */
	advice: string;
}

export interface Place {
	/** The site's name, such as GitHub or example.com. */
	site: string;
	/** What the file belongs to, in lower case. Absent means a repository. */
	thing?: string;
	/** The repository, project or site the file belongs to. */
	title: string;
	/** Address on this site of the whole repository, or of this file where there isn't one. */
	homeAddress: string;
	/** Address on this site of exactly this place. */
	address: string;
	/** The data file. Absent when the address names a whole repository or a folder. */
	path?: string;
	folder?: string;
	/** What the file holds, for sites whose addresses don't end in a file name. */
	format?: DataFormat;
	/** Branch or tag named in the address. Absent means the default branch. */
	ref?: string;
	access?: Access;
	/** What to do when the site won't let the file be read, if there is something. */
	blockedHelp?: string;
	/** True when each file opened counts towards the site's hourly limit, as lists do. */
	limitsFiles?: boolean;
	/** Where the file's contents can be downloaded from, in the order to try them. */
	fileRequests: (version?: string) => Array<FileRequest>;
	/** The page to visit for this place on its own site. */
	webUrl: (version?: string) => string;
	listFiles?: () => Promise<FileList>;
	/** Finds better names than the address gives. */
	readNames?: () => Promise<{ title: string; path?: string }>;
	/** Newest first, starting from the given version, or from the latest. */
	listVersions?: (page: number, from?: string) => Promise<VersionPage>;
	/** Finds one version of the file and the one before it. */
	findVersion?: (version?: string) => Promise<Neighbours>;
	/** Finds what the latest version was at a time in the past. */
	findVersionAt?: (date: string) => Promise<Version | undefined>;
	listRefs?: (page: number) => Promise<RefPage>;
}

export interface Repository {
	name: string;
	about: string;
	address: string;
	/** Whether it is tagged flat-data, which is how flatgithub.com found repositories. */
	isTagged: boolean;
}

export interface RepositoryPage {
	repositories: Array<Repository>;
	hasMore: boolean;
}

/** A person, organisation or group, which holds repositories rather than files. */
export interface Owner {
	site: string;
	title: string;
	/** Address on this site. */
	address: string;
	webUrl: string;
	access?: Access;
	/** What it holds, as a plural. Absent means repositories. */
	things?: string;
	listRepositories: (page: number) => Promise<RepositoryPage>;
}

/** An address someone asked for, after the flatdata.app/ part. */
export interface Target {
	/** Lower case, with any port. */
	host: string;
	/** The parts of the path, still percent-encoded. */
	segments: Array<string>;
	/** Whether the path ends in a slash. Some sites need it. */
	endsInSlash: boolean;
	/** The target's own query string, without the question mark. */
	query: string;
}

/** Returns nothing when the address isn't for this source. */
export type Source = (target: Target) => Place | Owner | "incomplete" | "invalid" | undefined;

export const FLAT_TOPIC = "flat-data";

export function decodeSegment(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

const HARMLESS = /%(?:2B|2C|3A|3D|40|24|26|3B)/gu;

/** Leaves characters that are fine in a path as they are, so addresses stay readable. */
export function encodeSegment(segment: string): string {
	return encodeURIComponent(segment).replaceAll(HARMLESS, decodeURIComponent);
}

export function encodePath(path: string): string {
	return path.split("/").map(encodeSegment).join("/");
}

/**
 * Cloudflare tidies addresses before serving a page: each part of the path is decoded once and
 * encoded again, and doubled slashes are merged. These two are written so that they survive it.
 */
export function protectPath(path: string): string {
	return path.replaceAll(/%(?=2f|3f)/giu, "%25");
}

export function protectQuery(query: string): string {
	return encodeURIComponent(query.replaceAll("//", "%2F%2F")).replaceAll("%2F", "/");
}

/** Repository addresses name a file or a folder in the same way, so go by the last part. */
export function splitTarget(segments: Array<string>): { path?: string; folder?: string } {
	if (segments.length === 0) {
		return {};
	}
	const target = segments.join("/");
	return segments.at(-1)?.includes(".") ? { path: target } : { folder: target };
}
