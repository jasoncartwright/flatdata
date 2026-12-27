import { parseEmbed } from "./embed.ts";
import { findPlace } from "./sources/index.ts";
import { moveTab } from "./sources/sheets.ts";
import { ignoreTokens } from "./sources/tokens.ts";
import { plainBar } from "./ui/bar.ts";
import { h } from "./ui/dom.ts";
import { renderEmbed } from "./ui/embed.ts";
import { renderFile } from "./ui/file.ts";
import { renderFiles } from "./ui/files.ts";
import { countVisits, countView, pushUncounted } from "./analytics.ts";
import { startHome } from "./ui/home.ts";
import { renderOwner } from "./ui/owner.ts";
import { messagePanel } from "./ui/messages.ts";
import type { Navigation, Screen } from "./ui/navigation.ts";
import { parseRowLink, parseView, rowHash } from "./view.ts";
import "./style.css";

const app = document.querySelector("#app");
/** Only there when the visit began on the home page. It is kept, so that going back shows it again. */
const home = document.querySelector<HTMLElement>("main.home");
const firstTitle = document.title;

let screen: Screen | undefined;
/** The address of the page being shown, without the row it points to. */
let shown = "";

function isSamePlace(before: URL | Location, after: URL | Location): boolean {
	const [from, to] = [before, after].map(({ pathname, search }) => findPlace(pathname, search));
	return typeof from === "object" && typeof to === "object" && from.address === to.address;
}

/** Marks an address that was added by opening a row, so the one before it is the same table. */
const OPENED_HERE = "row";

const navigation: Navigation = {
	go: (address) => {
		countView(new URL(address, location.origin).pathname);
		history.pushState(null, "", address);
		show();
	},
	replace: (address) => {
		const before = new URL(location.href);
		history.replaceState(null, "", address);
		shown = location.pathname + location.search;
		if (!isSamePlace(before, location)) {
			show();
		}
	},
	step: (address) => {
		// A step that changes nothing would make the Back button seem broken.
		if (new URL(address, location.origin).href !== location.href) {
			pushUncounted(address);
			shown = location.pathname + location.search;
		}
	},
	openRow: (line) => {
		const hash = rowHash(line, true);
		if (parseRowLink(location.hash)?.isOpen) {
			history.replaceState(history.state, "", hash);
		} else {
			pushUncounted(hash, OPENED_HERE);
		}
	},
	closeRow: (line) => {
		if (!parseRowLink(location.hash)?.isOpen) {
			return;
		}
		if (history.state === OPENED_HERE) {
			history.back();
		} else {
			// The visit began with this row open, so there is nothing here to go back to.
			history.replaceState(null, "", rowHash(line));
		}
	},
};

function wrongAddress(text: string): Screen {
	const home = h("a", { class: "button", href: "/" }, "Open something else");
	const message = messagePanel({ title: "Address not recognised", text }, home);
	const element = h("div", { class: "page" }, plainBar(), h("main", { class: "content" }, message));
	return { element, close: () => undefined };
}

function render(): { title: string; screen: Screen } {
	const place = findPlace(location.pathname, location.search);
	if (place === "home") {
		if (!home) {
			location.replace("/");
		}
		const element = home ?? h("main");
		return { title: firstTitle, screen: { element, close: () => undefined } };
	}
	if (typeof place === "string") {
		const text =
			place === "incomplete"
				? "Add the repository's name after its owner, such as flatdata.app/github.com/owner/repository."
				: "It should be the address of a data file, a repository or a public Google Sheet.";
		return { title: "Flat Data", screen: wrongAddress(text) };
	}
	if ("listRepositories" in place) {
		return { title: `${place.title} - Flat Data`, screen: renderOwner(place) };
	}
	const view = parseView(location.search, location.pathname);
	const { path, title } = place;
	return {
		title: `${path ?? title} - Flat Data`,
		screen:
			path === undefined
				? renderFiles(place, view, navigation)
				: renderFile(place, path, view, navigation),
	};
}

function show(): void {
	if (location.hash.includes("gid=")) {
		history.replaceState(null, "", moveTab(location.href));
	}
	shown = location.pathname + location.search;
	countView(location.pathname);
	screen?.close();
	const next = render();
	({ screen } = next);
	document.title = next.title;
	if (!screen.element.isConnected) {
		app?.replaceChildren(screen.element);
	}
}

function startSite(): void {
	document.addEventListener("click", (event) => {
		const link = event.target instanceof Element ? event.target.closest("a") : null;
		const isPlainClick =
			event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
		if (link && isPlainClick && link.origin === location.origin && link.target === "") {
			const address = link.pathname + link.search;
			if (link.hash !== "" && address === location.pathname + location.search) {
				// The browser changes the address, and the page then goes to the row.
				return;
			}
			if ((link.pathname === "/" && !home) || link.pathname === "/docs") {
				// These are separate pages, so the browser loads them.
				return;
			}
			event.preventDefault();
			navigation.go(address + link.hash);
			scrollTo(0, 0);
		}
	});
	addEventListener("popstate", (event) => {
		const link = parseRowLink(location.hash);
		const address = location.pathname + location.search;
		if (address === shown) {
			screen?.goToRow?.(link);
		} else if (
			isSamePlace(new URL(shown, location.origin), location) &&
			screen?.restore?.(parseView(location.search, location.pathname), link)
		) {
			shown = address;
		} else {
			show();
			return;
		}
		// The page is the same one, so keep this from the script that counts views, which listens too.
		event.stopImmediatePropagation();
	});
	if (home) {
		startHome(home, navigation.go);
	}
	countVisits();
	show();
}

const embed = parseEmbed(location.pathname, location.search);
if (embed) {
	ignoreTokens();
	document.documentElement.classList.add("is-embed");
	app?.replaceChildren(renderEmbed(embed));
} else {
	startSite();
}
