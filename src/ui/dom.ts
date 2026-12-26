type Attributes = Record<string, string | number | boolean | undefined>;

const LINK = /^https?:\/\/\S+$/iu;
const EMAIL = /^[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/iu;

/** Turns a value from a file into text, or a link when it is a web or email address. */
export function linked(text: string): Node {
	if (EMAIL.test(text)) {
		return h("a", { href: `mailto:${text}` }, text);
	}
	return LINK.test(text)
		? h("a", { href: text, target: "_blank", rel: "noopener noreferrer nofollow" }, text)
		: document.createTextNode(text);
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

export function formatTime(date: Date): string {
	return time.format(date);
}
