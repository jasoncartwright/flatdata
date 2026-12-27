/** The menu behind a column's name, with everything that can be done to the column. */
import type { Column } from "../data/columns.ts";
import type { Sort } from "../view.ts";
import { h } from "./dom.ts";

const SORT_LABELS: Record<Column["type"], [ascending: string, descending: string]> = {
	text: ["Sort A to Z", "Sort Z to A"],
	number: ["Sort lowest first", "Sort highest first"],
	date: ["Sort oldest first", "Sort newest first"],
};

interface ColumnMenuSettings {
	column: Column;
	filter: HTMLElement;
	/** Says how varied the column is. */
	note: HTMLElement;
	/** How the rows are sorted, if it is by this column. */
	sort?: Sort;
	isPinned: boolean;
	close: () => void;
	setSort: (sort?: Sort) => void;
	togglePin: () => void;
	showSummary: () => void;
}

export function columnMenu({
	column: { name, type },
	filter,
	note,
	sort,
	isPinned,
	close,
	setSort,
	togglePin,
	showSummary,
}: ColumnMenuSettings): Array<Node> {
	const item = (
		content: Array<Node | string>,
		choose: () => void,
		isCurrent = false,
	): HTMLButtonElement => {
		const button = h(
			"button",
			{ type: "button", class: "menu-item", "aria-current": isCurrent ? "true" : undefined },
			...content,
		);
		button.addEventListener("click", () => {
			close();
			choose();
		});
		return button;
	};
	const sorts = SORT_LABELS[type].map((label, index) => {
		const descending = index === 1;
		const choose = (): void => {
			setSort({ column: name, descending });
		};
		return item([label], choose, sort?.descending === descending);
	});
	const stop = item(["Stop sorting"], () => {
		setSort();
	});
	return [
		filter,
		h("hr"),
		...sorts,
		...(sort ? [stop] : []),
		h("hr"),
		item(["Summary", note], showSummary),
		item([isPinned ? "Unpin column" : "Pin column"], togglePin),
	];
}
