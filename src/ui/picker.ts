/** A button that opens a searchable list, used for choosing a file or a version. */
import { h } from "./dom.ts";
import { listMessage } from "./messages.ts";
import { PREVIOUS } from "../view.ts";

export interface Option {
	id: string;
	label: string;
	detail: string;
	/** The version before this one, so that what changed can be described. */
	previous?: string;
}

export interface Page {
	options: Array<Option>;
	/** Loads the next page, when there is one. */
	more?: () => Promise<Page>;
	/** Shown under the list, such as a warning that it is incomplete. */
	note?: string;
}

/** Says what each version changed, once it is in sight. */
export interface Notes {
	describe: (id: string, previous: string) => Promise<string>;
	/** Whether to go ahead without being asked. */
	isAutomatic: () => boolean;
	askLabel: () => string;
}

export interface PickerSettings {
	/** Named in messages when the list can't be loaded. */
	site: string;
	name: string;
	/** What is chosen now, shown on the button. */
	current: string;
	currentId: string | undefined;
	searchLabel: string;
	moreLabel?: string;
	notes?: Notes;
	load: () => Promise<Page>;
	choose: (id: string) => void;
}

const MAX_SHOWN = 1000;
const NOTES_AT_ONCE = 3;
const MAX_FAILURES = 3;
let pickerCount = 0;

export function createPicker(settings: PickerSettings): HTMLElement {
	pickerCount += 1;
	const listId = `picker-${String(pickerCount)}`;
	const button = h(
		"button",
		{
			type: "button",
			class: "picker-button",
			"aria-haspopup": "listbox",
			"aria-expanded": "false",
		},
		h("span", { class: "picker-name" }, settings.name),
		h("span", { class: "picker-current" }, settings.current),
	);
	const input = h("input", {
		type: "text",
		role: "combobox",
		"aria-expanded": "true",
		"aria-controls": listId,
		"aria-autocomplete": "list",
		"aria-label": settings.searchLabel,
		placeholder: settings.searchLabel,
		autocomplete: "off",
		spellcheck: "false",
	});
	const list = h("ul", { role: "listbox", id: listId, "aria-label": settings.name });
	const status = h("p", { class: "picker-status", role: "status" });
	const moreButton = h(
		"button",
		{ type: "button", class: "button" },
		settings.moreLabel ?? "Load more",
	);
	moreButton.hidden = true;
	const askButton = h("button", { type: "button", class: "button" });
	askButton.hidden = true;
	const panel = h("div", { class: "picker-panel" }, input, list, status, askButton, moreButton);
	panel.hidden = true;
	const root = h("div", { class: "picker" }, button, panel);

	let options: Array<Option> = [];
	let shown: Array<Option> = [];
	let active = 0;
	let note = "";
	let next: Page["more"] = settings.load;
	let isLoading = false;

	const { notes } = settings;
	const noteTexts = new Map<string, string>();
	const inSight = new Set<Element>();
	let isAsked = false;
	let notesRunning = 0;
	let failures = 0;
	const failed = new Set<string>();
	const setNote = (id: string, text: string): void => {
		noteTexts.set(id, text);
		const item = list.children[shown.findIndex((option) => option.id === id)];
		item?.querySelector(".option-note")?.replaceChildren(text);
	};
	/** Fills in the notes on screen, a few at a time. */
	const fillNotes = (): void => {
		if (!notes || panel.hidden || !(isAsked || notes.isAutomatic())) {
			return;
		}
		for (const [index, { id, previous }] of shown.entries()) {
			const item = list.children[index];
			if (notesRunning >= NOTES_AT_ONCE || failures >= MAX_FAILURES) {
				return;
			}
			if (previous !== undefined && item && inSight.has(item) && !noteTexts.has(id)) {
				notesRunning += 1;
				setNote(id, "…");
				notes
					.describe(id, previous)
					.then(
						(text) => {
							failures = 0;
							setNote(id, text);
						},
						() => {
							failures += 1;
							failed.add(id);
							setNote(id, "Couldn't check what changed");
						},
					)
					.finally(() => {
						notesRunning -= 1;
						fillNotes();
					});
			}
		}
	};
	const watcher = new IntersectionObserver((entries) => {
		for (const { target, isIntersecting } of entries) {
			if (isIntersecting) {
				inSight.add(target);
			} else {
				inSight.delete(target);
			}
		}
		fillNotes();
	});
	askButton.addEventListener("click", () => {
		isAsked = true;
		askButton.hidden = true;
		fillNotes();
		input.focus();
	});

	const setActive = (index: number): void => {
		active = Math.max(0, Math.min(index, shown.length - 1));
		for (const [position, item] of [...list.children].entries()) {
			item.classList.toggle("is-active", position === active);
		}
		const item = list.children[active];
		if (item) {
			input.setAttribute("aria-activedescendant", item.id);
			item.scrollIntoView({ block: "nearest" });
		} else {
			input.removeAttribute("aria-activedescendant");
		}
	};

	const draw = (): void => {
		const words = input.value.toLowerCase().split(/\s+/u).filter(Boolean);
		const matches = options.filter(({ id, label, detail }) => {
			const text = `${label} ${detail} ${id}`.toLowerCase();
			return words.every((word) => text.includes(word));
		});
		shown = matches.slice(0, MAX_SHOWN);
		list.replaceChildren(
			...shown.map((option, index) =>
				h(
					"li",
					{
						role: "option",
						id: `${listId}-${String(index)}`,
						"aria-selected": option.id === settings.currentId ? "true" : "false",
					},
					h("span", { class: "option-label" }, option.label),
					h("span", { class: "option-detail" }, option.detail),
					...(notes && option.id !== "" && option.id !== PREVIOUS
						? [h("span", { class: "option-note" }, noteTexts.get(option.id) ?? "")]
						: []),
				),
			),
		);
		watcher.disconnect();
		inSight.clear();
		if (notes) {
			for (const item of list.children) {
				watcher.observe(item);
			}
			askButton.hidden = isAsked || notes.isAutomatic() || shown.length === 0;
			askButton.textContent = notes.askLabel();
		}
		moreButton.hidden = next === undefined || isLoading;
		if (isLoading) {
			status.textContent = "Loading…";
		} else if (matches.length > shown.length) {
			status.textContent = `Showing the first ${new Intl.NumberFormat().format(MAX_SHOWN)}. Type to narrow them down.`;
		} else {
			status.textContent = shown.length === 0 && options.length > 0 ? "Nothing matches." : note;
		}
		setActive(0);
	};

	const loadNext = async (): Promise<void> => {
		if (!next || isLoading) {
			return;
		}
		isLoading = true;
		draw();
		let failure: string | undefined;
		try {
			const page = await next();
			// The last one so far can only be described now that the one before it is known.
			const [first] = page.options;
			const last = options.at(-1);
			if (last && last.previous === undefined) {
				last.previous = first?.id;
			}
			options = [...options, ...page.options];
			note = page.note ?? "";
			next = page.more;
			const oldest = options.at(-1);
			if (oldest && !next) {
				noteTexts.set(oldest.id, "First version");
			}
		} catch (error) {
			const { title, text } = listMessage(error, settings.site);
			failure = `${title}. ${text}`;
		}
		isLoading = false;
		const position = active;
		draw();
		setActive(position);
		if (failure !== undefined) {
			status.textContent = failure;
		}
	};

	const close = (): void => {
		panel.hidden = true;
		button.setAttribute("aria-expanded", "false");
	};
	const open = (): void => {
		panel.hidden = false;
		button.setAttribute("aria-expanded", "true");
		input.value = "";
		// Sites that were busy may answer now.
		for (const id of failed) {
			noteTexts.delete(id);
		}
		failed.clear();
		failures = 0;
		draw();
		input.focus();
		if (options.length === 0) {
			void loadNext();
		}
	};
	const chooseAt = (index: number): void => {
		const option = shown[index];
		if (option) {
			close();
			settings.choose(option.id);
		}
	};

	button.addEventListener("click", () => {
		if (panel.hidden) {
			open();
		} else {
			close();
		}
	});
	input.addEventListener("input", draw);
	moreButton.addEventListener("click", () => {
		void loadNext();
		input.focus();
	});
	list.addEventListener("click", (event) => {
		const item = event.target instanceof Element ? event.target.closest("li") : null;
		if (item) {
			chooseAt([...list.children].indexOf(item));
		}
	});
	root.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !panel.hidden) {
			close();
			button.focus();
		} else if (event.target === input && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			event.preventDefault();
			setActive(active + (event.key === "ArrowDown" ? 1 : -1));
		} else if (event.target === input && event.key === "Enter") {
			event.preventDefault();
			chooseAt(active);
		}
	});
	root.addEventListener("focusout", (event) => {
		const isLeaving = event.relatedTarget instanceof Node && !root.contains(event.relatedTarget);
		if (isLeaving) {
			close();
		}
	});
	// Clicking somewhere that can't take focus gives no focusout target to check.
	const onPointer = (event: PointerEvent): void => {
		if (!root.isConnected) {
			document.removeEventListener("pointerdown", onPointer);
		} else if (event.target instanceof Node && !root.contains(event.target)) {
			close();
		}
	};
	document.addEventListener("pointerdown", onPointer);
	return root;
}
