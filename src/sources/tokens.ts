/**
 * Access tokens for opening private repositories. They stay in the visitor's browser and are only
 * ever sent to the site they are for.
 */

const PREFIX = "token:";
export const LIST_PREFIX = "list:";
const API_HOSTS = new Map([["api.github.com", "github.com"]]);
const TOKEN = /^[\w.-]{10,400}$/u;

let isIgnored = false;

/** For embeds, which other people's pages can hold. They only ever open public files. */
export function ignoreTokens(): void {
	isIgnored = true;
}

/** Storage can be switched off. The site still works then, only without tokens. */
function stores(): Array<Storage> {
	if (isIgnored) {
		return [];
	}
	try {
		return [sessionStorage, localStorage];
	} catch {
		return [];
	}
}

function keysWith(store: Storage, prefix: string): Array<string> {
	return Array.from({ length: store.length }, (_, index) => store.key(index) ?? "").filter((key) =>
		key.startsWith(prefix),
	);
}

/** Lists fetched with one token shouldn't be shown with another. */
function forgetLists(): void {
	for (const store of stores()) {
		for (const key of keysWith(store, LIST_PREFIX)) {
			store.removeItem(key);
		}
	}
}

export function isToken(text: string): boolean {
	return TOKEN.test(text);
}

export function getToken(host: string): string | undefined {
	for (const store of stores()) {
		const token = store.getItem(PREFIX + host);
		if (token !== null) {
			return token;
		}
	}
	return undefined;
}

export function hasTokens(): boolean {
	return stores().some((store) => keysWith(store, PREFIX).length > 0);
}

export function forgetToken(host: string): void {
	for (const store of stores()) {
		store.removeItem(PREFIX + host);
	}
	forgetLists();
}

/** Returns false when the browser won't keep it. */
export function saveToken(host: string, token: string, isKept: boolean): boolean {
	try {
		forgetToken(host);
		(isKept ? localStorage : sessionStorage).setItem(PREFIX + host, token);
		return true;
	} catch {
		return false;
	}
}

/** The headers that show a site's own API who is asking, when there is a token for it. */
export function authorise(url: string): Record<string, string> | undefined {
	const { host } = new URL(url);
	const token = getToken(API_HOSTS.get(host) ?? host);
	return token === undefined ? undefined : { Authorization: `Bearer ${token}` };
}
