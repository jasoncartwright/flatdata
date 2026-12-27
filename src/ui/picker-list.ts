/** A list to choose one thing from: a file, a version or a branch. It can be searched. */
import type { ChangeKind } from "../data/compare.ts";
import { dayTag, formatNumber, formatTime, h, timeTag } from "./dom.ts";
import { listMessage } from "./messages.ts";

export interface Option {
	id: string;
	label: string;
	/** Shown at the far end of the line. */
	detail?: string;
	/** When it is from. For versions, the label gives the time of this and the heading gives the day. */
	date?: string;
	/** Goes over the first of the options that share it. */
	heading?: string;
	/** Goes on a line of its own, underneath. */
	message?: string;
	/** Says everything about it, for searching, for pointing at and for screen readers. */
	words?: string;
	/** Sets apart the options that go before the list itself. */
	isShortcut?: boolean;
	/** For versions: which one it is and the one before, so that what changed can be described. */
	version?: string;
	previous?: string;
	/** Finds the ID to choose, when that takes a while. There may turn out not to be one. */
	find?: () => Promise<string | undefined>;
}

export interface Page {
	options: Array<Option>;
	/** Loads the next page, when there is one. */
	more?: () => Promise<Page>;
	/** Shown under the list, such as a warning that it is incomplete. */
	note?: string;
}

/** What a version changed. */
export interface Note {
	/** All of it, in words. */
	text: string;
	counts?: Record<ChangeKind, number>;
	/** What the counts leave out. */
	rest: string;
}

/** Says what each version changed, once it is in sight. */
export interface Notes {
	describe: (id: string, previous: string) => Promise<Note>;
	/** Whether to go ahead without being asked. */
	isAutomatic: () => boolean;
	askLabel: () => string;
}

export interface ListSettings {
	/** Says what the list holds. */
	name: string;
	/** Shows the name over the list, with the search box behind a button. */
	isTitled?: boolean;
	currentId: string | undefined;
	searchLabel: string;
	/** Says that a search can go on to what hasn't been loaded. */
	moreLabel: string;
	notes?: Notes;
	load: () => Promise<Page>;
	choose: (id: string) => void;
}

export interface List {
	element: HTMLElement;
	open: () => void;
	close: () => void;
}

const MAX_SHOWN = 1000;
const NOTES_AT_ONCE = 3;
const MAX_FAILURES = 3;
const SIGNS: ReadonlyArray<[kind: ChangeKind, sign: string]> = [
	["added", "+"],
	["removed", "−"],
	["changed", "~"],
];
let listCount = 0;

function plainNote(text: string): Note {
	return { text, rest: text };
}

function noteParts({ counts, rest }: Note): Array<HTMLElement> {
	const chips = SIGNS.flatMap(([kind, sign]) => {
		const count = counts?.[kind] ?? 0;
		return count === 0
			? []
			: [h("span", { class: `count is-${kind}` }, sign + formatNumber(count))];
	});
	return [...chips, h("span", { class: "note-rest" }, rest)];
}

export function createList(settings: ListSettings, site: string, closePicker: () => void): List {
	const { name, isTitled = false, searchLabel, notes } = settings;
	listCount += 1;
	const listId = `picker-${String(listCount)}`;
	const input = h("input", {
		type: "text",
		role: "combobox",
		"aria-expanded": "true",
		"aria-controls": listId,
		"aria-autocomplete": "list",
		"aria-label": searchLabel,
		placeholder: searchLabel,
		autocomplete: "off",
		spellcheck: "false",
	});
	const searchButton = h("button", {
		type: "button",
		class: "search-button",
		"aria-label": searchLabel,
		title: searchLabel,
	});
	const title = h("div", { class: "picker-title" }, h("strong", {}, name), searchButton);
	const list = h("ul", { role: "listbox", id: listId, "aria-label": name, tabindex: "-1" });
	// Room for the longest, so that what follows lines up. Some places write 10:58 PM.
	const late = new Date(2020, 0, 1, 22, 58);
	list.classList.toggle("has-long-times", formatTime(late).length > 5);
	const status = h("p", { class: "picker-status", role: "status" });
	const moreButton = h("button", { type: "button", class: "button" });
	moreButton.hidden = true;
	const askButton = h("button", { type: "button", class: "button picker-ask" });
	askButton.hidden = true;
	const scroller = h("div", { class: "picker-scroll" }, list, moreButton);
	const element = h("div", { class: "picker-list" }, title, input, scroller, status, askButton);
	element.hidden = true;

	let options: Array<Option> = [];
	let shown: Array<Option> = [];
	let items: Array<HTMLElement> = [];
	let active = 0;
	let note = "";
	let failure = "";
	let next: Page["more"] = settings.load;
	let isLoading = false;
	let isOpen = false;

	const noteTexts = new Map<string, Note>();
	const inSight = new Set<Element>();
	let isAsked = false;
	let notesRunning = 0;
	let failures = 0;
	const failed = new Set<string>();

	const labelItem = (item: HTMLElement, { label, detail, words, version }: Option): void => {
		const known = version === undefined ? undefined : noteTexts.get(version)?.text;
		if (words !== undefined) {
			const all = [words, ...(detail ? [detail] : []), ...(known ? [known] : [])].join(", ");
			item.setAttribute("aria-label", all);
			item.title = all;
		} else {
			item.title = label;
		}
	};
	const setNote = (version: string, text: Note): void => {
		noteTexts.set(version, text);
		for (const [index, option] of shown.entries()) {
			const item = items[index];
			if (item && option.version === version) {
				item.querySelector(".option-note")?.replaceChildren(...noteParts(text));
				labelItem(item, option);
			}
		}
	};
	/** Fills in the notes on screen, a few at a time. */
	const fillNotes = (): void => {
		if (!notes || !isOpen || !(isAsked || notes.isAutomatic())) {
			return;
		}
		for (const [index, { version, previous }] of shown.entries()) {
			const item = items[index];
			if (notesRunning >= NOTES_AT_ONCE || failures >= MAX_FAILURES) {
				return;
			}
			const isWanted = item !== undefined && inSight.has(item);
			if (isWanted && version !== undefined && previous !== undefined && !noteTexts.has(version)) {
				notesRunning += 1;
				setNote(version, plainNote("…"));
				notes
					.describe(version, previous)
					.then(
						(text) => {
							failures = 0;
							setNote(version, text);
						},
						() => {
							failures += 1;
							failed.add(version);
							setNote(version, plainNote("Couldn't check what changed"));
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

	const mark = (index: number): void => {
		active = Math.max(0, Math.min(index, shown.length - 1));
		for (const [position, item] of items.entries()) {
			item.classList.toggle("is-active", position === active);
		}
		for (const control of [input, list]) {
			control.setAttribute("aria-activedescendant", items[active]?.id ?? "");
		}
	};
	const setActive = (index: number): void => {
		mark(index);
		if (active === 0) {
			// Shows the heading over the first one too.
			scroller.scrollTop = 0;
		} else {
			items[active]?.scrollIntoView({ block: "nearest" });
		}
	};

	const isCurrent = ({ id, version }: Option): boolean =>
		id === settings.currentId || (version !== undefined && version === settings.currentId);

	const drawOption = (option: Option, index: number, isSelected: boolean): HTMLElement => {
		const { label, date, detail, message, version, isShortcut } = option;
		const kinds = [isShortcut && "is-shortcut", version !== undefined && "is-version"];
		const known = version === undefined ? undefined : noteTexts.get(version);
		const item = h(
			"li",
			{
				role: "option",
				id: `${listId}-${String(index)}`,
				class: kinds.filter(Boolean).join(" ") || undefined,
				"aria-selected": isSelected ? "true" : "false",
			},
			h("span", { class: "option-label" }, date === undefined ? label : timeTag(date, label)),
			...(version === undefined
				? []
				: [h("span", { class: "option-note" }, ...(known ? noteParts(known) : []))]),
			...(detail ? [h("span", { class: "option-detail" }, detail)] : []),
			...(message ? [h("span", { class: "option-message" }, message)] : []),
		);
		labelItem(item, option);
		return item;
	};

	const draw = (): void => {
		const words = input.value.toLowerCase().split(/\s+/u).filter(Boolean);
		const isSearching = words.length > 0;
		const matches = options.filter((option) => {
			const { id, label, detail = "", words: all = "", version, isShortcut } = option;
			const known = version === undefined ? "" : (noteTexts.get(version)?.text ?? "");
			const text = `${label} ${detail} ${all} ${id} ${known}`.toLowerCase();
			return !(isSearching && isShortcut) && words.every((word) => text.includes(word));
		});
		shown = matches.slice(0, MAX_SHOWN);
		const selected = shown.findIndex(isCurrent);
		items = shown.map((option, index) => drawOption(option, index, index === selected));
		list.replaceChildren(
			...items.flatMap((item, index) => {
				const { heading, date } = shown[index] ?? {};
				return heading === undefined || heading === shown[index - 1]?.heading
					? [item]
					: [
							h(
								"li",
								{ role: "presentation", class: "option-heading" },
								date === undefined ? heading : dayTag(date, heading),
							),
							item,
						];
			}),
		);
		watcher.disconnect();
		inSight.clear();
		if (notes) {
			for (const item of items) {
				watcher.observe(item);
			}
			askButton.hidden =
				isAsked || notes.isAutomatic() || !shown.some(({ previous }) => previous !== undefined);
			askButton.textContent = notes.askLabel();
		}
		moreButton.hidden = next === undefined || isLoading;
		if (failure === "") {
			moreButton.textContent = isSearching ? settings.moreLabel : "Load more";
		} else {
			moreButton.textContent = "Try again";
		}
		if (isLoading) {
			status.textContent = "Loading…";
		} else if (failure !== "") {
			status.textContent = failure;
		} else if (matches.length > shown.length) {
			status.textContent = `Showing the first ${formatNumber(MAX_SHOWN)}. Search to narrow them down.`;
		} else {
			status.textContent = shown.length === 0 && options.length > 0 ? "Nothing matches." : note;
		}
		// Shortcuts would be out of sight if this went straight to a version further down.
		const isFarDown = shown[0]?.isShortcut && !shown[selected]?.isShortcut;
		mark(isSearching || isFarDown ? 0 : selected);
	};

	const loadNext = async (): Promise<void> => {
		if (!next || isLoading) {
			return;
		}
		const isFirst = options.length === 0;
		isLoading = true;
		failure = "";
		const { scrollTop } = scroller;
		const position = active;
		draw();
		try {
			const page = await next();
			// The last one so far can only be described now that the one before it is known.
			const last = options.at(-1);
			if (last && last.previous === undefined) {
				last.previous = page.options[0]?.version;
			}
			options = [...options, ...page.options];
			note = page.note ?? "";
			next = page.more;
			const oldest = options.at(-1)?.version;
			if (oldest !== undefined && !next) {
				noteTexts.set(oldest, plainNote("First version"));
			}
		} catch (error) {
			const { title: problem, text } = listMessage(error, site);
			failure = `${problem}. ${text}`;
		}
		isLoading = false;
		draw();
		if (isFirst) {
			setActive(active);
		} else {
			mark(position);
			scroller.scrollTop = scrollTop;
		}
	};
	/** Loads more on reaching the end, unless a search would run through everything there is. */
	const endWatcher = new IntersectionObserver((entries) => {
		if (entries.some(({ isIntersecting }) => isIntersecting) && !input.value && failure === "") {
			void loadNext();
		}
	});
	endWatcher.observe(moreButton);

	const setSearching = (isSearching: boolean): void => {
		title.hidden = isSearching || !isTitled;
		input.hidden = !isSearching && isTitled;
		list.tabIndex = input.hidden ? 0 : -1;
	};
	const close = (): void => {
		isOpen = false;
		element.hidden = true;
	};
	const open = (): void => {
		isOpen = true;
		element.hidden = false;
		input.value = "";
		setSearching(false);
		// Sites that were busy may answer now.
		for (const version of failed) {
			noteTexts.delete(version);
		}
		failed.clear();
		failures = 0;
		draw();
		setActive(active);
		(isTitled ? list : input).focus();
		if (options.length === 0) {
			void loadNext();
		}
	};
	const choose = (id: string): void => {
		closePicker();
		settings.choose(id);
	};
	const chooseAt = async (index: number): Promise<void> => {
		const option = shown[index];
		if (!option?.find) {
			if (option) {
				choose(option.id);
			}
			return;
		}
		status.textContent = "Finding that version…";
		try {
			const id = await option.find();
			if (id !== undefined && isOpen) {
				choose(id);
			} else {
				status.textContent = "There was no version of this file then.";
			}
		} catch (error) {
			const { title: problem, text } = listMessage(error, site);
			status.textContent = `${problem}. ${text}`;
		}
	};

	input.addEventListener("input", () => {
		draw();
		setActive(active);
	});
	searchButton.addEventListener("click", () => {
		setSearching(true);
		input.focus();
	});
	askButton.addEventListener("click", () => {
		isAsked = true;
		askButton.hidden = true;
		fillNotes();
		(input.hidden ? list : input).focus();
	});
	moreButton.addEventListener("click", () => {
		void loadNext();
		(input.hidden ? list : input).focus();
	});
	const onKey = (event: KeyboardEvent): void => {
		const { key, ctrlKey, metaKey, altKey } = event;
		if (key === "ArrowDown" || key === "ArrowUp") {
			event.preventDefault();
			setActive(active + (key === "ArrowDown" ? 1 : -1));
		} else if (key === "Enter") {
			event.preventDefault();
			void chooseAt(active);
		} else if (input.hidden && /^\S$/u.test(key) && !ctrlKey && !metaKey && !altKey) {
			// Typing starts a search. The box has the focus in time to receive this character.
			setSearching(true);
			input.focus();
		}
	};
	input.addEventListener("keydown", onKey);
	list.addEventListener("keydown", onKey);
	const indexOf = ({ target }: Event): number => {
		const item = target instanceof Element ? target.closest<HTMLElement>("[role=option]") : null;
		return item ? items.indexOf(item) : -1;
	};
	list.addEventListener("pointermove", (event) => {
		const index = indexOf(event);
		if (index !== -1 && index !== active) {
			mark(index);
		}
	});
	list.addEventListener("click", (event) => {
		const index = indexOf(event);
		if (index !== -1) {
			void chooseAt(index);
		}
	});
	return { element, open, close };
}
