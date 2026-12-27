/** What the version and compare menus list: a file's versions, grouped by day. */
import type { Place, Version } from "../sources/source.ts";
import { PREVIOUS } from "../view.ts";
import { formatDate, formatDay, formatShortDate, formatSizeChange, formatTime } from "./dom.ts";
import type { Option, Page } from "./picker-list.ts";
import { versionListsOf } from "./version-lists.ts";

type Load = () => Promise<Page>;

const DATE_WORDS =
	/\b(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:utc|gmt|am|pm|t|z)\b/gu;

/** What a message says, apart from any dates and numbers in it. */
function gist(message: string): string {
	return message
		.toLowerCase()
		.replaceAll(/\d+/gu, " ")
		.replaceAll(DATE_WORDS, " ")
		.replaceAll(/[^\p{L}]+/gu, " ")
		.trim();
}

/**
 * Scheduled jobs give every version the same message, often with the date in it. That says nothing
 * the list doesn't, so this finds the messages worth showing.
 */
export function findTelling(messages: Array<string>): Set<string> {
	const gists = messages.map(gist);
	const counts = new Map<string, number>();
	for (const text of gists) {
		counts.set(text, (counts.get(text) ?? 0) + 1);
	}
	return new Set(
		messages.filter((_message, index) => {
			const text = gists[index] ?? "";
			return text !== "" && counts.get(text) === 1;
		}),
	);
}

function toOptions(versions: Array<Version>, before: Array<Version>): Array<Option> {
	const telling = findTelling([...before, ...versions].map(({ message }) => message));
	return versions.map(({ id, date, message, sizeChange }, index) => ({
		id,
		version: id,
		date,
		previous: versions[index + 1]?.id,
		label: Number.isNaN(Date.parse(date)) ? id.slice(0, 7) : formatTime(new Date(date)),
		heading: formatDay(date),
		message: telling.has(message) ? message : undefined,
		words: [
			formatDate(date),
			message,
			...(sizeChange === undefined ? [] : [formatSizeChange(sizeChange)]),
		].join(", "),
	}));
}

/** Loads the versions of a file a page at a time, with changes made to the options on each. */
function loader(
	place: Place,
	adapt: (
		options: Array<Option>,
		versions: Array<Version>,
		hasMore: boolean,
	) => Array<Option> | Promise<Array<Option>>,
	adaptFirst = adapt,
): Load | undefined {
	const lists = versionListsOf(place);
	if (!lists) {
		return undefined;
	}
	const load = async (page: number, before: Array<Version>): Promise<Page> => {
		const { versions, hasMore } = await lists.read(page);
		const options = toOptions(versions, before);
		return {
			options: await (page === 1 ? adaptFirst : adapt)(options, versions, hasMore),
			more: hasMore ? async () => await load(page + 1, [...before, ...versions]) : undefined,
		};
	};
	return async () => await load(1, []);
}

/** For choosing a version. The first stands for whichever is latest, now or later. */
export function versionLoader(place: Place): Load | undefined {
	return loader(
		place,
		(options) => options,
		([first, ...rest]) => (first ? [{ ...first, id: "", detail: "Latest" }, ...rest] : []),
	);
}

const SPANS = [
	{ name: "A week", days: 7, months: 0 },
	{ name: "A month", days: 0, months: 1 },
	{ name: "A year", days: 0, months: 12 },
];

function goBack(from: Date, days: number, months: number): Date {
	const date = new Date(from);
	const day = date.getDate();
	date.setMonth(date.getMonth() - months);
	if (date.getDate() !== day) {
		// The month was too short, which spills into the next one.
		date.setDate(0);
	}
	date.setDate(date.getDate() - days);
	return date;
}

/** Shortcuts to how things were a while before the version being shown. */
export function spanOptions(
	{ findVersionAt }: Pick<Place, "findVersionAt">,
	{ from, isLatest, shownId }: { from: Date; isLatest: boolean; shownId: string },
	versions: Array<Version>,
	hasMore: boolean,
): Array<Option> {
	const used = new Set([shownId]);
	return SPANS.flatMap(({ name, days, months }): Array<Option> => {
		const date = goBack(from, days, months);
		const label = `${name} ${isLatest ? "ago" : "earlier"}`;
		const found = versions.find((version) => new Date(version.date) <= date);
		if (found) {
			const isNew = !used.has(found.id);
			used.add(found.id);
			return isNew
				? [{ id: found.id, label, detail: formatShortDate(found.date), isShortcut: true }]
				: [];
		}
		if (!hasMore || !findVersionAt) {
			return [];
		}
		const iso = date.toISOString().replace(/\.\d+Z$/u, "Z");
		return [
			{
				id: iso,
				label,
				detail: formatDay(iso, true),
				isShortcut: true,
				find: async () => (await findVersionAt(iso))?.id,
			},
		];
	});
}

function leaveOut(options: Array<Option>, id?: string): Array<Option> {
	return options.filter(({ version }) => version === undefined || version !== id);
}

/** For choosing what to compare a version with. That version itself is left out. */
export function comparisonLoader(place: Place, version?: string): Load | undefined {
	return loader(
		place,
		(options) => leaveOut(options, version),
		async (options, versions, hasMore) => {
			const at = version === undefined ? 0 : versions.findIndex(({ id }) => id === version);
			// One from further back was already looked up to show the page.
			const { current: shown, previous } =
				at === -1
					? ((await place.findVersion?.(version)) ?? {})
					: { current: versions[at], previous: versions[at + 1] };
			if (!shown) {
				return options;
			}
			const isLatest = version === undefined;
			const from = isLatest ? new Date() : new Date(shown.date);
			const last: Array<Option> = previous
				? [
						{
							id: PREVIOUS,
							label: "Previous version",
							detail: formatShortDate(previous.date),
							isShortcut: true,
						},
					]
				: [];
			const spans = spanOptions(place, { from, isLatest, shownId: shown.id }, versions, hasMore);
			return [...last, ...spans, ...leaveOut(options, shown.id)];
		},
	);
}
