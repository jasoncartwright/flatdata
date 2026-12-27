/** How a file changed over time: a summary for each version, and the story of one row. */
import { textOf } from "../data/columns.ts";
import { HistoryError, openHistory } from "../data/history-client.ts";
import type { HistoryClient } from "../data/history-client.ts";
import type { Difference, RowKey, RowState } from "../data/history.ts";
import type { Reading } from "../data/protocol.ts";
import type { Cell } from "../data/tables.ts";
import { checkEach, findNextChange, preferPages } from "../data/trace.ts";
import type { Place, Version } from "../sources/source.ts";
import { PREVIOUS, viewQuery } from "../view.ts";
import type { View } from "../view.ts";
import { formatBytes, formatCount, formatDate, formatNumber, h, linked, timeTag } from "./dom.ts";
import { listMessage, loadMessage } from "./messages.ts";
import { isShowing, showPanel } from "./panel.ts";
import type { Note, Notes } from "./picker-list.ts";
import type { VersionLists } from "./version-lists.ts";

/** Files up to this size have their versions summarised without being asked. */
const MAX_AUTOMATIC = 2 * 1024 * 1024;
const MAX_NAMED = 2;
/** How much to look for at a time before waiting to be asked for more. */
const CHANGES_AT_ONCE = 5;
/** Few enough to check every one. */
const FEW_VERSIONS = 12;
const MOST_VERSIONS_AT_ONCE = 60;
/** For sites where opening a file counts towards the same limit as a list. */
const LIMITED_VERSIONS_AT_ONCE = 12;
/** GitHub allows 60 lists an hour, for everything someone does on the page. */
const LISTS_AT_ONCE = 3;
/** Versions saved wrongly, such as with an error page in place of the data. */
const BROKEN = new Set(["unreadable", "web_page", "stored_elsewhere", "several_files"]);

export interface RowHistoryRequest {
	/** What the row is about, for the heading. */
	title: string;
	key: RowKey;
	/** Follows one value, or the whole row when absent. */
	column?: string;
	/** Returns to the row itself. */
	back: () => void;
}

export interface FileHistory {
	notes: Notes;
	showRow: (request: RowHistoryRequest) => void;
	close: () => void;
}

interface HistorySettings {
	place: Place;
	lists: VersionLists;
	reading: Reading;
	getView: () => View;
	/** The list being shown, for JSON files that hold several. */
	getTab: () => string | undefined;
	/** The size of the file, once it is known. */
	getSize: () => number | undefined;
}

function nameAll(names: Array<string>): string {
	const shown = names.length > MAX_NAMED + 1 ? names.slice(0, MAX_NAMED) : names;
	const more = names.length - shown.length;
	return new Intl.ListFormat(undefined, { type: "conjunction" }).format([
		...shown,
		...(more > 0 ? [`${formatNumber(more)} more`] : []),
	]);
}

/** Such as "1 added, 3 changed in address and phone". */
export function describeDifference({
	counts,
	columns,
	addedColumns,
	removedColumns,
}: Difference): string {
	const { added, removed, changed } = counts;
	const parts: Array<string> = [];
	if (added > 0) {
		parts.push(`${formatNumber(added)} added`);
	}
	if (removed > 0) {
		parts.push(`${formatNumber(removed)} removed`);
	}
	if (changed > 0) {
		parts.push(`${formatNumber(changed)} changed in ${nameAll(columns)}`);
	}
	if (addedColumns.length > 0) {
		parts.push(`new ${addedColumns.length === 1 ? "column" : "columns"} ${nameAll(addedColumns)}`);
	}
	if (removedColumns.length > 0) {
		parts.push(`${formatCount(removedColumns.length, "column")} removed`);
	}
	return parts.length === 0 ? "No rows changed" : parts.join(", ");
}

/** The same, with the counts apart from the rest. */
export function toNote(difference: Difference): Note {
	const { counts, columns, addedColumns, removedColumns } = difference;
	const others = describeDifference({
		counts: { added: 0, removed: 0, changed: 0 },
		columns: [],
		addedColumns,
		removedColumns,
	});
	const hasOthers = addedColumns.length > 0 || removedColumns.length > 0;
	const isSame = counts.added + counts.removed + counts.changed === 0;
	return {
		text: describeDifference(difference),
		counts,
		rest: [...columns, ...(hasOthers || isSame ? [others] : [])].join(", "),
	};
}

interface Snapshot {
	version: Version;
	row: RowState;
}

/** Two versions with the same text here hold the same thing. */
function toState({ row }: Snapshot, column?: string): string {
	if (row.kind !== "found") {
		return row.kind;
	}
	if (column !== undefined) {
		return JSON.stringify([row.cells.has(column), textOf(row.cells.get(column))]);
	}
	const cells = [...row.cells].map(([name, cell]) => [name, textOf(cell)] as const);
	return JSON.stringify(cells.toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

function valueNode(cell: Cell | undefined, isOld = false): Node {
	const text = textOf(cell);
	if (text === "") {
		return h("span", { class: "is-empty" }, "Empty");
	}
	return isOld ? h("del", {}, linked(text)) : linked(text);
}

/** What one column held after a change, and before it. */
function describeCell(
	name: string,
	after: Map<string, Cell>,
	before: Map<string, Cell>,
	isNamed: boolean,
): Array<HTMLElement> {
	const isNew = !before.has(name);
	const isGone = !after.has(name);
	return [
		...(isNamed ? [h("dt", {}, name)] : []),
		h("dd", {}, isGone ? "Column removed" : valueNode(after.get(name))),
		h(
			"dd",
			{ class: "was" },
			...(isNew ? ["New column"] : ["Was ", valueNode(before.get(name), true)]),
		),
	];
}

function describeChange(
	after: RowState,
	before: RowState | undefined,
	column: string | undefined,
): Array<Node | string> {
	if (before === undefined) {
		const text = after.kind === "found" ? "The row was already in" : "The row wasn't in";
		const value =
			after.kind === "found" && column !== undefined && after.cells.has(column)
				? [h("dl", {}, h("dd", {}, valueNode(after.cells.get(column))))]
				: [];
		return [h("p", {}, `${text} the first version of this file.`), ...value];
	}
	if (before.kind === "untraceable") {
		const text = `Before this, the file had no ${before.column} column, so the row can't be followed any further.`;
		return [h("p", {}, text)];
	}
	if (after.kind === "found" && before.kind === "found") {
		const names =
			column === undefined ? new Set([...after.cells.keys(), ...before.cells.keys()]) : [column];
		const changed = [...names].filter(
			(name) =>
				after.cells.has(name) !== before.cells.has(name) ||
				textOf(after.cells.get(name)) !== textOf(before.cells.get(name)),
		);
		const isNamed = column === undefined;
		return [
			h(
				"dl",
				{},
				...changed.flatMap((name) => describeCell(name, after.cells, before.cells, isNamed)),
			),
		];
	}
	const known = after.kind === "found" ? after : before;
	const value =
		known.kind === "found" && column !== undefined && known.cells.has(column)
			? [h("dl", {}, h("dd", {}, valueNode(known.cells.get(column))))]
			: [];
	return [h("p", {}, after.kind === "found" ? "Row added" : "Row removed"), ...value];
}

class PausedError extends Error {}

function explain(error: unknown, site: string): string {
	const { title, text } =
		error instanceof HistoryError ? loadMessage(error.code, site) : listMessage(error, site);
	return `${title}. ${text}`;
}

export function createHistory({
	place,
	lists,
	reading,
	getView,
	getTab,
	getSize,
}: HistorySettings): FileHistory {
	const versionsAtOnce = place.limitsFiles ? LIMITED_VERSIONS_AT_ONCE : MOST_VERSIONS_AT_ONCE;
	let client: HistoryClient | undefined;
	const getClient = (): HistoryClient => {
		client ??= openHistory();
		return client;
	};

	const notes: Notes = {
		isAutomatic: () => !place.limitsFiles && (getSize() ?? Infinity) <= MAX_AUTOMATIC,
		askLabel: () => {
			const size = getSize();
			return size === undefined
				? "Show what changed"
				: `Show what changed (loads ${formatBytes(size)} a version)`;
		},
		describe: async (id, previous) => {
			try {
				const reply = await getClient().ask({
					type: "difference",
					before: place.fileRequests(previous),
					after: place.fileRequests(id),
					tab: getTab(),
					reading,
					matchBy: getView().matchBy,
				});
				return reply.type === "difference" ? toNote(reply.difference) : { text: "", rest: "" };
			} catch (error) {
				if (error instanceof HistoryError && error.code === "too_large_to_compare") {
					const text = "Too large to compare";
					return { text, rest: text };
				}
				if (error instanceof HistoryError && error.code === "several_files") {
					const text =
						reading.zipFile === undefined
							? "Choose a file first"
							: "This version or the one before it doesn't have this file";
					return { text, rest: text };
				}
				if (error instanceof HistoryError && BROKEN.has(error.code)) {
					const text = "This version or the one before it can't be read";
					return { text, rest: text };
				}
				throw error;
			}
		},
	};

	const showRow = ({ title, key, column, back }: RowHistoryRequest): void => {
		const { version: start } = getView();
		const tab = getTab();
		const snapshots = new Map<number, Promise<Snapshot | undefined>>();
		const seen = new Map<number, Version>();
		const states = new Map<number, string>();
		let allowance = versionsAtOnce;
		let listAllowance = LISTS_AT_ONCE;
		let pageSize = 1;
		let lastPage = Infinity;

		const readPage = async (page: number): Promise<Array<Version>> => {
			if (!lists.has(page, start)) {
				if (listAllowance === 0) {
					throw new PausedError();
				}
				listAllowance -= 1;
			}
			const found = await lists.read(page, start);
			lastPage = Math.min(lastPage, found.lastPage ?? (found.hasMore ? Infinity : page));
			return found.versions;
		};
		/** Finds the version at a position, counting back from the one being shown. */
		const findVersion = async (position: number): Promise<Version | undefined> => {
			const first = await readPage(1);
			pageSize = Math.max(1, first.length);
			const page = Math.floor(position / pageSize) + 1;
			return page > lastPage ? undefined : (await readPage(page))[position % pageSize];
		};

		const status = h("p", { class: "position", role: "status" });
		const list = h("ol", { class: "timeline" });
		const more = h("button", { type: "button", class: "button" }, "Keep looking");
		const actions = h("p", { class: "position" }, more);
		actions.hidden = true;

		const caveat = h(
			"p",
			{ class: "position" },
			"This file has a lot of versions, so we don't check every one. A change that was quickly reversed might not show.",
		);
		caveat.hidden = true;

		let isLooking = false;
		let from = 0;
		/** Says roughly when the next change was, if the search for it stopped part of the way. */
		const describeGap = (): string => {
			const positions = [...states.keys()].filter((position) => position >= from);
			positions.sort((a, b) => a - b);
			const at = positions.findIndex((position) => states.get(position) !== states.get(from));
			const older = seen.get(positions[at] ?? -1);
			const newer = seen.get(positions[at - 1] ?? -1);
			return older && newer
				? ` There was a change between ${formatDate(older.date)} and ${formatDate(newer.date)}.`
				: "";
		};
		const report = (): void => {
			const [oldest] = [...seen].toSorted(([a], [b]) => b - a);
			const back = oldest ? `, back to ${formatDate(oldest[1].date)}` : "";
			const checked = `${formatCount(seen.size, "version")} checked${back}.`;
			if (isLooking) {
				status.textContent = `Looking back… ${checked}`;
			} else {
				const gap = describeGap();
				const start = list.children.length === 0 && gap === "" ? "No changes yet. " : "";
				status.textContent = start + checked + gap;
			}
		};

		const readSnapshot = async (position: number): Promise<Snapshot | undefined> => {
			const version = await findVersion(position);
			if (!version) {
				return undefined;
			}
			try {
				const files = place.fileRequests(version.id);
				const reply = await getClient().ask({ type: "row", files, tab, reading, key });
				seen.set(position, version);
				if (isLooking) {
					report();
				}
				return reply.type === "row" ? { version, row: reply.row } : undefined;
			} catch (error) {
				const code = error instanceof HistoryError ? error.code : undefined;
				if (code === "not_found") {
					// The version that deleted the file.
					return { version, row: { kind: "absent" } };
				}
				if (code !== undefined && BROKEN.has(code)) {
					// It says nothing about the row, so take the one before it.
					return await getSnapshot(position + 1);
				}
				throw error;
			}
		};
		const getSnapshot = async (position: number): Promise<Snapshot | undefined> => {
			const known = snapshots.get(position);
			if (!known) {
				if (allowance === 0 || !isShowing(list)) {
					throw new PausedError();
				}
				allowance -= 1;
			}
			const reading = known ?? readSnapshot(position);
			snapshots.set(position, reading);
			try {
				return await reading;
			} catch (error) {
				snapshots.delete(position);
				throw error;
			}
		};
		const look = async (position: number): Promise<string | undefined> => {
			const snapshot = await getSnapshot(position);
			const state = snapshot && toState(snapshot, column);
			if (state !== undefined) {
				states.set(position, state);
			}
			return state;
		};

		/** Adds one change to the list, and says whether there can be any more. */
		const addNext = async (): Promise<boolean> => {
			// The first look says how long a page is.
			await look(from);
			const isShort = lastPage === 1 && pageSize <= FEW_VERSIONS;
			const prefer = isShort
				? checkEach
				: preferPages(pageSize, (page) => page > lastPage || lists.has(page, start));
			const { newer, older } = await findNextChange(look, from, prefer);
			const after = await getSnapshot(newer);
			const before = older === undefined ? undefined : await getSnapshot(older);
			if (!after) {
				return false;
			}
			const { version } = after;
			const address =
				place.address +
				viewQuery({
					filters: {},
					version: version.id,
					zipFile: reading.zipFile,
					tab,
					compare: PREVIOUS,
				});
			list.append(
				h(
					"li",
					{},
					h(
						"a",
						{ href: address, title: "See this version" },
						timeTag(version.date, formatDate(version.date)),
					),
					...describeChange(after.row, before?.row, column),
				),
			);
			from = older ?? newer;
			return older !== undefined && before?.row.kind !== "untraceable";
		};
		const lookBack = async (): Promise<void> => {
			actions.hidden = true;
			allowance = versionsAtOnce;
			listAllowance = LISTS_AT_ONCE;
			isLooking = true;
			report();
			let hasMore = true;
			let failure = "";
			try {
				for (let found = 0; hasMore && found < CHANGES_AT_ONCE; found += 1) {
					hasMore = await addNext();
				}
			} catch (error) {
				if (!(error instanceof PausedError)) {
					failure = explain(error, place.site);
				}
			}
			isLooking = false;
			report();
			if (failure !== "") {
				status.textContent = failure;
			}
			actions.hidden = !hasMore;
			caveat.hidden = Math.max(-1, ...states.keys()) < states.size;
		};
		more.addEventListener("click", () => {
			void lookBack();
		});

		const backButton = h("button", { type: "button", class: "button" }, "Back to row");
		backButton.addEventListener("click", back);
		showPanel(
			title,
			[backButton],
			h("p", { class: "position" }, column === undefined ? "Row history" : `History of ${column}`),
			list,
			status,
			actions,
			caveat,
		);
		void lookBack();
	};

	return {
		notes,
		showRow,
		close: () => {
			client?.close();
		},
	};
}
