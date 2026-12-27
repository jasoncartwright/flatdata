/** What a filter offers while someone types in it: to show or hide the values that match. */
import type { Suggestions } from "../data/columns.ts";
import { formatCount, formatNumber, h } from "./dom.ts";
import { openMenu } from "./menu.ts";
import type { Menu } from "./menu.ts";

export interface Choices {
	showOnly: (value: string) => void;
	hide: (value: string) => void;
	hideContaining: () => void;
}

export interface Suggester {
	/** Asks for suggestions for what has been typed, or closes them if that is nothing. */
	ask: () => void;
	show: (words: string, suggestions: Suggestions, choices: Choices) => void;
}

let lastId = 0;

/** What to look for, without the marks that a filter can start with. */
function wordsIn(typed: string): string {
	return typed.trim().replace(/^!?=?\s*/u, "");
}

function line(): HTMLElement {
	return h("hr", { role: "presentation" });
}

export function createSuggester(
	input: HTMLInputElement,
	request: (words: string) => void,
): Suggester {
	let menu: Menu | undefined;
	let options: Array<HTMLElement> = [];
	let active = -1;
	input.setAttribute("role", "combobox");
	input.setAttribute("aria-autocomplete", "list");
	input.setAttribute("aria-expanded", "false");

	const activate = (index: number): void => {
		active = index;
		for (const [position, option] of options.entries()) {
			option.setAttribute("aria-selected", String(position === index));
		}
		const option = options[index];
		if (option) {
			input.setAttribute("aria-activedescendant", option.id);
			option.scrollIntoView({ block: "nearest" });
		} else {
			input.removeAttribute("aria-activedescendant");
		}
	};
	const close = (): void => {
		menu?.close();
	};
	const ask = (): void => {
		const words = wordsIn(input.value);
		if (words === "") {
			close();
		} else if (document.activeElement === input) {
			request(words);
		}
	};

	input.addEventListener("click", () => {
		if (!menu) {
			ask();
		}
	});
	input.addEventListener("blur", close);
	input.addEventListener("keydown", (event) => {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (step !== undefined && menu) {
			event.preventDefault();
			// Going past either end comes back to the box, then goes round.
			const { length } = options;
			activate(((active + 1 + step + length + 1) % (length + 1)) - 1);
		} else if (step === 1) {
			event.preventDefault();
			ask();
		} else if (event.key === "Enter" && menu) {
			if (options[active]) {
				event.preventDefault();
				options[active].click();
			} else {
				close();
			}
		}
	});

	return {
		ask,
		show: (words, { values, more }, choices) => {
			close();
			// Someone may have typed more, or left, since asking.
			const isWanted = document.activeElement === input && wordsIn(input.value) === words;
			if (!isWanted || values.length === 0) {
				return;
			}
			const id = `suggestions-${String((lastId += 1))}`;
			const option = (
				verb: string,
				what: Node | string,
				choose: () => void,
				count?: number,
			): HTMLElement => {
				const item = h(
					"div",
					{ class: "menu-item", role: "option", "aria-selected": "false" },
					h("span", { class: "menu-value" }, `${verb} `, what),
					...(count === undefined ? [] : [h("span", { class: "menu-count" }, formatNumber(count))]),
				);
				item.addEventListener("click", () => {
					close();
					choose();
				});
				return item;
			};
			const content = [
				...values.flatMap(({ value, count }) => [
					option(
						"Only show",
						h("strong", {}, value),
						() => {
							choices.showOnly(value);
						},
						count,
					),
					option("Hide", h("strong", {}, value), () => {
						choices.hide(value);
					}),
					line(),
				]),
				...(more > 0
					? [h("p", { role: "presentation" }, `and ${formatCount(more, "more value")}`), line()]
					: []),
				option("Hide", `anything containing “${words}”`, choices.hideContaining),
			];
			options = content.filter((item) => item.getAttribute("role") === "option");
			for (const [index, item] of options.entries()) {
				item.id = `${id}-${String(index)}`;
			}
			const closed = (): void => {
				menu = undefined;
				options = [];
				activate(-1);
				input.setAttribute("aria-expanded", "false");
				input.removeAttribute("aria-controls");
			};
			menu = openMenu(
				{ role: "listbox", "aria-label": "Suggestions", id },
				content,
				closed,
				input.closest("[popover]") ?? undefined,
			);
			// Keeps the focus in the box, so that someone can go on typing.
			menu.element.addEventListener("mousedown", (event) => {
				event.preventDefault();
			});
			input.setAttribute("aria-expanded", "true");
			input.setAttribute("aria-controls", id);
			menu.place(input.getBoundingClientRect());
		},
	};
}
