/** The filter under each column's heading. */
import {
	dropValue,
	exactFilter,
	exactValues,
	joinHidden,
	splitHidden,
	splitHiding,
	splitRange,
} from "../data/columns.ts";
import type { Column, Suggestions } from "../data/columns.ts";
import { formatNumber, h } from "./dom.ts";
import { menuButton } from "./menu.ts";
import type { Typing } from "./steps.ts";
import { createSuggester } from "./suggestions.ts";

const TYPING_PAUSE_MS = 200;
/** More hidden values than this are named together. */
const MAX_HIDDEN_PARTS = 6;
const GROUPED_NUMBER = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/u;

export interface Filter {
	element: HTMLElement;
	/** Shows a filter that was set somewhere else. */
	show: (value: string) => void;
	/** Offers values that contain what was typed. */
	suggest?: (words: string, suggestions: Suggestions) => void;
}

/** Called with a filter to use, and how it was typed, if it was. */
type Apply = (value: string, typing?: Typing) => void;

export interface Search {
	element: HTMLInputElement;
	/** Shows a search that was set somewhere else. */
	show: (words: string) => void;
}

/** The box that looks in every column. */
export function createSearch(value: string, apply: Apply): Search {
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
			apply(words, { box: "search", isEmptied: words === "" });
		}
	};
	input.addEventListener("input", () => {
		clearTimeout(timer);
		timer = setTimeout(applyNow, TYPING_PAUSE_MS);
	});
	input.addEventListener("change", applyNow);
	return {
		element: input,
		show: (words) => {
			clearTimeout(timer);
			last = words;
			input.value = words;
		},
	};
}

/** Takes the commas out of a number such as 1,000, as a comma splits the two ends of a range. */
export function plainNumber(typed: string): string {
	return GROUPED_NUMBER.test(typed) ? typed.replaceAll(",", "") : typed;
}

/** Boxes to type in: some text, or the two ends of a range. */
function typedFilter(
	{ name, type }: Column,
	apply: Apply,
	ask: (words: string, without: Array<string>) => void,
): Filter {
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
	/** Values that were hidden some other way. Typing leaves them be. */
	let hidden: Array<string> = [];
	const read = (): { value: string; isEmptied: boolean } => {
		const typed = inputs.map((input) => input.value.trim());
		const values = type === "number" ? typed.map(plainNumber) : typed;
		// A ! on its own is the start of a filter that hides rows.
		const isEmptied = values.every((value) => value === "" || value === "!");
		return { value: joinHidden(isEmptied ? "" : values.join(","), hidden), isEmptied };
	};
	let last = "";
	let timer: ReturnType<typeof setTimeout> | undefined;
	const [box] = inputs;
	const suggester =
		type === "text" && box
			? createSuggester(box, (words) => {
					ask(words, hidden);
				})
			: undefined;
	const show = (value: string): void => {
		if (value === last) {
			return;
		}
		clearTimeout(timer);
		const { main, hidden: newlyHidden } = splitHidden(value);
		hidden = newlyHidden;
		const exact = exactValues(main);
		if (type === "text" && box) {
			// Values chosen some other way are named over the table. The box is only for typing.
			box.value = exact ? "" : main;
		} else {
			// A range can't show an exact value unless there is only one.
			const range = exact?.length === 1 ? [exact[0] ?? "", exact[0] ?? ""] : splitRange(main);
			for (const [index, input] of inputs.entries()) {
				input.value = exact && exact.length > 1 ? "" : (range[index] ?? "");
			}
		}
		last = value;
	};
	const applyNow = (): void => {
		clearTimeout(timer);
		const { value, isEmptied } = read();
		if (value !== last) {
			last = value;
			apply(value, { box: `filter ${name}`, isEmptied });
		}
	};
	for (const input of inputs) {
		input.addEventListener("input", () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				applyNow();
				// This goes second, as an answer about rows no longer shown is thrown away.
				suggester?.ask();
			}, TYPING_PAUSE_MS);
		});
		input.addEventListener("change", applyNow);
	}
	const pick = (value: string): void => {
		show(value);
		apply(value);
	};
	return {
		element: h("div", { class: "filter" }, ...inputs),
		show,
		suggest: (words, suggestions) => {
			suggester?.show(words, suggestions, {
				showOnly: (value) => {
					pick(exactFilter([value]));
				},
				hide: (value) => {
					pick(joinHidden("", [...hidden, value]));
				},
				hideContaining: () => {
					pick(joinHidden(`!${words}`, hidden));
				},
			});
		},
	};
}

function nameOf(value: string): string {
	return value === "" ? "(empty)" : value;
}

/** What a filter does, and the value it does it to. They look different, so neither is mistaken for the other. */
type Wording = [does: string, value: string];

/** Puts a column's filter into words, such as "country: Wales". Leaves out the values it hides. */
export function describeFilter({ name, type }: Column, main: string): Wording {
	const [isHiding, filter] = splitHiding(main);
	const start = isHiding ? `${name}: not ` : `${name}: `;
	const exact = exactValues(filter);
	if (exact) {
		return [start, exact.map(nameOf).join(", ")];
	}
	if (type === "text") {
		return [`${name} ${isHiding ? "doesn’t contain" : "contains"} `, `“${filter}”`];
	}
	const [low, high] = splitRange(filter);
	if (low !== "" && high !== "") {
		return [start, low === high ? low : `${low} to ${high}`];
	}
	return [start, low === "" ? `up to ${high}` : `from ${low}`];
}

export interface FilterPart {
	wording: Wording;
	/** Everything it does, where the wording leaves some of it out. */
	title: string;
	/** The filter without this part. */
	rest: string;
	/** Set when it stands for several values, which can each be taken out. */
	list?: { values: Array<string>; isHiding: boolean };
}

/** Splits a filter into the parts that can be taken off one at a time. */
export function filterParts(column: Column, filter: string): Array<FilterPart> {
	const { main, hidden } = splitHidden(filter);
	const parts: Array<FilterPart> = [];
	if (main !== "") {
		const wording = describeFilter(column, main);
		const values = exactValues(main) ?? [];
		parts.push({
			wording,
			title: wording.join(""),
			rest: joinHidden("", hidden),
			list: values.length > 1 ? { values, isHiding: false } : undefined,
		});
	}
	const start = `${column.name}: not `;
	if (hidden.length > MAX_HIDDEN_PARTS) {
		return [
			...parts,
			{
				wording: [start, `${formatNumber(hidden.length)} values`],
				title: start + hidden.map(nameOf).join(", "),
				rest: main,
				list: { values: hidden, isHiding: true },
			},
		];
	}
	for (const value of hidden) {
		parts.push({
			wording: [start, nameOf(value)],
			title: start + nameOf(value),
			rest: dropValue(filter, value),
		});
	}
	return parts;
}

/** Lists the values that a label stands for. Choosing one takes it out, and leaves the list open. */
export function valueList(
	{ values, isHiding }: NonNullable<FilterPart["list"]>,
	drop: (value: string) => void,
	dropAll: () => void,
): Array<HTMLElement> {
	const items = values.map((value) => {
		const item = h(
			"button",
			{
				type: "button",
				class: "menu-item",
				"aria-label": `${isHiding ? "Stop hiding" : "Take out"} ${nameOf(value)}`,
			},
			h("span", { class: "menu-value" }, nameOf(value)),
			h("span", { class: "menu-count" }, "✕"),
		);
		item.addEventListener("click", () => {
			const at = items.indexOf(item);
			items.splice(at, 1);
			if (items.length === 0) {
				dropAll();
				return;
			}
			// The keyboard carries on from the value that takes its place.
			(items[at] ?? items[at - 1])?.focus();
			item.remove();
			drop(value);
		});
		return item;
	});
	const all = h(
		"button",
		{ type: "button", class: "menu-item" },
		isHiding ? "Stop hiding all of them" : "Show every value",
	);
	all.addEventListener("click", dropAll);
	return [h("div", { class: "menu-scroll" }, ...items), h("hr", {}), all];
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
		"fieldset",
		{ class: "segments" },
		h("legend", { class: "unseen" }, "What to do with ticked values"),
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
		const { main, hidden } = splitHidden(current);
		const names = (exactValues(main) ?? hidden).map(nameOf).join(", ");
		const text = names === "" ? main : (hidden.length > 0 ? "Not " : "") + names;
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
		const { main, hidden } = splitHidden(current);
		let isHiding = hidden.length > 0;
		const chosen = new Set(exactValues(main) ?? hidden);
		const known = new Set(values.map(({ value }) => value));
		// A link can ask for a value that this version of the file doesn't have.
		const missing = [...chosen].filter((value) => !known.has(value));
		const options = [...values, ...missing.map((value) => ({ value, count: 0 }))];
		const applyChosen = (): void => {
			const wanted = options.flatMap(({ value }) => (chosen.has(value) ? [value] : []));
			set(isHiding ? joinHidden("", wanted) : exactFilter(wanted));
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

export function createFilter(
	column: Column,
	apply: Apply,
	/** Asks for values to suggest, other than some. The answer goes to the filter's suggest. */
	ask: (words: string, without: Array<string>) => void,
): Filter {
	return column.values
		? choiceFilter(column, column.values, apply)
		: typedFilter(column, apply, ask);
}
