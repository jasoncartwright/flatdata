/**
 * Requests to a platform's public API, from the visitor's own browser. Platforms limit how many
 * they answer (GitHub allows 60 an hour), so lists are only fetched when someone opens them, and
 * are kept for a while.
 */
import { parseJson } from "../json.ts";
import { authorise, LIST_PREFIX } from "./tokens.ts";

export type ListErrorCode = "not_found" | "bad_token" | "rate_limited" | "unavailable";

export class ListError extends Error {
	readonly code: ListErrorCode;
	/** When the site will answer again, if it said. */
	readonly retryAt: Date | undefined;

	constructor(code: ListErrorCode, retryAt?: Date) {
		super(code);
		this.name = "ListError";
		this.code = code;
		this.retryAt = retryAt;
	}
}

const KEEP_FOR_MS = 10 * 60 * 1000;

function toError({ status, headers }: Response): ListError {
	if (status === 401) {
		return new ListError("bad_token");
	}
	const isLimited =
		status === 429 || (status === 403 && headers.get("x-ratelimit-remaining") === "0");
	if (isLimited) {
		const reset = Number(headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset"));
		return new ListError("rate_limited", reset > 0 ? new Date(reset * 1000) : undefined);
	}
	return new ListError(status === 404 || status === 422 ? "not_found" : "unavailable");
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

export async function readList<Body, T>(
	url: string,
	convert: (body: Body, response: Response) => T,
): Promise<T> {
	const saved = recall<T>(url);
	if (saved !== undefined) {
		return saved;
	}
	let response: Response;
	try {
		response = await fetch(url, {
			headers: authorise(url),
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
	} catch {
		throw new ListError("unavailable");
	}
	if (!response.ok) {
		throw toError(response);
	}
	const value = convert(parseJson<Body>(await response.text()), response);
	remember(url, value);
	return value;
}
