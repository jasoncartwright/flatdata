type Attributes = Record<string, string | number | boolean | undefined>;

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

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

export function formatDate(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : dateTime.format(date);
}

export function formatTime(date: Date): string {
	return time.format(date);
}
