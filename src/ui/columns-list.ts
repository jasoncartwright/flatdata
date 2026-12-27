/** The list behind the count of columns, to go to any of them, hide it or bring it back. */
import type { Column } from "../data/columns.ts";
import { h } from "./dom.ts";

interface ColumnsListSettings {
	columns: Array<Column>;
	/** Where in the file each column on show is. */
	getShown: () => Array<number>;
	/** Shows only these columns. */
	show: (shown: Array<number>) => void;
	/** The column to keep when all of the others are hidden. */
	getKept: () => number;
	/** Goes to a column, and brings it back first if it is hidden. */
	go: (index: number) => void;
	close: () => void;
}

export function columnsList({
	columns,
	getShown,
	show,
	getKept,
	go,
	close,
}: ColumnsListSettings): Array<HTMLElement> {
	const choose = (index: number): void => {
		close();
		go(index);
	};
	const lines = columns.map(({ name }, index) => {
		const open = h("button", { type: "button", class: "menu-item" }, name);
		open.addEventListener("click", () => {
			choose(index);
		});
		const toggle = h("button", { type: "button", class: "link-button" });
		toggle.addEventListener("click", () => {
			const shown = getShown();
			const isShown = shown.includes(index);
			show(isShown ? shown.filter((other) => other !== index) : [...shown, index]);
			refresh();
		});
		return { name, open, toggle, element: h("li", {}, open, toggle) };
	});
	const everything = h("button", { type: "button", class: "link-button" }, "Show all");
	everything.addEventListener("click", () => {
		show(columns.map((_, index) => index));
		refresh();
	});
	const nothing = h("button", { type: "button", class: "link-button" }, "Hide all");
	nothing.addEventListener("click", () => {
		// A table with no columns would be no use, so one stays to say which row is which.
		show([getKept()]);
		refresh();
	});
	function refresh(): void {
		const shown = new Set(getShown());
		for (const [index, { name, element, toggle }] of lines.entries()) {
			const isShown = shown.has(index);
			element.classList.toggle("is-hidden", !isShown);
			toggle.textContent = isShown ? "Hide" : "Show";
			toggle.setAttribute("aria-label", `${isShown ? "Hide" : "Show"} ${name}`);
			toggle.disabled = isShown && shown.size === 1;
		}
		everything.disabled = shown.size === columns.length;
		nothing.disabled = shown.size === 1;
	}
	refresh();

	const none = h("p", { role: "status" });
	const find = h("input", {
		type: "search",
		class: "column-find",
		"aria-label": "Find a column",
		placeholder: "Find a column",
		autocomplete: "off",
		spellcheck: "false",
	});
	const isMatch = (name: string): boolean =>
		name.toLowerCase().includes(find.value.trim().toLowerCase());
	find.addEventListener("input", () => {
		let count = 0;
		for (const { name, element } of lines) {
			element.hidden = !isMatch(name);
			count += element.hidden ? 0 : 1;
		}
		none.textContent = count === 0 ? "No columns match." : "";
	});
	find.addEventListener("keydown", (event) => {
		const first = lines.findIndex(({ name }) => isMatch(name));
		if (event.key === "Enter" && find.value.trim() !== "" && first !== -1) {
			event.preventDefault();
			choose(first);
		}
	});
	return [
		find,
		// Safari stops calling it a list once it has no bullets, unless it is told.
		h(
			"ul",
			{ class: "menu-scroll column-list", role: "list" },
			...lines.map(({ element }) => element),
		),
		none,
		h("hr"),
		h("div", { class: "column-ends" }, everything, nothing),
	];
}
