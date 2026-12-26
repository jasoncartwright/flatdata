/** Every value in one row, in full, with what each held before when versions are compared. */
import { isEmpty } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import type { RowChange } from "../data/compare.ts";
import type { Cell } from "../data/tables.ts";
import { formatNumber, h, linked } from "./dom.ts";
import { showPanel } from "./panel.ts";

interface RowDetails {
	columns: Array<Column>;
	row: Array<Cell>;
	change?: RowChange;
	index: number;
	count: number;
	go: (index: number) => void;
}

function valueOf(cell: Cell | undefined): Node {
	return isEmpty(cell) ? h("span", { class: "is-empty" }, "Empty") : linked(String(cell));
}

export function showRow({ columns, row, change, index, count, go }: RowDetails): void {
	const step = (label: string, to: number): HTMLButtonElement => {
		const button = h("button", { type: "button", class: "button" }, label);
		button.disabled = to < 0 || to >= count;
		button.addEventListener("click", () => {
			go(to);
		});
		return button;
	};
	const { kind, before } = change ?? {};
	const suffix = kind === undefined ? "" : `, ${kind}`;
	showPanel(
		`Row ${formatNumber(index + 1)}${suffix}`,
		[step("Previous", index - 1), step("Next", index + 1)],
		h(
			"dl",
			{},
			...columns.flatMap(({ name }, position) => {
				const isChanged = before?.has(position) ?? false;
				return [
					h("dt", {}, name),
					h("dd", isChanged ? { class: "is-changed" } : {}, valueOf(row[position])),
					...(isChanged
						? [h("dd", { class: "was" }, "Was ", h("del", {}, valueOf(before?.get(position))))]
						: []),
				];
			}),
		),
	);
}
