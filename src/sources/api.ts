/**
 * Requests to a platform's public API, from the visitor's own browser. Platforms limit how many
 * they answer (GitHub allows 60 an hour), so lists are only fetched when someone opens them, and
 * are kept for a while.
 */
import { parseJson } from "../json.ts";
import { authorise, LIST_PREFIX } from "./tokens.ts";

export type ListErrorCode = "not_found" | "bad_token" | "rate_limited" | "unavailable";

export interface ReadOptions {
	/** What is being looked for, to name it when it isn't there. */
	thing?: string;
	isPublicOnly?: boolean;
	/** Sent as the body, for lists that are asked for that way. */
	form?: URLSearchParams;
}

export class ListError extends Error {
	readonly code: ListErrorCode;
	/** When the site will answer again, if it said. */
	readonly retryAt: Date | undefined;
	/** What was being looked for. */
	readonly thing: string;
	/** True for sites whose private files can't be opened here. */
	readonly isPublicOnly: boolean;

	constructor(
		code: ListErrorCode,
		{ thing = "Repository", isPublicOnly = false }: ReadOptions = {},
		retryAt?: Date,
	) {
		super(code);
		this.name = "ListError";
		this.code = code;
		this.retryAt = retryAt;
		this.thing = thing;
		this.isPublicOnly = isPublicOnly;
	}
}

const KEEP_FOR_MS = 10 * 60 * 1000;

/** When a limit ends. Hugging Face says how many seconds are left, and others give the time. */
function limitEnd(headers: Headers): Date | undefined {
	const left = /;t=(?<seconds>\d+)/u.exec(headers.get("ratelimit") ?? "")?.groups?.seconds;
	if (left !== undefined) {
		return new Date(Date.now() + Number(left) * 1000);
	}
	const reset = Number(headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset"));
	return reset > 0 ? new Date(reset * 1000) : undefined;
}

function toError(
	{ status, headers }: Response,
	hasToken: boolean,
	options?: ReadOptions,
): ListError {
	if (status === 401) {
		// Some sites answer this for anything that doesn't exist, rather than say so.
		return new ListError(hasToken ? "bad_token" : "not_found", options);
	}
	const isLimited =
		status === 429 || (status === 403 && headers.get("x-ratelimit-remaining") === "0");
	if (isLimited) {
		return new ListError("rate_limited", options, limitEnd(headers));
	}
	return new ListError(status === 404 || status === 422 ? "not_found" : "unavailable", options);
}

/** Session storage can be full or switched off. Neither should stop the page working. */
function recall<T>(url: string): T | undefined {
	try {
		const saved = sessionStorage.getItem(LIST_PREFIX + url);
		if (saved !== null) {
			const { at, value } = parseJson<{ at: number; value: T }>(saved);
			return Date.now() - at < KEEP_FOR_MS ? value : undefined;
		}
	} catch {
		// Fall through to a fresh request.
	}
	return undefined;
}

function remember(url: string, value: unknown): void {
	try {
		sessionStorage.setItem(LIST_PREFIX + url, JSON.stringify({ at: Date.now(), value }));
	} catch {
		// The list is still shown, just not kept.
	}
}

/** The address of the next page, for sites that give it in a header. */
export function nextLink(response: Response): string | undefined {
	const link = /<(?<url>[^>]+)>;\s*rel="next"/u.exec(response.headers.get("link") ?? "");
	return link?.groups?.url;
}

export function hasNextLink(response: Response): boolean {
	return nextLink(response) !== undefined;
}

export async function readText<T>(
	url: string,
	convert: (text: string, response: Response) => T,
	options: ReadOptions = {},
): Promise<T> {
	const { form } = options;
	const key = form ? `${url} ${form.toString()}` : url;
	const saved = recall<T>(key);
	if (saved !== undefined) {
		return saved;
	}
	const headers = authorise(url);
	let response: Response;
	try {
		response = await fetch(url, {
			...(form && { method: "POST", body: form }),
			headers,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
	} catch {
		throw new ListError("unavailable", options);
	}
	if (!response.ok) {
		throw toError(response, headers !== undefined, options);
	}
	const value = convert(await response.text(), response);
	remember(key, value);
	return value;
}

export async function readList<Body, T>(
	url: string,
	convert: (body: Body, response: Response) => T,
	options?: ReadOptions,
): Promise<T> {
	return await readText(url, (text, response) => convert(parseJson<Body>(text), response), options);
}
