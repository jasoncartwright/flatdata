/** What is said above a table that was found in a sheet or a CSV file, and the menu of sheets that aren't tables. */
import type { TabInfo } from "../data/protocol.ts";
import { formatCount, h } from "./dom.ts";
import { menuButton } from "./menu.ts";

/** Takes the page to the whole sheet, or back to the table found in it. */
type ShowWhole = (isWhole: boolean) => void;

function linkButton(text: string, onClick: () => void): HTMLButtonElement {
	const button = h("button", { type: "button", class: "link-button" }, text);
	button.addEventListener("click", onClick);
	return button;
}

export function sheetStrips({ name, sheet }: TabInfo, showWhole: ShowWhole): Array<HTMLElement> {
	if (!sheet) {
		return [];
	}
	// Sheets always have a name, and CSV files are never in tabs.
	const whole = name === undefined ? "whole file" : "whole sheet";
	if (sheet.shows === "no_table") {
		const text = "This sheet isn't laid out as a table, so it's shown as it is.";
		return [h("p", { class: "strip" }, text)];
	}
	if (sheet.shows === "whole") {
		const back = linkButton("Show only the table", () => {
			showWhole(false);
		});
		const text = h("span", {}, `This is the ${whole}, just as it is.`);
		return [h("div", { class: "strip" }, text, h("span", { class: "strip-end" }, back))];
	}
	const [title, ...others] = sheet.notes;
	if (title === undefined) {
		return [];
	}
	// The title is cut to fit on one line, so it is repeated in full with the notes.
	const notes = h(
		"div",
		{ class: "strip sheet-notes", hidden: true },
		...[title, ...others].map((text) => h("p", {}, text)),
	);
	const toggle = linkButton("Notes", () => {
		notes.hidden = !notes.hidden;
		toggle.textContent = notes.hidden ? "Notes" : "Hide notes";
		toggle.setAttribute("aria-expanded", String(!notes.hidden));
	});
	toggle.setAttribute("aria-expanded", "false");
	const showAll = linkButton(`Show ${whole}`, () => {
		showWhole(true);
	});
	return [
		h(
			"div",
			{ class: "strip sheet-about" },
			h("span", { class: "sheet-title", title }, title),
			h("span", { class: "strip-end" }, toggle, showAll),
		),
		notes,
	];
}

/** Lists the cover, notes and other sheets that are kept out of the way of the tables. */
export function asideMenu(
	tabs: Array<TabInfo>,
	current: number,
	show: (index: number) => void,
): Array<HTMLElement> {
	const aside = [...tabs.entries()].filter(([, { sheet }]) => sheet?.isAside);
	if (aside.length === 0) {
		return [];
	}
	const label = formatCount(aside.length, "more sheet");
	const button = h("button", { type: "button", class: "more-sheets" }, label);
	return [
		menuButton(button, "More sheets", (close) =>
			aside.map(([index, { name = "" }]) => {
				const item = h(
					"button",
					{
						type: "button",
						class: "menu-item",
						"aria-current": index === current ? "true" : undefined,
					},
					name,
				);
				item.addEventListener("click", () => {
					close();
					show(index);
				});
				return item;
			}),
		),
	];
}
