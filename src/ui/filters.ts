/** The filter under each column's heading. */
import { exactFilter, exactValues, splitRange } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import { formatNumber, h } from "./dom.ts";
import { menuButton } from "./menu.ts";

const TYPING_PAUSE_MS = 200;

export interface Filter {
	element: HTMLElement;
	/** Shows a filter that was set somewhere else. */
	show: (value: string) => void;
}

/** The box that looks in every column. */
export function createSearch(value: string, apply: (words: string) => void): HTMLInputElement {
	const input = h("input", {
		type: "search",
		class: "search",
		value,
		"aria-label": "Search every column",
		placeholder: "Search every column",
		autocomplete: "off",
		spellcheck: "false",
	});
	let last = value;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const applyNow = (): void => {
		clearTimeout(timer);
		const words = input.value.trim();
		if (words !== last) {
			last = words;
			apply(words);
		}
	};
	input.addEventListener("input", () => {
		clearTimeout(timer);
		timer = setTimeout(applyNow, TYPING_PAUSE_MS);
	});
	input.addEventListener("change", applyNow);
	return input;
}

/** Boxes to type in: some text, or the two ends of a range. */
function typedFilter({ name, type }: Column, apply: (value: string) => void): Filter {
	const makeInput = (label: string, placeholder: string): HTMLInputElement =>
		h("input", {
			type: "text",
			"aria-label": `${name}: ${label}`,
			placeholder,
			autocomplete: "off",
			spellcheck: "false",
		});
	const isDate = type === "date";
	const inputs =
		type === "text"
			? [makeInput("contains", "Filter")]
			: [
					makeInput(isDate ? "from" : "minimum", isDate ? "From" : "Min"),
					makeInput(isDate ? "to" : "maximum", isDate ? "To" : "Max"),
				];
	const read = (): string => {
		const values = inputs.map((input) => input.value.trim());
		return values.every((value) => value === "") ? "" : values.join(",");
	};
	let last = "";
	let timer: ReturnType<typeof setTimeout> | undefined;
	const applyNow = (): void => {
		clearTimeout(timer);
		if (read() !== last) {
			last = read();
			apply(last);
		}
	};
	for (const input of inputs) {
		input.addEventListener("input", () => {
			clearTimeout(timer);
			timer = setTimeout(applyNow, TYPING_PAUSE_MS);
		});
		input.addEventListener("change", applyNow);
	}
	return {
		element: h("div", { class: "filter" }, ...inputs),
		show: (value) => {
			if (value === last) {
				return;
			}
			clearTimeout(timer);
			// A range can't show an exact value unless there is only one.
			const exact = exactValues(value);
			const range = exact?.length === 1 ? [exact[0] ?? "", exact[0] ?? ""] : splitRange(value);
			const texts = type === "text" ? [value] : range;
			for (const [index, input] of inputs.entries()) {
				input.value = texts[index] ?? "";
			}
			last = read();
		},
	};
}

function nameOf(value: string): string {
	return value === "" ? "(empty)" : value;
}

/** Puts a column's filter into words, such as "country: Wales". */
export function describeFilter({ name, type }: Column, filter: string): string {
	const exact = exactValues(filter);
	if (exact) {
		return `${name}: ${exact.map(nameOf).join(", ")}`;
	}
	if (type === "text") {
		return `${name} contains “${filter}”`;
	}
	const [low, high] = splitRange(filter);
	if (low !== "" && high !== "") {
		return `${name}: ${low === high ? low : `${low} to ${high}`}`;
	}
	return low === "" ? `${name}: up to ${high}` : `${name}: from ${low}`;
}

/** A list to tick, for columns that hold only a few different values. */
function choiceFilter(
	{ name }: Column,
	values: NonNullable<Column["values"]>,
	apply: (value: string) => void,
): Filter {
	let current = "";
	const button = h("button", { type: "button", class: "choice" });
	const refresh = (): void => {
		const chosen = exactValues(current);
		const text = chosen ? chosen.map(nameOf).join(", ") : current;
		button.textContent = text === "" ? "All" : text;
		button.title = text;
		button.classList.toggle("is-set", text !== "");
		button.setAttribute("aria-label", `${name}: ${text === "" ? "all values" : text}`);
	};
	const set = (value: string): void => {
		current = value;
		refresh();
		apply(value);
	};
	menuButton(button, `Filter ${name}`, () => {
		const known = new Set(values.map(({ value }) => value));
		// A link can ask for a value that this version of the file doesn't have.
		const missing = (exactValues(current) ?? []).filter((value) => !known.has(value));
		const options = [...values, ...missing.map((value) => ({ value, count: 0 }))];
		const chosen = new Set(exactValues(current));
		const boxes = options.map(({ value }) => {
			const box = h("input", { type: "checkbox" });
			box.checked = chosen.has(value);
			box.addEventListener("change", () => {
				if (box.checked) {
					chosen.add(value);
				} else {
					chosen.delete(value);
				}
				set(
					exactFilter(
						options.flatMap((option) => (chosen.has(option.value) ? [option.value] : [])),
					),
				);
				clear.hidden = chosen.size === 0;
			});
			return box;
		});
		const clear = h("button", { type: "button", class: "link-button" }, "Show all");
		clear.hidden = current === "";
		clear.addEventListener("click", () => {
			chosen.clear();
			for (const box of boxes) {
				box.checked = false;
			}
			clear.hidden = true;
			set("");
			boxes[0]?.focus();
		});
		return [
			...options.map(({ value, count }, index) =>
				h(
					"label",
					{},
					boxes[index] ?? "",
					h("span", { class: value === "" ? "is-empty" : "" }, value || "Empty"),
					h("span", { class: "menu-count" }, formatNumber(count)),
				),
			),
			clear,
		];
	});
	refresh();
	return {
		element: h("div", { class: "filter" }, button),
		show: (value) => {
			current = value;
			refresh();
		},
	};
}

export function createFilter(column: Column, apply: (value: string) => void): Filter {
	return column.values ? choiceFilter(column, column.values, apply) : typedFilter(column, apply);
}
