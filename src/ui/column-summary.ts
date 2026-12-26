/** The small chart in a column's heading, and the panel of figures behind it. */
import type { Bar, Summary } from "../data/charts.ts";
import { exactFilter, MAX_DISTINCT } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import { formatCount, formatNumber, h } from "./dom.ts";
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

/** Pale bars are the whole file and strong ones the rows being shown. */
function drawBars(bars: Array<Bar>, type: Column["type"]): SVGElement {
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
		svg.append(group);
	}
	return svg;
}

export function fillChart(button: HTMLElement, column: Column, bars?: Array<Bar>): void {
	if (bars) {
		button.replaceChildren(drawBars(bars, column.type));
		return;
	}
	const { distinct } = column;
	const text =
		distinct > MAX_DISTINCT
			? `${formatNumber(MAX_DISTINCT)}+ different`
			: `${formatNumber(distinct)} different`;
	button.replaceChildren(h("span", {}, distinct === 0 ? "Empty" : text));
}

export function showSummary(
	{ name, type }: Column,
	{ filled, empty, distinct, common, range }: Summary,
	setFilter: (value: string) => void,
): void {
	const figures: Array<[string, string]> = [
		["Rows with a value", formatNumber(filled)],
		["Empty rows", formatNumber(empty)],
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
			h("span", {}, formatNumber(count)),
		);
		const share = h("span", { class: "common-bar" });
		share.style.width = `${String((count / most) * 100)}%`;
		button.append(share);
		button.addEventListener("click", () => {
			setFilter(exactFilter([value]));
			closePanel();
		});
		return h("li", {}, button);
	});
	const hasRepeats = most > 1;
	showPanel(
		name,
		[],
		h(
			"table",
			{ class: "figures" },
			h(
				"tbody",
				{},
				...figures.map(([label, value]) =>
					h("tr", {}, h("th", { scope: "row" }, label), h("td", {}, value)),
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
}
