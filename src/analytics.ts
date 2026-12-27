/**
 * Counts visits with fivebar, which uses no cookies. It is left out once someone saves an access
 * token, so no other site's code runs beside the token or hears the names of private files.
 */
import { hasTokens } from "./sources/tokens.ts";
import { h } from "./ui/dom.ts";

let script: HTMLScriptElement | undefined;

/** Addresses can carry a file's own query, which may hold a key, so that part isn't counted. */
export function countView(pathname: string): void {
	const [path = "/", query] = pathname.split(/%3f/iu, 2);
	if (query === undefined) {
		script?.removeAttribute("data-path");
	} else {
		script?.setAttribute("data-path", path);
	}
}

/**
 * Adds to the Back button's list without counting another view. The script counts every address that
 * goes through history.pushState, which it replaces with its own, so this calls the browser's.
 */
export function pushUncounted(address: string, state: unknown = null): void {
	History.prototype.pushState.call(history, state, "", address);
}

export function countVisits(): void {
	if (hasTokens()) {
		return;
	}
	script = h("script", {
		async: true,
		"data-domain": "flatdata.app",
		"data-links": "off",
		src: "https://fiveb.ar/js/tally.js",
	});
	countView(location.pathname);
	document.head.append(script);
}
