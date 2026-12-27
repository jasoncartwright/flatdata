/** Every value in one row, in full, with what each held before when versions are compared. */
import { isEmpty } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import type { RowChange } from "../data/compare.ts";
import type { RowKey } from "../data/history.ts";
import { isLink, isPictureLink } from "../data/links.ts";
import type { Cell } from "../data/tables.ts";
import { formatNumber, h, linked } from "./dom.ts";
import type { RowHistoryRequest } from "./history.ts";
import { iconButton, showPanel } from "./panel.ts";
import { picture } from "./pictures.ts";

const NAME = /^(?:properties\.)?(?:full[ _-]?)?(?:name|title|label)$/iu;
const MAX_TITLE = 120;

interface RowDetails {
	columns: Array<Column>;
	row: Array<Cell>;
	change?: RowChange;
	index: number;
	count: number;
	go: (index: number) => void;
	/** The words to mark, when the rows were searched. */
	search?: string;
	/** The column that was clicked. */
	column?: number;
	/** Columns to show as pictures, even where an address doesn't say that it is one. */
	pictures?: Array<string>;
	key?: RowKey;
	/** Absent when the file has no earlier versions to look through. */
	showHistory?: (request: RowHistoryRequest) => void;
}

/** A value in full, with its picture below if it is the address of one. */
function valueOf(cell: Cell | undefined, isPictured: boolean, search?: string): Array<Node> {
	if (isEmpty(cell)) {
		return [h("span", { class: "is-empty" }, "Empty")];
	}
	const text = String(cell);
	const isPicture = isPictureLink(text) || (isPictured && isLink(text));
	const image = isPicture ? picture(text, () => image?.remove()) : undefined;
	return [linked(text, search), ...(image ? [image] : [])];
}

/** What the row is about: the value in its name column, or in the first one if that is text. */
export function titleOf(columns: Array<Column>, row: Array<Cell>): string | undefined {
	const named = columns.findIndex(({ name }) => NAME.test(name));
	const cell = row[named === -1 && columns[0]?.type === "text" ? 0 : named];
	const title = isEmpty(cell) ? "" : String(cell).trim();
	return title === "" || title.length > MAX_TITLE ? undefined : title;
}

export function showRow(details: RowDetails): void {
	const { columns, row, change, index, count, go, key, showHistory } = details;
	const step = (icon: string, label: string, key: string, to: number): HTMLButtonElement => {
		const button = iconButton(icon, label, key);
		button.disabled = to < 0 || to >= count;
		button.addEventListener("click", () => {
			go(to);
		});
		return button;
	};
	const { kind, before } = change ?? {};
	const suffix = kind === undefined ? "" : `, ${kind}`;
	const title = titleOf(columns, row);
	const position = `Row ${formatNumber(index + 1)}`;
	const back = (): void => {
		go(index);
	};
	const historyButton = (className: string, column?: string): Array<HTMLButtonElement> => {
		if (!showHistory || !key) {
			return [];
		}
		const button = h("button", { type: "button", class: className });
		if (column === undefined) {
			button.textContent = "Row history";
		} else {
			button.title = "See how this value changed";
			button.setAttribute("aria-label", `History of ${column}`);
		}
		button.addEventListener("click", () => {
			showHistory({ title: title ?? position, key, column, back });
		});
		return [button];
	};
	const canFollow = !showHistory || key !== undefined;
	const about = title === undefined ? "" : `${position} of ${formatNumber(count)}${suffix}`;
	showPanel(
		title ?? position + suffix,
		[
			step("previous", "Previous row", "ArrowLeft", index - 1),
			step("next", "Next row", "ArrowRight", index + 1),
		],
		...(about === "" && historyButton("").length === 0
			? []
			: [h("p", { class: "position" }, h("span", {}, about), ...historyButton("link-button"))]),
		...(canFollow
			? []
			: [
					h(
						"p",
						{ class: "position" },
						"No column tells this file's rows apart, so their history can't be followed.",
					),
				]),
		h(
			"dl",
			{},
			...columns.flatMap(({ name }, position) => {
				const isPictured = details.pictures?.includes(name) ?? false;
				const isChanged = before?.has(position) ?? false;
				return [
					h(
						"dt",
						{ class: position === details.column && "is-clicked" },
						name,
						...historyButton("history-button", name),
					),
					h(
						"dd",
						isChanged ? { class: "is-changed" } : {},
						...valueOf(row[position], isPictured, details.search),
					),
					...(isChanged
						? [
								h(
									"dd",
									{ class: "was" },
									"Was ",
									h("del", {}, ...valueOf(before?.get(position), isPictured)),
								),
							]
						: []),
				];
			}),
		),
	);
	document.querySelector(".details .is-clicked")?.scrollIntoView({ block: "center" });
}
