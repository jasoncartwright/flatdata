/** The filter under each column's heading. */
import {
	exactFilter,
	exactValues,
	hidingFilter,
	splitHiding,
	splitRange,
} from "../data/columns.ts";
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
			title: type === "text" ? "Start with ! to hide rows, such as !World" : undefined,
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
		// A ! on its own is the start of a filter that hides rows.
		return values.every((value) => value === "" || value === "!") ? "" : values.join(",");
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
export function describeFilter({ name, type }: Column, whole: string): string {
	const [isHiding, filter] = splitHiding(whole);
	const start = isHiding ? `${name}: not ` : `${name}: `;
	const exact = exactValues(filter);
	if (exact) {
		return start + exact.map(nameOf).join(", ");
	}
	if (type === "text") {
		return `${name} ${isHiding ? "doesn’t contain" : "contains"} “${filter}”`;
	}
	const [low, high] = splitRange(filter);
	if (low !== "" && high !== "") {
		return start + (low === high ? low : `${low} to ${high}`);
	}
	return start + (low === "" ? `up to ${high}` : `from ${low}`);
}

/** Chooses whether the ticked values are the ones to show or the ones to hide. */
function hidingSwitch(isHiding: boolean, choose: (isHiding: boolean) => void): HTMLElement {
	const options = [
		{ label: "Show ticked", hides: false },
		{ label: "Hide ticked", hides: true },
	].map(({ label, hides }) => {
		const input = h("input", { type: "radio", name: "hiding" });
		input.checked = hides === isHiding;
		input.addEventListener("change", () => {
			choose(hides);
		});
		return h("label", {}, input, h("span", {}, label));
	});
	return h(
		"div",
		{ class: "segments", role: "radiogroup", "aria-label": "What to do with ticked values" },
		...options,
	);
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
		const [isHiding, filter] = splitHiding(current);
		const names = exactValues(filter)?.map(nameOf).join(", ");
		const text = names === undefined ? current : (isHiding ? "Not " : "") + names;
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
		const [wasHiding, filter] = splitHiding(current);
		let isHiding = wasHiding;
		const chosen = new Set(exactValues(filter));
		const known = new Set(values.map(({ value }) => value));
		// A link can ask for a value that this version of the file doesn't have.
		const missing = [...chosen].filter((value) => !known.has(value));
		const options = [...values, ...missing.map((value) => ({ value, count: 0 }))];
		const applyChosen = (): void => {
			const wanted = exactFilter(
				options.flatMap(({ value }) => (chosen.has(value) ? [value] : [])),
			);
			set(isHiding ? hidingFilter(wanted) : wanted);
		};
		const boxes = options.map(({ value }) => {
			const box = h("input", { type: "checkbox" });
			box.checked = chosen.has(value);
			box.addEventListener("change", () => {
				if (box.checked) {
					chosen.add(value);
				} else {
					chosen.delete(value);
				}
				applyChosen();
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
			hidingSwitch(isHiding, (hides) => {
				isHiding = hides;
				// Nothing changes until something is ticked.
				if (chosen.size > 0) {
					applyChosen();
				}
			}),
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
