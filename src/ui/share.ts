/** The menu of ways to pass on what is being looked at. */
import type { View } from "../view.ts";
import { formatCount, h } from "./dom.ts";
import type { Kind } from "./embed-dialog.ts";

const list = new Intl.ListFormat("en-GB");

/** Says what a link to a view will keep. */
export function describeLink(view: View): string {
	const filters = Object.values(view.filters).filter((value) => value !== "").length;
	const kept = [
		...(view.search ? ["search"] : []),
		...(filters === 0 ? [] : [filters === 1 ? "filter" : formatCount(filters, "filter")]),
		...(view.sort ? ["sort"] : []),
		...(view.columns ? ["choice of columns"] : []),
		...(view.map === undefined ? [] : ["map"]),
		...(view.compare === undefined ? [] : ["comparison"]),
	];
	const what = view.version === undefined ? "this file" : "this version";
	return kept.length === 0 ? `Opens ${what}` : `Opens ${what} with your ${list.format(kept)}`;
}

function item(label: string, note: HTMLElement, choose: () => void): HTMLButtonElement {
	const button = h(
		"button",
		{ type: "button", class: "menu-item share-item" },
		h("span", {}, label),
		note,
	);
	button.addEventListener("click", choose);
	return button;
}

export function shareMenu(
	view: View,
	showEmbed: (kind?: Kind) => void,
	close: () => void,
): Array<HTMLElement> {
	const linkNote = h("small", { role: "status" }, describeLink(view));
	return [
		item("Copy link", linkNote, () => {
			navigator.clipboard
				.writeText(location.href)
				.then(() => {
					linkNote.textContent = "Copied";
				})
				.catch(() => {
					linkNote.textContent = "Couldn't copy it. Copy this page's address instead.";
				});
		}),
		item("Embed…", h("small", {}, "Put this in a web page"), () => {
			close();
			showEmbed();
		}),
		item("Badge…", h("small", {}, "An “Open in Flat Data” button for a README"), () => {
			close();
			showEmbed("badge");
		}),
	];
}
