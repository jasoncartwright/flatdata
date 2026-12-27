/** The small chart in a column's heading, and the panel of figures behind it. */
import type { Bar, Summary } from "../data/charts.ts";
import { exactFilter, MAX_COUNTED, MAX_DISTINCT } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import { formatCount, formatNumber, formatShare, h } from "./dom.ts";
import { closePanel, showPanel } from "./panel.ts";

const SVG = "http://www.w3.org/2000/svg";
const HEIGHT = 24;
const SLOT = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const dateTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
	timeZone: "UTC",
});

export function formatDateValue(time: number): string {
	return (time % DAY_MS === 0 ? dateOnly : dateTime).format(time);
}

function formatFigure(value: number, type: Column["type"]): string {
	if (type === "date") {
		return formatDateValue(value);
	}
	const digits = Math.abs(value) >= 1000 ? 0 : 2;
	return new Intl.NumberFormat(undefined, {
		maximumFractionDigits: digits,
		...(Math.abs(value) < 1 ? { maximumSignificantDigits: 3 } : null),
	}).format(value);
}

function barLabel({ from, to, all, shown }: Bar, type: Column["type"]): string {
	const start = typeof from === "number" ? formatFigure(from, type) : from || "Empty";
	const range = to === undefined ? start : `${start} to ${formatFigure(to, type)}`;
	const rows = formatCount(all, "row");
	return `${range}: ${shown === all ? rows : `${formatNumber(shown)} of ${rows}`}`;
}

function writeBound(value: number, type: Column["type"]): string {
	if (type !== "date") {
		return String(value);
	}
	const text = new Date(value).toISOString();
	return value % DAY_MS === 0 ? text.slice(0, 10) : text.replace(/\.000Z$/u, "");
}

/** The filter that finds the rows a bar counts. */
export function barFilter({ from, to }: Bar, type: Column["type"]): string {
	return typeof from === "string"
		? exactFilter([from])
		: `${writeBound(from, type)},${writeBound(to ?? from, type)}`;
}

/**
 * Pale bars are the whole file and strong ones the rows being shown. Clicking one filters by it.
 * The filter under the chart does the same from the keyboard.
 */
function drawBars(
	bars: Array<Bar>,
	type: Column["type"],
	choose: (filter: string) => void,
): SVGElement {
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("viewBox", `0 0 ${String(bars.length * SLOT)} ${String(HEIGHT)}`);
	svg.setAttribute("preserveAspectRatio", "none");
	svg.setAttribute("aria-hidden", "true");
	const most = Math.max(1, ...bars.map(({ all }) => all));
	for (const [index, bar] of bars.entries()) {
		const group = document.createElementNS(SVG, "g");
		const title = document.createElementNS(SVG, "title");
		title.textContent = barLabel(bar, type);
		group.append(title);
		const add = (name: string, height: number): void => {
			const rect = document.createElementNS(SVG, "rect");
			rect.setAttribute("class", name);
			rect.setAttribute("x", String(index * SLOT + 0.5));
			rect.setAttribute("width", String(SLOT - 1));
			rect.setAttribute("y", String(HEIGHT - height));
			rect.setAttribute("height", String(height));
			group.append(rect);
		};
		// The slot itself is there to be pointed at. Short bars still need to be seen.
		const heightOf = (count: number): number =>
			count === 0 ? 0 : Math.max(1.5, (count / most) * HEIGHT);
		add("slot", HEIGHT);
		add("bar-all", heightOf(bar.all));
		add("bar-shown", heightOf(bar.shown));
		if (bar.all > 0) {
			group.setAttribute("class", "is-choice");
			group.addEventListener("click", () => {
				choose(barFilter(bar, type));
			});
		}
		svg.append(group);
	}
	return svg;
}

export function fillChart(
	chart: HTMLElement,
	{ type }: Column,
	bars: Array<Bar>,
	choose: (filter: string) => void,
): void {
	chart.replaceChildren(drawBars(bars, type, choose));
}

/** Says how varied a column is, where there is no chart to show it. */
export function fillNote(
	chart: HTMLElement,
	{ distinct, constant }: Column,
	rowCount: number,
	counted?: number,
): void {
	const count = counted ?? distinct;
	const limit = counted === undefined ? MAX_DISTINCT : MAX_COUNTED;
	let text = `${formatNumber(count)} different`;
	if (constant !== undefined) {
		text = rowCount === 1 ? "" : `Always ${constant}`;
	} else if (count === 0) {
		text = "Empty";
	} else if (count > limit) {
		text = `${formatNumber(limit)}+ different`;
	} else if (count === rowCount) {
		text = `All ${text}`;
	}
	chart.replaceChildren(h("span", { title: text }, text));
}

/** The percentage goes first, so that counts line up with the other figures. */
function shareAndCount(count: number, whole: number): Array<string | HTMLElement> {
	return [
		h("span", { class: "share" }, formatShare(count, whole)),
		// Keeps the two apart when read aloud or copied.
		" ",
		h("span", { class: "share-count" }, formatNumber(count)),
	];
}

export function showSummary(
	{ name, type }: Column,
	{ filled, empty, distinct, common, range }: Summary,
	setFilter: (value: string) => void,
): void {
	const figures: Array<[string, ...Array<string | HTMLElement>]> = [
		["Rows with a value", formatNumber(filled)],
		["Empty rows", ...(empty === 0 ? ["0"] : shareAndCount(empty, filled + empty))],
		["Different values", formatNumber(distinct)],
	];
	if (range) {
		const { min, max, mean, median } = range;
		const isDate = type === "date";
		figures.push(
			[isDate ? "Earliest" : "Lowest", formatFigure(min, type)],
			[isDate ? "Latest" : "Highest", formatFigure(max, type)],
			["Middle value (median)", formatFigure(median, type)],
		);
		if (!isDate) {
			figures.push(["Average (mean)", formatFigure(mean, type)]);
		}
	}

	const most = common[0]?.count ?? 1;
	const items = common.map(({ value, count }) => {
		const button = h(
			"button",
			{ type: "button", title: "Show only these rows" },
			h("span", { class: "common-value" }, value),
			h("span", { class: "common-count" }, ...shareAndCount(count, filled)),
		);
		const share = h("span", { class: "common-bar" });
		share.style.setProperty("--share", String(count / filled));
		button.append(share);
		button.addEventListener("click", () => {
			setFilter(exactFilter([value]));
			closePanel();
		});
		return h("li", {}, button);
	});
	const hasRepeats = most > 1;
	const panel = h(
		"div",
		{},
		h(
			"table",
			{ class: "figures" },
			h(
				"tbody",
				{},
				...figures.map(([label, ...value]) =>
					h("tr", {}, h("th", { scope: "row" }, label), h("td", {}, ...value)),
				),
			),
		),
		...(hasRepeats
			? [
					h("h3", {}, distinct > common.length ? "Most common values" : "Values"),
					h("ul", { class: "common" }, ...items),
				]
			: []),
	);
	// Every count gets the width of the longest, so that the percentages line up too.
	const longest = Math.max(formatNumber(empty).length, formatNumber(most).length);
	panel.style.setProperty("--count-width", `${String(longest)}ch`);
	showPanel(name, [], panel);
}
