/** The strip that says what changed between two versions, and steps through it. */
import type { Column } from "../data/columns.ts";
import type { ChangeKind, ComparisonSummary } from "../data/compare.ts";
import type { View } from "../view.ts";
import { formatCount, formatNumber, h } from "./dom.ts";

interface ChangesSettings {
	comparison: ComparisonSummary;
	columns: Array<Column>;
	/** Says which version it was compared with. */
	since: Node | string;
	getView: () => View;
	setOnly: (only?: ChangeKind) => void;
	setMatchBy: (column?: string) => void;
	step: (step: 1 | -1) => void;
	stopButton: HTMLElement;
}

const KINDS: Array<ChangeKind> = ["added", "removed", "changed"];
const AUTOMATIC = "auto";
const WHOLE_ROW = "row";
const COLUMN = "column:";

function quoteAll(names: Array<string>): string {
	return new Intl.ListFormat(undefined, { type: "conjunction" }).format(names);
}

function option(value: string, label: string, isChosen: boolean): HTMLOptionElement {
	return h("option", { value, selected: isChosen }, label);
}

function matchSelect(
	{ matchedBy }: ComparisonSummary,
	columns: Array<Column>,
	matchBy: string | undefined,
	choose: (column?: string) => void,
): HTMLElement {
	const found = matchedBy.length === 0 ? "whole row" : matchedBy.join(" + ");
	const select = h(
		"select",
		{},
		option(
			AUTOMATIC,
			matchBy === undefined ? `${found} (automatic)` : "automatic",
			matchBy === undefined,
		),
		option(WHOLE_ROW, "whole row", matchBy === ""),
		...columns.map(({ name }) => option(COLUMN + name, name, name === matchBy)),
	);
	select.addEventListener("change", () => {
		const { value } = select;
		if (value === AUTOMATIC) {
			choose();
		} else {
			choose(value === WHOLE_ROW ? "" : value.slice(COLUMN.length));
		}
	});
	return h("label", { class: "match" }, "Rows matched by ", select);
}

export function changesStrip({
	comparison,
	columns,
	since,
	getView,
	setOnly,
	setMatchBy,
	step,
	stopButton,
}: ChangesSettings): { element: HTMLElement; refresh: () => void } {
	const { counts, addedColumns, removedColumns, matchedBy } = comparison;
	const total = counts.added + counts.removed + counts.changed;
	const { matchBy } = getView();

	const chips = KINDS.map((kind) => {
		const button = h(
			"button",
			{ type: "button", class: `chip is-${kind}` },
			`${formatNumber(counts[kind])} ${kind}`,
		);
		button.disabled = counts[kind] === 0;
		button.addEventListener("click", () => {
			setOnly(getView().only === kind ? undefined : kind);
		});
		return { kind, button };
	});
	const previous = h("button", { type: "button", class: "button is-small" }, "Previous change");
	const next = h("button", { type: "button", class: "button is-small" }, "Next change");
	previous.addEventListener("click", () => {
		step(-1);
	});
	next.addEventListener("click", () => {
		step(1);
	});

	const notes: Array<string> = [];
	if (addedColumns.length > 0) {
		notes.push(
			`New ${addedColumns.length === 1 ? "column" : "columns"}: ${quoteAll(addedColumns)}.`,
		);
	}
	if (removedColumns.length > 0) {
		notes.push(
			`${formatCount(removedColumns.length, "column")} removed: ${quoteAll(removedColumns)}.`,
		);
	}
	if (matchedBy.length === 0 && total > 0 && matchBy === undefined) {
		notes.push(
			"No column tells the rows apart, so an edited row shows as one removed and one added. Choose a column to match by if you know a good one.",
		);
	}
	const isSame = total === 0 && notes.length === 0;

	const refresh = (): void => {
		const { only } = getView();
		for (const { kind, button } of chips) {
			button.setAttribute("aria-pressed", String(only === kind));
		}
	};
	refresh();
	const element = h(
		"section",
		{ class: "strip changes", "aria-label": "Changes" },
		h("span", {}, isSame ? "Nothing changed since " : "Since ", since, isSame ? "." : ":"),
		...(total === 0
			? []
			: [
					h("span", { class: "chips" }, ...chips.map(({ button }) => button)),
					h("span", { class: "chips" }, previous, next),
				]),
		...(isSame ? [] : [matchSelect(comparison, columns, matchBy, setMatchBy)]),
		stopButton,
		...notes.map((note) => h("p", {}, note)),
	);
	return { element, refresh };
}
