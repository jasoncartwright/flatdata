/** A side panel with every value in one row, in full. */
import type { Column } from "../data/columns.ts";
import { isEmpty } from "../data/columns.ts";
import type { Cell } from "../data/tables.ts";
import { h } from "./dom.ts";

interface RowDetails {
	columns: Array<Column>;
	row: Array<Cell>;
	index: number;
	count: number;
	go: (index: number) => void;
}

const LINK = /^https?:\/\/\S+$/iu;
let dialog: HTMLDialogElement | undefined;

function getDialog(): HTMLDialogElement {
	if (!dialog?.isConnected) {
		const created = h("dialog", { class: "details", "aria-labelledby": "details-title" });
		created.addEventListener("click", (event) => {
			// Only a click on the backdrop lands on the dialog itself.
			if (event.target === created) {
				created.close();
			}
		});
		document.body.append(created);
		dialog = created;
	}
	return dialog;
}

function valueOf(cell: Cell | undefined): Node {
	if (isEmpty(cell)) {
		return h("span", { class: "is-empty" }, "Empty");
	}
	const text = String(cell);
	return LINK.test(text)
		? h("a", { href: text, target: "_blank", rel: "noopener noreferrer nofollow" }, text)
		: document.createTextNode(text);
}

export function closeRow(): void {
	dialog?.close();
}

export function showRow({ columns, row, index, count, go }: RowDetails): void {
	const panel = getDialog();
	const step = (label: string, to: number): HTMLButtonElement => {
		const button = h("button", { type: "button", class: "button", "data-step": label }, label);
		button.disabled = to < 0 || to >= count;
		button.addEventListener("click", () => {
			go(to);
		});
		return button;
	};
	const close = h("button", { type: "button", class: "button" }, "Close");
	close.addEventListener("click", closeRow);

	const focused =
		document.activeElement instanceof HTMLElement ? document.activeElement.dataset.step : undefined;
	const steps = [step("Previous", index - 1), step("Next", index + 1)];
	panel.replaceChildren(
		h(
			"header",
			{},
			h("h2", { id: "details-title" }, `Row ${new Intl.NumberFormat().format(index + 1)}`),
			...steps,
			close,
		),
		h(
			"dl",
			{},
			...columns.flatMap(({ name }, position) => [
				h("dt", {}, name),
				h("dd", {}, valueOf(row[position])),
			]),
		),
	);
	if (!panel.open) {
		panel.showModal();
	}
	(steps.find((button) => button.dataset.step === focused && !button.disabled) ?? close).focus();
}
