import { isLink } from "../data/links.ts";
import { splitMatches } from "../data/search.ts";

type Attributes = Record<string, string | number | boolean | undefined>;

const MAX_BEFORE_MATCH = 30;
const KEPT_BEFORE_MATCH = 16;
const EMAIL = /^[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/iu;

/**
 * Turns a value from a file into text, or a link when it is a web or email address, and marks the
 * words that were searched for. Where there is only room for one line, what comes before the first of
 * them is cut short, so that it can be seen.
 */
export function linked(
	text: string,
	search = "",
	isOneLine = false,
): DocumentFragment | HTMLElement {
	const [start = "", ...rest] = splitMatches(text, search);
	const isCut = isOneLine && rest.length > 0 && start.length > MAX_BEFORE_MATCH;
	const parts = [
		isCut ? `…${start.slice(-KEPT_BEFORE_MATCH)}` : start,
		...rest.map((part, index) => (index % 2 === 0 ? h("mark", {}, part) : part)),
	];
	if (EMAIL.test(text)) {
		return h("a", { href: `mailto:${text}` }, ...parts);
	}
	if (isLink(text)) {
		const attributes = { href: text, target: "_blank", rel: "noopener noreferrer nofollow" };
		return h("a", attributes, ...parts);
	}
	const fragment = document.createDocumentFragment();
	fragment.append(...parts);
	return fragment;
}

/** Makes an element. Text is always set as text, never as HTML. */
export function h<Tag extends keyof HTMLElementTagNameMap>(
	tag: Tag,
	attributes: Attributes = {},
	...children: Array<Node | string>
): HTMLElementTagNameMap[Tag] {
	const element = document.createElement(tag);
	for (const [name, value] of Object.entries(attributes)) {
		if (value !== undefined && value !== false) {
			element.setAttribute(name, value === true ? "" : String(value));
		}
	}
	element.append(...children);
	return element;
}

const count = new Intl.NumberFormat();

export function formatNumber(value: number): string {
	return count.format(value);
}

export function formatCount(value: number, singular: string, plural = `${singular}s`): string {
	return `${count.format(value)} ${value === 1 ? singular : plural}`;
}

const percent = new Intl.NumberFormat(undefined, { style: "percent" });
const smallPercent = new Intl.NumberFormat(undefined, {
	style: "percent",
	maximumFractionDigits: 1,
});

/** A percentage that says 0% only for none, and 100% only for all. */
export function formatShare(part: number, whole: number): string {
	const share = whole === 0 ? 0 : part / whole;
	if (share > 0 && share < 0.001) {
		return `<${smallPercent.format(0.001)}`;
	}
	if (share > 0.99 && share < 1) {
		return `>${percent.format(0.99)}`;
	}
	return (share < 0.0095 ? smallPercent : percent).format(share);
}

export function formatBytes(bytes: number): string {
	if (bytes < 1000) {
		return formatCount(bytes, "byte");
	}
	const [size, unit] = bytes < 1_000_000 ? [bytes / 1000, "KB"] : [bytes / 1_000_000, "MB"];
	return `${size.toFixed(size < 10 ? 1 : 0)} ${unit}`;
}

/** A change in size, always with its sign. */
export function formatSizeChange(bytes: number): string {
	const sign = bytes < 0 ? "−" : "+";
	return bytes === 0 ? "same size" : `${sign}${formatBytes(Math.abs(bytes))}`;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

export function formatDate(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : dateTime.format(date);
}

/** Leaves out the year when it is this one. */
export function formatShortDate(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	return new Intl.DateTimeFormat(undefined, {
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	}).format(date);
}

/** The day something happened, such as Yesterday or Wednesday 23 December. */
export function formatDay(iso: string, isShort = false): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	const now = new Date();
	const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	if (date.toDateString() === now.toDateString()) {
		return "Today";
	}
	if (date.toDateString() === yesterday.toDateString()) {
		return "Yesterday";
	}
	return new Intl.DateTimeFormat(undefined, {
		year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
		month: isShort ? "short" : "long",
		day: "numeric",
		weekday: isShort ? undefined : "long",
	}).format(date);
}

export function formatTime(date: Date): string {
	return time.format(date);
}

/** Marks up some words that give a date and time, so that software can read them too. */
export function timeTag(iso: string, words: string): Node | string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? words : h("time", { datetime: date.toISOString() }, words);
}

/** The same for words that only give the day, which is the one it was where the reader is. */
export function dayTag(iso: string, words: string): Node | string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return words;
	}
	const year = String(date.getFullYear()).padStart(4, "0");
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return h("time", { datetime: `${year}-${month}-${day}` }, words);
}
