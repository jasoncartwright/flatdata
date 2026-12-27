/**
 * The table. Only the rows and columns on screen exist in the page, and rows are fetched from
 * the background thread in blocks as they come into view.
 */
import {
	dropValue,
	exactFilter,
	hideValue,
	isEmpty,
	isNameable,
	MAX_DISTINCT,
	textOf,
	usualPinned,
} from "../data/columns.ts";
import type { Column, Suggestions } from "../data/columns.ts";
import type { ChangeKind, ComparisonSummary, RowChange } from "../data/compare.ts";
import type { ExportFormat } from "../data/export.ts";
import type { Arrangement, Reply, Request, TabInfo } from "../data/protocol.ts";
import type { Cell } from "../data/tables.ts";
import type { EmbedChoice } from "../embed.ts";
import type { RowLink, Sort, View } from "../view.ts";
import { columnMenu } from "./column-menu.ts";
import { describeValues, fillChart, showSummary } from "./column-summary.ts";
import { columnsList } from "./columns-list.ts";
import { formatCount, formatNumber, h, linked } from "./dom.ts";
import type { Kind } from "./embed-dialog.ts";
import { createFilter, createSearch, filterParts, valueList } from "./filters.ts";
import type { RowHistoryRequest } from "./history.ts";
import { createMap } from "./map.ts";
import type { MapPane } from "./map.ts";
import { menuButton, openMenu } from "./menu.ts";
import type { Menu } from "./menu.ts";
import { stopPictures, thumbnail } from "./pictures.ts";
import { onPanelClosed } from "./panel.ts";
import { showRow } from "./row-details.ts";
import { shareMenu } from "./share.ts";
import { skipLink } from "./skip.ts";
import type { Typing } from "./steps.ts";

const ROW_HEIGHT = 32;
/** The height when a column shows pictures. The same as in the stylesheet. */
const PICTURE_ROW_HEIGHT = 72;
const BLOCK = 100;
const MAX_BLOCKS = 60;
const EXTRA_ROWS = 8;
const EXTRA_COLUMNS = 2;
/** Browsers stop at around 17 to 33 million pixels, so longer tables scroll in bigger steps. */
const MAX_HEIGHT = 15_000_000;
const MIN_WIDTH = 140;
const MAX_WIDTH = 380;
const CHARACTER_WIDTH = 7.7;
const CELL_PADDING = 26;
/** Room beside a column's name for the arrows that show it is sorted and has a menu. */
const HEADER_EXTRAS = 58;
export const TABLE_ID = "table";
/** When more columns than this hold what was searched for, all but the first go in a menu. */
const MAX_FOUND_NAMES = 2;
/** Where ⌘F finds, and Ctrl+F moves along the text being typed. */
const IS_APPLE = /Mac|iPhone|iPad/u.test(navigator.platform);

interface TableSettings {
	tab: number;
	info: TabInfo;
	view: View;
	/** The row the address points to. */
	row?: RowLink;
	/** Set when the rows are a comparison of two versions. */
	comparison?: ComparisonSummary;
	/** What to call a downloaded file, without its extension. */
	/** Asked for when it is needed, as a better one can turn up later. */
	getFileName: () => string;
	send: (request: Request) => void;
	/** Absent when the file has no earlier versions to look through. */
	showHistory?: (request: RowHistoryRequest) => void;
	/** Opens the window that gives the code to embed this. Absent when nobody else could open it. */
	showEmbed?: (kind?: Kind) => void;
	/** Set when this is in someone else's page, which gets a plainer table. */
	embed?: EmbedChoice;
	/**
	 * Called when sorting, filtering or pinning changes, so the address can be updated. Says how the
	 * change was typed, if it was.
	 */
	onChange: (view: View, line?: number, typing?: Typing) => void;
	/** Called when a whole row is shown, and when the visitor closes it. Counts from 1. */
	onOpenRow?: (line: number) => void;
	onCloseRow?: (line: number) => void;
}

export interface TableHandle {
	element: HTMLElement;
	focus: () => void;
	/** The buttons at the end of the line above the table. A phone has them in a menu instead. */
	actions: Array<HTMLButtonElement>;
	receive: (reply: Reply) => void;
	/** Shows the rows in a way that was set somewhere else, without calling onChange. */
	setView: (view: View, link?: RowLink) => void;
	/** Shows only rows that changed in one way, or every row. */
	setOnly: (only?: ChangeKind) => void;
	goToRow: (link?: RowLink) => void;
	/** Moves to the next or previous changed row. */
	step: (step: 1 | -1) => void;
	close: () => void;
}

interface HeaderCell {
	element: HTMLElement;
	refresh: () => void;
	suggest?: (words: string, suggestions: Suggestions) => void;
}

/** The column whose menu was opened last. */
interface OpenColumn {
	index: number;
	close: () => void;
	note: HTMLElement;
}

interface Block {
	rows: Array<Array<Cell>>;
	changes?: Array<RowChange | undefined>;
}

function columnWidth({ name, length }: Column): number {
	const wanted = Math.max(
		length * CHARACTER_WIDTH + CELL_PADDING,
		name.length * CHARACTER_WIDTH + HEADER_EXTRAS,
	);
	return Math.round(Math.min(Math.max(wanted, MIN_WIDTH), MAX_WIDTH));
}

function rowId(index: number): string {
	return `row-${String(index)}`;
}

function cellId(index: number, column: number): string {
	return `cell-${String(index)}-${String(column)}`;
}

/** The same for any two views that show the same rows in the same order. */
function rowsKey({ sort, filters, search, only }: View): string {
	return JSON.stringify([sort?.column, sort?.descending, Object.entries(filters), search, only]);
}

function cellContent(value: Cell | undefined, search?: string, isPictured = false): Node | string {
	if (value === null || value === undefined) {
		return "";
	}
	return isPictured ? thumbnail(String(value), search) : linked(String(value), search, true);
}

const MARKS: Record<ChangeKind, string> = { added: "+", removed: "−", changed: "~" };

function downloadButton(ask: (format: ExportFormat) => void): HTMLButtonElement {
	const button = h("button", { type: "button", class: "link-button" }, "Download");
	return menuButton(button, "Download these rows", (close) => {
		const choice = (format: ExportFormat, label: string): HTMLButtonElement => {
			const item = h("button", { type: "button", class: "menu-item" }, label);
			item.addEventListener("click", () => {
				ask(format);
				close();
			});
			return item;
		};
		return [choice("csv", "These rows as CSV"), choice("json", "These rows as JSON")];
	});
}

function saveFile(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	h("a", { href: url, download: name }).click();
	// The browser needs the address for a moment after the click.
	setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 60_000);
}

export function createTable({
	tab,
	info,
	view,
	row: startRow,
	comparison,
	getFileName,
	send,
	showHistory,
	showEmbed,
	embed,
	onChange,
	onOpenRow,
	onCloseRow,
}: TableSettings): TableHandle {
	const { columns, rowCount, hasPlaces } = info;
	let widths: Array<number> = [];
	let rowHeight = ROW_HEIGHT;
	/** The columns whose links are shown as pictures. */
	let pictured = new Set<number>();
	/** The columns to show. If none of those asked for are in the file, that is all of them. */
	const shownIn = (next: View): Array<number> => {
		const names = embed?.columns ?? next.columns;
		const chosen = columns.flatMap(({ name }, index) => (names?.includes(name) ? [index] : []));
		return chosen.length === 0 ? columns.map((_, index) => index) : chosen;
	};
	let shown = shownIn(view);
	/**
	 * The columns that a whole row and the map have. An embed keeps to those its page asked for. Here
	 * hiding a column only takes it out of the table.
	 */
	const detailed = embed ? shown : columns.map((_, index) => index);
	const detailedColumns = detailed.flatMap((index) => columns[index] ?? []);
	const pickDetailed = (row: Array<Cell>): Array<Cell> =>
		detailed.map((index) => row[index] ?? null);
	let current = view;
	let openColumn: OpenColumn | undefined;
	let version = 0;
	let count = 0;
	let isReady = false;
	let activeRow = -1;
	/** The column of the cell that the arrow keys are on. Without one, they are on the whole row. */
	let activeColumn: number | undefined;
	/** Rows are numbered in the order shown, so sorting or filtering forgets this. */
	let linkedLine = startRow?.line;
	/** Whether the address asks for that row to be opened, and it hasn't been yet. */
	let isToOpen = startRow?.isOpen === true;
	/** The row that was asked for, to be shown whole when it arrives. */
	let opening: number | undefined;
	/** A comparison on its way can add rows, which changes their numbers. */
	const isSettled = (): boolean => comparison !== undefined || current.compare === undefined;
	const { added = 0, removed = 0, changed = 0 } = comparison?.counts ?? {};
	/** A comparison opens at its first change, which may be a long way down. */
	let isFindingChange = startRow === undefined && added + removed + changed > 0;
	let blocks = new Map<number, Block>();
	const requested = new Set<number>();

	const summary = h("p", { class: "summary", role: "status" });
	const lineNotice = h("p", { class: "line-notice", role: "status" });
	const search = createSearch(view.search ?? "", (words, typing) => {
		change({ ...current, search: words === "" ? undefined : words }, typing);
	});
	const mapButton = h("button", { type: "button", class: "map-button" }, "Map");
	const clearButton = h("button", { type: "button", class: "link-button" }, "Clear filters");
	// Safari stops calling it a list once it has no bullets, unless it is told.
	const filterChips = h("ul", { class: "chips", role: "list", "aria-label": "Filters" });
	const newColumns = new Set(comparison?.addedColumns);
	const charted = new Set<number>();
	const download = downloadButton((format) => {
		const only = shown.length === columns.length ? undefined : shown;
		send({ type: "export", version, format, only });
	});
	const shareButton = h("button", { type: "button", class: "link-button" }, "Share");
	shareButton.hidden = !showEmbed;
	if (showEmbed) {
		menuButton(shareButton, "Share", (close) => shareMenu(current, showEmbed, close));
	}
	/** An embed is only for reading, and one column leaves nothing to choose. */
	const canChooseColumns = !embed && columns.length > 1;
	const columnsButton = h("button", { type: "button", class: "columns-button" });
	columnsButton.hidden = !canChooseColumns;
	menuButton(columnsButton, "Columns", (close) =>
		columnsList({
			columns,
			getShown: () => shown,
			show: showColumns,
			getKept: () => {
				const pinned = pinnedIndex();
				return pinned === -1 ? (shown[0] ?? 0) : pinned;
			},
			go: goToColumn,
			close,
		}),
	);
	/** Says which columns a search found its words in, as they may be a long way across. */
	const foundIn = h("p", { class: "found-in" });
	let isFoundAsked = false;
	const headerRow = h("div", { class: "row header", role: "row", "aria-rowindex": 1 });
	const body = h("div", { class: "body", role: "rowgroup" });
	const empty = h("p", { class: "no-rows" });
	const canvas = h(
		"div",
		{ class: "canvas" },
		h("div", { class: "head", role: "rowgroup" }, headerRow),
		body,
	);
	const scroller = h(
		"div",
		{
			class: "scroller",
			id: TABLE_ID,
			// A table can't have a part that the arrow keys are on, and a grid can.
			role: "grid",
			tabindex: 0,
			"aria-label": "Data",
		},
		canvas,
	);
	const end = h("p", { class: "unseen", id: "after-table", tabindex: -1 }, "End of the table");
	const skip = skipLink("Skip the table", end.id, () => {
		end.focus({ preventScroll: true });
	});
	const rows = h("div", { class: "rows" }, skip, scroller, empty, end);
	const split = h("div", { class: "split" }, rows);
	const element = h(
		"div",
		{ class: comparison ? "table is-compared" : "table" },
		h(
			"search",
			{ class: "strip" },
			search.element,
			mapButton,
			summary,
			columnsButton,
			foundIn,
			lineNotice,
			filterChips,
			clearButton,
			h("span", { class: "strip-end" }, shareButton, download),
		),
		split,
	);

	// Columns are drawn as: row number, pinned column, a gap for those scrolled past, the rest.
	const pinnedIndex = (): number => {
		if (current.pinned === "") {
			return -1;
		}
		const usual = usualPinned(columns, shown);
		if (current.pinned === undefined) {
			return usual;
		}
		const named = columns.findIndex(({ name }) => name === current.pinned);
		return named === -1 || shown.includes(named) ? named : usual;
	};
	const headerCells = new Map<number, HeaderCell>();
	const drawnRows = new Map<number, HTMLElement>();
	let drawnColumns = "";
	/** Every column on show, from left to right. */
	let ordered: Array<number> = [];
	let unpinned: Array<number> = [];
	let lefts: Array<number> = [];

	const layOutColumns = (): void => {
		shown = shownIn(current);
		scroller.setAttribute("aria-colcount", String(shown.length + 1));
		pictured = new Set(
			shown.filter((index) => current.pictures?.includes(columns[index]?.name ?? "")),
		);
		rowHeight = pictured.size === 0 ? ROW_HEIGHT : PICTURE_ROW_HEIGHT;
		scroller.classList.toggle("has-pictures", pictured.size > 0);
		widths = columns.map((column, index) =>
			columnWidth(pictured.has(index) ? { ...column, length: 0 } : column),
		);
		const pinned = pinnedIndex();
		unpinned = shown.filter((index) => index !== pinned);
		ordered = pinned === -1 ? unpinned : [pinned, ...unpinned];
		if (activeColumn !== undefined && !ordered.includes(activeColumn)) {
			activeColumn = undefined;
		}
		let left = 0;
		lefts = unpinned.map((index) => {
			const start = left;
			left += widths[index] ?? 0;
			return start;
		});
		const pinnedWidth = widths[pinned] ?? 0;
		canvas.style.width = `calc(var(--gutter) + ${String(pinnedWidth + left)}px)`;
		scroller.style.scrollPaddingLeft = `calc(var(--gutter) + ${String(pinnedWidth)}px)`;
		drawnColumns = "";
	};

	const clearRows = (): void => {
		stopPictures(body);
		drawnRows.clear();
		body.replaceChildren();
	};

	let map: MapPane | undefined;
	/** What the map was last moved to fit, so that sorting leaves it where it is. */
	let fitted = "";
	const requestPlaces = (): void => {
		if (map && isReady) {
			send({ type: "places", version, setting: current.map ?? "" });
		}
	};
	/** Opens or closes the map to match the address. */
	const updateMap = (): void => {
		const isWanted = current.map !== undefined && (hasPlaces || current.map !== "");
		mapButton.hidden = !hasPlaces && !isWanted;
		mapButton.setAttribute("aria-pressed", String(isWanted));
		if (isWanted && !map) {
			map = createMap({
				columns: detailedColumns,
				isEmbedded: embed !== undefined,
				choose: (setting) => {
					change({ ...current, map: setting });
				},
				pick: (index) => {
					moveToCell(index);
					send({ type: "row", version, index, isForMap: true });
				},
				open: (index) => {
					openRow(index);
				},
			});
			fitted = "";
			split.append(map.element);
			map.select(activeRow);
		} else if (!isWanted && map) {
			map.close();
			map = undefined;
		}
		// Without a map to show, the table is better than nothing.
		split.classList.toggle("is-map-only", embed?.isMapOnly === true && map !== undefined);
		requestPlaces();
	};

	const arrange = (): void => {
		version += 1;
		const arrangement: Arrangement = {
			tab,
			sort: current.sort,
			filters: current.filters,
			search: current.search,
			isCompared: comparison !== undefined,
			only: current.only,
		};
		send({ type: "arrange", version, arrangement });
	};

	/** Shows the rows another way. Returns false if they are the same rows in the same order. */
	const apply = (next: View): boolean => {
		const isSameRows = rowsKey(next) === rowsKey(current);
		const isSameMap = next.map === current.map;
		const topRow = (scroller.scrollTop * viewport().scale) / rowHeight;
		const oldHeight = rowHeight;
		current = next;
		layOutColumns();
		for (const cell of headerCells.values()) {
			cell.refresh();
		}
		if (!isSameMap) {
			updateMap();
		}
		if (isSameRows) {
			describeColumns();
			schedule();
			if (rowHeight !== oldHeight) {
				// The page has to be its new height before it can be scrolled back to the same row.
				draw();
				scroller.scrollTop = (topRow * rowHeight) / viewport().scale;
			}
		} else {
			linkedLine = undefined;
			isToOpen = false;
			opening = undefined;
			arrange();
		}
		return !isSameRows;
	};

	const change = (next: View, typing?: Typing): void => {
		apply(next);
		onChange(current, linkedLine, typing);
	};

	const setFilter = (name: string, value: string, typing?: Typing): void => {
		const { [name]: _, ...others } = current.filters;
		change({ ...current, filters: value === "" ? others : { ...others, [name]: value } }, typing);
	};

	const filterOf = (name: string): string =>
		Object.hasOwn(current.filters, name) ? (current.filters[name] ?? "") : "";

	const setSort = (sort?: Sort): void => {
		change({ ...current, sort });
		scroller.scrollTop = 0;
	};

	/** Filters by a bar in a chart, or stops if that is the filter already. */
	const chooseBar = (name: string, value: string): void => {
		setFilter(name, current.filters[name] === value ? "" : value);
	};

	const createHeaderCell = (index: number): HeaderCell => {
		const column = columns[index] ?? { name: "", type: "text", length: 0, distinct: 0 };
		const { name, type } = column;
		const button = h("button", { type: "button", class: "column-name" }, name);
		button.addEventListener("pointerenter", () => {
			// Only a name that is cut short needs saying in full.
			button.title = button.scrollWidth > button.clientWidth ? name : "";
		});
		const filter = createFilter(
			column,
			(value, typing) => {
				setFilter(name, value, typing);
			},
			(words, without) => {
				send({ type: "suggest", version, column: index, words, without });
			},
		);
		const sortOf = (): Sort | undefined =>
			current.sort?.column === name ? current.sort : undefined;
		if (embed) {
			// An embed is only for reading, so there would be little else in a menu.
			button.addEventListener("click", () => {
				const sort = sortOf();
				setSort(sort?.descending ? undefined : { column: name, descending: sort !== undefined });
			});
		} else {
			menuButton(button, name, (close) => {
				const note = h("span", { class: "menu-note" }, describeValues(column, rowCount));
				openColumn = { index, close, note };
				if (type === "text" && column.distinct > MAX_DISTINCT) {
					// The answer has a full count.
					send({ type: "chart", version, column: index });
				}
				const isPinned = pinnedIndex() === index;
				const isPictured = pictured.has(index);
				return columnMenu({
					column,
					note,
					sort: sortOf(),
					isPinned,
					isPictured,
					close,
					setSort,
					togglePin: () => {
						const pinned = index === usualPinned(columns, shown) ? undefined : name;
						change({ ...current, pinned: isPinned ? "" : pinned });
					},
					showSummary: () => {
						send({ type: "summary", version, column: index });
					},
					togglePictures: () => {
						const others = (current.pictures ?? []).filter((other) => other !== name);
						const pictures = isPictured ? others : [...others, name];
						change({ ...current, pictures: pictures.length === 0 ? undefined : pictures });
					},
				});
			});
		}
		const cell = h(
			"div",
			{
				class: `cell is-${type}${newColumns.has(name) ? " is-new" : ""}`,
				role: "columnheader",
				// Without this, the filter is read out as part of the name of every cell's column.
				"aria-label": name,
			},
			h("div", { class: "heading" }, button),
			h("div", { class: "chart" }),
			filter.element,
		);

		const refresh = (): void => {
			cell.style.width = `${String(widths[index])}px`;
			cell.setAttribute("aria-colindex", String(ordered.indexOf(index) + 2));
			const sort = sortOf();
			const direction = sort?.descending ? "descending" : "ascending";
			cell.setAttribute("aria-sort", sort ? direction : "none");
			cell.classList.toggle("is-pinned", pinnedIndex() === index);
			filter.show(filterOf(name));
		};
		refresh();
		return { element: cell, refresh, suggest: filter.suggest };
	};

	const headerCell = (index: number): HeaderCell => {
		const existing = headerCells.get(index);
		if (existing) {
			return existing;
		}
		const created = createHeaderCell(index);
		headerCells.set(index, created);
		return created;
	};

	const headerGap = h("div", { class: "gap", role: "presentation" });
	const corner = h(
		"div",
		{ class: "gutter", role: "columnheader", "aria-colindex": 1 },
		h("span", { class: "unseen" }, "Row"),
	);
	headerRow.append(corner, headerGap);

	/** Adds and removes only what changed, so a filter being typed in keeps its focus. */
	const drawHeader = (pinned: number, visible: Array<number>): void => {
		const wanted = [
			corner,
			...(pinned === -1 ? [] : [headerCell(pinned).element]),
			headerGap,
			...visible.map((index) => headerCell(index).element),
		];
		const keep = new Set<Element>(wanted);
		for (const child of headerRow.querySelectorAll(":scope > *")) {
			if (!keep.has(child)) {
				child.remove();
			}
		}
		for (const [position, child] of wanted.entries()) {
			if (headerRow.children[position] !== child) {
				headerRow.insertBefore(child, headerRow.children[position] ?? null);
			}
		}
	};

	const createRow = (
		index: number,
		pinned: number,
		visible: Array<number>,
		gap: number,
	): HTMLElement => {
		const block = blocks.get(Math.floor(index / BLOCK));
		const values = block?.rows[index % BLOCK];
		const change = block?.changes?.[index % BLOCK];
		const before = change?.before;
		const makeCell = (column: number, isPinned: boolean): HTMLElement => {
			const isChanged = before?.has(column) ?? false;
			const old = before?.get(column);
			const names = [
				`cell is-${columns[column]?.type ?? "text"}`,
				...(isPinned ? ["is-pinned"] : []),
				...(isChanged ? ["is-changed"] : []),
				...(index === activeRow && column === activeColumn ? ["is-current"] : []),
			];
			const cell = h(
				"div",
				{
					class: names.join(" "),
					role: "gridcell",
					id: cellId(index, column),
					"aria-colindex": ordered.indexOf(column) + 2,
				},
				values ? cellContent(values[column], current.search, pictured.has(column)) : "",
				...(isEmpty(old) ? [] : [" ", h("del", {}, String(old))]),
			);
			cell.dataset.column = String(column);
			cell.style.width = `${String(widths[column])}px`;
			return cell;
		};
		const spacer = h("div", { class: "gap", role: "presentation" });
		spacer.style.width = `${String(gap)}px`;
		const row = h(
			"div",
			{ class: "row", role: "row", id: rowId(index), "aria-rowindex": index + 2 },
			h(
				"div",
				{ class: "gutter", role: "gridcell", "aria-colindex": 1 },
				...(change
					? [h("span", { class: "mark", title: change.kind }, MARKS[change.kind]), " "]
					: []),
				// Following a link in an embed would add to the Back button's list in the page around it.
				embed
					? String(index + 1)
					: h(
							"a",
							{ href: `#L${String(index + 1)}`, title: `Link to row ${String(index + 1)}` },
							String(index + 1),
						),
			),
			...(pinned === -1 ? [] : [makeCell(pinned, true)]),
			spacer,
			...visible.map((column) => makeCell(column, false)),
		);
		row.dataset.index = String(index);
		row.classList.toggle("is-loading", !values);
		if (change) {
			row.classList.add(`is-${change.kind}`);
		}
		row.classList.toggle("is-active", index === activeRow);
		row.classList.toggle("is-linked", index + 1 === linkedLine);
		row.classList.toggle("is-odd", index % 2 === 1);
		return row;
	};

	const viewport = (): { height: number; canvasHeight: number; scale: number } => {
		const height = Math.max(scroller.clientHeight - headerRow.offsetHeight, rowHeight);
		const full = count * rowHeight;
		const canvasHeight = Math.min(full, MAX_HEIGHT);
		const scale = canvasHeight > height ? (full - height) / (canvasHeight - height) : 1;
		return { height, canvasHeight, scale };
	};

	const requestBlocks = (first: number, last: number): void => {
		for (let block = Math.floor(first / BLOCK); block * BLOCK < last; block += 1) {
			if (!blocks.has(block) && !requested.has(block)) {
				requested.add(block);
				const start = block * BLOCK;
				send({ type: "rows", version, block, start, end: start + BLOCK });
			}
		}
	};

	const visibleColumns = (pinned: number): { visible: Array<number>; gap: number } => {
		const from = scroller.scrollLeft;
		const to = from + scroller.clientWidth - (widths[pinned] ?? 0);
		let start = lefts.findIndex((left, at) => left + (widths[unpinned[at] ?? -1] ?? 0) > from);
		start = Math.max(0, start - EXTRA_COLUMNS);
		const past = lefts.findIndex((left) => left > to);
		const end = past === -1 ? unpinned.length : past + EXTRA_COLUMNS;
		return { visible: unpinned.slice(start, end), gap: lefts[start] ?? 0 };
	};

	let frame = 0;
	const draw = (): void => {
		frame = 0;
		if (!isReady || !element.isConnected) {
			return;
		}
		const pinned = pinnedIndex();
		const { visible, gap } = visibleColumns(pinned);
		const columnKey = `${String(pinned)}:${visible.join()}`;
		if (columnKey !== drawnColumns) {
			drawnColumns = columnKey;
			headerGap.style.width = `${String(gap)}px`;
			drawHeader(pinned, visible);
			clearRows();
		}

		const { height, canvasHeight, scale } = viewport();
		body.style.height = `${String(canvasHeight)}px`;
		const scrollTop = Math.min(scroller.scrollTop, Math.max(0, canvasHeight - height));
		const top = scrollTop * scale;
		const first = Math.max(0, Math.floor(top / rowHeight) - EXTRA_ROWS);
		const last = Math.min(count, Math.ceil((top + height) / rowHeight) + EXTRA_ROWS);
		requestBlocks(first, last);
		for (const column of embed ? [] : pinned === -1 ? visible : [pinned, ...visible]) {
			const { type, values } = columns[column] ?? {};
			if (!charted.has(column) && (values || type !== "text")) {
				charted.add(column);
				send({ type: "chart", version, column });
			}
		}

		for (const [index, row] of drawnRows) {
			if (index < first || index >= last) {
				stopPictures(row);
				row.remove();
				drawnRows.delete(index);
			}
		}
		for (let index = first; index < last; index += 1) {
			let row = drawnRows.get(index);
			if (!row) {
				row = createRow(index, pinned, visible, gap);
				drawnRows.set(index, row);
				body.append(row);
			}
			row.style.transform = `translateY(${String(index * rowHeight - top + scrollTop)}px)`;
		}
	};
	function schedule(): void {
		frame ||= requestAnimationFrame(draw);
	}

	const drawFilterChips = (): number => {
		const chips = columns.flatMap((column) =>
			filterParts(column, filterOf(column.name)).map((part) => {
				const {
					wording: [does, value],
					title,
					rest,
					list,
				} = part;
				const chip = h(
					"button",
					{
						type: "button",
						class: `chip is-filter${list ? " has-list" : ""}`,
						title,
						"aria-label": list ? `Change filter: ${title}` : `Remove filter: ${title}`,
					},
					h("span", {}, does, h("strong", {}, value)),
					list ? "" : " ✕",
				);
				const drop = (): void => {
					setFilter(column.name, rest);
					scroller.focus();
				};
				if (list) {
					return menuButton(chip, title, (close) =>
						valueList(
							list,
							(one) => {
								setFilter(column.name, dropValue(filterOf(column.name), one));
							},
							() => {
								close();
								drop();
							},
						),
					);
				}
				chip.addEventListener("click", drop);
				return chip;
			}),
		);
		filterChips.replaceChildren(...chips.map((chip) => h("li", {}, chip)));
		filterChips.hidden = chips.length === 0;
		return chips.length;
	};

	function describeColumns(): void {
		columnsButton.textContent =
			shown.length === columns.length
				? formatCount(columns.length, "column")
				: `${formatNumber(shown.length)} of ${formatCount(columns.length, "column")}`;
	}

	const nameAt = (index: number): string => columns[index]?.name ?? "";
	/** Names the columns that a search found its words in. Each name goes to its column. */
	const showFoundIn = (found: Array<number>): void => {
		const isLong = found.length > MAX_FOUND_NAMES;
		const names = found.slice(0, isLong ? 1 : undefined).map((index) => {
			const button = h("button", { type: "button", class: "link-button" }, nameAt(index));
			button.addEventListener("click", () => {
				goToColumn(index);
			});
			return button;
		});
		const others = found.slice(names.length);
		const more = h(
			"button",
			{ type: "button", class: "link-button" },
			`${formatNumber(others.length)} more`,
		);
		menuButton(more, "Other columns it was found in", (close) => [
			h(
				"div",
				{ class: "menu-scroll" },
				...others.map((index) => {
					const item = h("button", { type: "button", class: "menu-item" }, nameAt(index));
					item.addEventListener("click", () => {
						close();
						goToColumn(index);
					});
					return item;
				}),
			),
		]);
		const parts = others.length === 0 ? names : [...names, more];
		foundIn.replaceChildren(
			...parts.flatMap((part, at) => [at === 0 ? "Found in " : " and ", part]),
		);
	};

	/** Says why there are no rows, with a way to get them back. */
	const describeNone = (filters: number): void => {
		if (rowCount === 0) {
			empty.replaceChildren("This file has no rows.");
			return;
		}
		const causes = [
			...(current.search === undefined ? [] : ["search"]),
			...(filters === 0 ? [] : [filters === 1 ? "filter" : "filters"]),
		];
		if (causes.length === 0) {
			empty.replaceChildren("No rows match.");
			return;
		}
		const [first = ""] = causes;
		const label = causes.length === 1 ? `Clear ${first}` : "Clear both";
		const clear = h("button", { type: "button", class: "link-button" }, label);
		clear.addEventListener("click", () => {
			search.show("");
			change({ ...current, search: undefined, filters: {} });
			scroller.focus();
		});
		empty.replaceChildren(`No rows match your ${causes.join(" and ")}. `, clear);
	};

	const describe = (): void => {
		const filters = drawFilterChips();
		const isPartial = filters > 0 || current.search !== undefined || current.only !== undefined;
		const total = formatCount(rowCount, "row");
		summary.textContent = isPartial
			? `${formatNumber(count)} of ${total}`
			: canChooseColumns
				? total
				: `${total}, ${formatCount(columns.length, "column")}`;
		describeColumns();
		// One filter can be removed where it is named.
		clearButton.hidden = filters < 2;
		download.hidden = count === 0;
		describeNone(Object.values(current.filters).filter((value) => value !== "").length);
		empty.hidden = count > 0;
		scroller.setAttribute("aria-rowcount", String(count + 1));
	};

	/** Tells screen readers which row or cell the arrow keys are on. */
	const announceActive = (): void => {
		if (activeRow < 0) {
			scroller.removeAttribute("aria-activedescendant");
			return;
		}
		const id = activeColumn === undefined ? rowId(activeRow) : cellId(activeRow, activeColumn);
		scroller.setAttribute("aria-activedescendant", id);
	};

	/** Shows the same to everyone else. */
	const markActive = (): void => {
		for (const [index, row] of drawnRows) {
			row.classList.toggle("is-active", index === activeRow);
		}
		if (activeColumn === undefined) {
			body.querySelector(".is-current")?.classList.remove("is-current");
		}
		announceActive();
	};

	let clickedColumn: number | undefined;
	const selectRow = (index: number): void => {
		activeRow = index;
		markActive();
		map?.select(index);
	};
	const openRow = (index: number, column?: number): void => {
		clickedColumn = column;
		selectRow(index);
		opening = index;
		send({ type: "row", version, index });
	};

	let valueMenu: Menu | undefined;
	/** Where the table was scrolled to when that opened. */
	let menuScroll = "";
	const scrollKey = (): string => `${String(scroller.scrollLeft)},${String(scroller.scrollTop)}`;
	/** Offers to show or hide the rows with the value that was chosen. */
	const openValueMenu = (cell: HTMLElement, index: number, position: number): void => {
		const column = columns[position];
		const row = blocks.get(Math.floor(index / BLOCK))?.rows[index % BLOCK];
		const value = textOf(row?.[position]);
		// In an embed there is nowhere to see what is hidden and bring it back.
		if (!column || !row || embed || !isNameable(value)) {
			openRow(index, position);
			return;
		}
		selectRow(index);
		const { name } = column;
		const what = value === "" ? `empty ${name}` : value;
		const item = (choose: () => void, ...label: Array<Node | string>): HTMLButtonElement => {
			const button = h(
				"button",
				{ type: "button", class: "menu-item" },
				h("span", { class: "menu-value" }, ...label),
			);
			button.addEventListener("click", () => {
				valueMenu?.close();
				choose();
			});
			return button;
		};
		const items = [
			item(
				() => {
					setFilter(name, exactFilter([value]));
				},
				"Only show ",
				h("strong", {}, what),
			),
			item(
				() => {
					setFilter(name, hideValue(filterOf(name), value));
				},
				"Hide ",
				h("strong", {}, what),
			),
			h("hr", {}),
			item(() => {
				openRow(index, position);
			}, "See the whole row"),
		];
		cell.classList.add("is-picked");
		valueMenu = openMenu({ role: "dialog", "aria-label": `${name}: ${what}` }, items, () => {
			valueMenu = undefined;
			cell.classList.remove("is-picked");
		});
		menuScroll = scrollKey();
		valueMenu.place(cell.getBoundingClientRect());
		items[0]?.focus();
	};

	const centreRow = (index: number): void => {
		const { height, scale } = viewport();
		scroller.scrollTop = (index * rowHeight - (height - rowHeight) / 2) / scale;
	};
	const scrollToRow = (index: number, isCentred: boolean): void => {
		const { height, scale } = viewport();
		const top = scroller.scrollTop * scale;
		const start = index * rowHeight;
		const isAbove = start < top;
		if (!isAbove && start + rowHeight <= top + height) {
			return;
		}
		if (isCentred) {
			centreRow(index);
		} else {
			scroller.scrollTop = (isAbove ? start : start + rowHeight - height) / scale;
		}
	};

	/** How much of the width is left for the columns that scroll. */
	const columnRoom = (): number =>
		scroller.clientWidth - corner.offsetWidth - (widths[pinnedIndex()] ?? 0);

	/** Scrolls sideways only as far as it takes to see all of a column. */
	const keepColumnInSight = (column: number): void => {
		const left = lefts[unpinned.indexOf(column)];
		if (left === undefined) {
			// The pinned column always is.
			return;
		}
		const width = widths[column] ?? 0;
		const room = columnRoom();
		if (left < scroller.scrollLeft || width > room) {
			scroller.scrollLeft = left;
		} else if (left + width > scroller.scrollLeft + room) {
			scroller.scrollLeft = left + width - room;
		}
	};

	/** Brings the first of these columns into view, unless one of them already is. */
	const scrollToColumn = (wanted: Array<number>): void => {
		const from = scroller.scrollLeft;
		const room = columnRoom();
		const spans = wanted.flatMap((column) => {
			const left = lefts[unpinned.indexOf(column)];
			return left === undefined ? [] : [{ left, right: left + (widths[column] ?? 0) }];
		});
		const isInView = spans.some(({ left, right }) => left >= from && right <= from + room);
		const [first] = spans;
		if (first && spans.length === wanted.length && !isInView) {
			scroller.scrollLeft = first.left - Math.max(0, (room - (first.right - first.left)) / 2);
		}
	};

	const showColumns = (wanted: Array<number>): void => {
		const names = columns.flatMap(({ name }, index) => (wanted.includes(index) ? [name] : []));
		change({ ...current, columns: names.length === columns.length ? undefined : names });
	};

	function goToColumn(index: number): void {
		if (!shown.includes(index)) {
			showColumns([...shown, index]);
		}
		// The table has to be its full width before it can be scrolled.
		draw();
		scrollToColumn([index]);
		draw();
		headerCells
			.get(index)
			?.element.querySelector<HTMLElement>(".column-name")
			?.focus({ preventScroll: true });
	}

	const moveTo = (index: number, isCentred = false): void => {
		activeRow = Math.max(0, Math.min(index, count - 1));
		map?.select(activeRow);
		scrollToRow(activeRow, isCentred);
		clearRows();
		draw();
		announceActive();
	};
	/** Moves to a cell, or to a whole row when there is no column. */
	const moveToCell = (index: number, column?: number): void => {
		activeColumn = column;
		if (column !== undefined) {
			keepColumnInSight(column);
		}
		moveTo(index);
	};

	const markLinked = (): void => {
		for (const [index, row] of drawnRows) {
			row.classList.toggle("is-linked", index + 1 === linkedLine);
		}
	};

	/** Goes to the row the address points to, or says why it can't. */
	const showLine = (isArriving: boolean): void => {
		const isMissing = linkedLine !== undefined && linkedLine > count;
		const isPartial =
			Object.keys(current.filters).length > 0 ||
			current.search !== undefined ||
			current.only !== undefined;
		const where = isPartial ? "among the rows that match" : "in this file";
		lineNotice.textContent =
			isMissing && isSettled() ? `There's no row ${formatNumber(linkedLine ?? 0)} ${where}.` : "";
		if (linkedLine !== undefined && !isMissing) {
			activeRow = linkedLine - 1;
			// The page has to be its full height before it can be scrolled.
			draw();
			if (isArriving) {
				centreRow(activeRow);
			} else {
				scrollToRow(activeRow, true);
			}
			activeColumn = undefined;
			schedule();
		}
		markActive();
		markLinked();
		map?.select(activeRow);
		if (isToOpen && linkedLine !== undefined && !isMissing && isSettled()) {
			isToOpen = false;
			openRow(linkedLine - 1);
		}
	};

	const goToRow = (link?: RowLink): void => {
		linkedLine = link?.line;
		isToOpen = link?.isOpen === true;
		opening = undefined;
		if (isReady) {
			showLine(false);
		}
	};

	scroller.addEventListener(
		"scroll",
		() => {
			// The browser can say that it scrolled after the menu for where it scrolled to has opened.
			if (scrollKey() !== menuScroll) {
				valueMenu?.close();
			}
			schedule();
		},
		{ passive: true },
	);
	scroller.addEventListener("keydown", (event) => {
		const { key, target } = event;
		// With one of these held, an arrow key is for the browser, such as to go back a page.
		const isForBrowser = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
		if (target !== scroller || count === 0 || isForBrowser) {
			return;
		}
		const at = activeColumn === undefined ? -1 : ordered.indexOf(activeColumn);
		if (key === "ArrowDown" || key === "ArrowUp") {
			event.preventDefault();
			moveToCell(activeRow + (key === "ArrowDown" ? 1 : -1), activeColumn);
		} else if (key === "ArrowRight" || (key === "ArrowLeft" && at !== -1)) {
			event.preventDefault();
			// Left of the first cell is the whole row.
			const next = Math.min(at + (key === "ArrowRight" ? 1 : -1), ordered.length - 1);
			moveToCell(activeRow, ordered[next]);
		} else if (key === "Enter" && activeRow >= 0) {
			// Otherwise the same press would choose the first thing in the menu.
			event.preventDefault();
			if (activeColumn === undefined) {
				openRow(activeRow);
				return;
			}
			// It may have been scrolled out of sight, and only what is in sight is on the page.
			moveToCell(activeRow, activeColumn);
			const cell = body.querySelector<HTMLElement>(".is-current");
			if (cell) {
				openValueMenu(cell, activeRow, activeColumn);
			}
		}
	});
	// A click that closes the menu shouldn't open another, so remember whether there was one.
	let hadMenu = false;
	body.addEventListener("pointerdown", () => {
		hadMenu = valueMenu !== undefined;
	});
	body.addEventListener("click", (event) => {
		const target = event.target instanceof Element ? event.target : null;
		const row = target?.closest<HTMLElement>(".row");
		const isSelecting = getSelection()?.isCollapsed === false;
		if (row && !target?.closest("a") && !isSelecting && !hadMenu) {
			const index = Number(row.dataset.index);
			const cell = target?.closest<HTMLElement>(".cell");
			activeColumn = undefined;
			if (cell) {
				openValueMenu(cell, index, Number(cell.dataset.column));
			} else {
				openRow(index);
			}
		}
		hadMenu = false;
	});
	body.addEventListener("pointerover", (event) => {
		const row = event.target instanceof Element ? event.target.closest<HTMLElement>(".row") : null;
		map?.point(row ? Number(row.dataset.index) : undefined);
	});
	body.addEventListener("pointerleave", () => {
		map?.point();
	});
	mapButton.addEventListener("click", () => {
		change({ ...current, map: map ? undefined : "" });
	});
	clearButton.addEventListener("click", () => {
		change({ ...current, filters: {} });
		scroller.focus();
	});
	const onFindKey = (event: KeyboardEvent): void => {
		const isFind =
			event.key.toLowerCase() === "f" &&
			(IS_APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
			!event.altKey &&
			!event.shiftKey;
		// Pressing it again gives the browser's own search. That only sees the rows on screen.
		const isHere = document.activeElement === search.element;
		if (isFind && !isHere && document.querySelector("dialog[open]") === null) {
			event.preventDefault();
			search.element.focus();
			search.element.select();
		}
	};
	if (!embed) {
		document.addEventListener("keydown", onFindKey);
	}
	const resize = new ResizeObserver(schedule);
	resize.observe(scroller);

	layOutColumns();
	updateMap();
	arrange();

	return {
		element,
		focus: () => {
			scroller.focus();
		},
		actions: [shareButton, download],
		receive: (reply) => {
			if (!("version" in reply) || reply.version !== version) {
				return;
			}
			if (reply.type === "arranged") {
				const { count: newCount } = reply;
				count = newCount;
				isReady = true;
				activeRow = -1;
				announceActive();
				blocks = new Map();
				requested.clear();
				charted.clear();
				isFoundAsked = false;
				showFoundIn([]);
				clearRows();
				describe();
				showLine(true);
				schedule();
				requestPlaces();
				if (isFindingChange) {
					isFindingChange = false;
					send({ type: "step", version, from: -1, step: 1 });
				}
			} else if (reply.type === "rows") {
				requested.delete(reply.block);
				if (blocks.size >= MAX_BLOCKS) {
					blocks.clear();
				}
				blocks.set(reply.block, { rows: reply.rows, changes: reply.changes });
				if (canChooseColumns && current.search !== undefined && !isFoundAsked) {
					// The rows come first, as this can take a moment in a long file.
					isFoundAsked = true;
					send({ type: "found", version, search: current.search });
				}
				for (const [index, row] of drawnRows) {
					if (Math.floor(index / BLOCK) === reply.block) {
						row.remove();
						drawnRows.delete(index);
					}
				}
				schedule();
			} else if (reply.type === "chart") {
				const column = columns[reply.column];
				const chart = headerCells.get(reply.column)?.element.querySelector<HTMLElement>(".chart");
				if (column && chart && reply.bars) {
					fillChart(chart, column, reply.bars, (value) => {
						chooseBar(column.name, value);
					});
				} else if (column && openColumn?.index === reply.column) {
					openColumn.note.textContent = describeValues(column, rowCount, reply.distinct);
				}
			} else if (reply.type === "summary") {
				const column = columns[reply.column];
				if (column) {
					showSummary(column, reply.summary, (value) => {
						setFilter(column.name, value);
					});
				}
			} else if (reply.type === "found") {
				showFoundIn(reply.columns);
			} else if (reply.type === "suggested") {
				headerCells.get(reply.column)?.suggest?.(reply.words, reply.suggestions);
			} else if (reply.type === "step") {
				if (reply.index !== undefined) {
					// The page has to be its full height before it can be scrolled.
					draw();
					scrollToColumn(reply.columns);
					activeColumn = undefined;
					moveTo(reply.index, true);
				}
			} else if (reply.type === "places") {
				const { filters, search: words, only } = current;
				const wanted = JSON.stringify([filters, words, only, reply.columns]);
				map?.show(reply, wanted !== fitted);
				fitted = wanted;
			} else if (reply.type === "row" && reply.isForMap) {
				map?.describe(reply.index, pickDetailed(reply.row));
			} else if (reply.type === "exported") {
				saveFile(reply.blob, `${getFileName()}.${reply.format}`);
			} else if (reply.index === opening) {
				opening = undefined;
				showRow({
					columns: detailedColumns,
					row: pickDetailed(reply.row),
					change: reply.change,
					index: reply.index,
					count,
					search: current.search,
					column: clickedColumn === undefined ? undefined : detailed.indexOf(clickedColumn),
					pictures: current.pictures,
					key: reply.key,
					showHistory,
					go: (index) => {
						moveTo(index);
						openRow(index, clickedColumn);
					},
				});
				if (onOpenRow && isSettled()) {
					const line = reply.index + 1;
					linkedLine = line;
					markLinked();
					onOpenRow(line);
					onPanelClosed(() => onCloseRow?.(line));
				}
			}
		},
		setView: (next, link) => {
			const isSorted = JSON.stringify(next.sort) !== JSON.stringify(current.sort);
			search.show(next.search ?? "");
			const isRearranged = apply(next);
			if (isSorted) {
				scroller.scrollTop = 0;
			}
			if (isRearranged) {
				// The row is found once the rows arrive.
				linkedLine = link?.line;
				isToOpen = link?.isOpen === true;
			} else if (link?.isOpen || link?.line !== linkedLine) {
				goToRow(link);
			}
		},
		setOnly: (only) => {
			change({ ...current, only });
		},
		goToRow,
		step: (step) => {
			send({ type: "step", version, from: activeRow, step });
		},
		close: () => {
			openColumn?.close();
			valueMenu?.close();
			resize.disconnect();
			document.removeEventListener("keydown", onFindKey);
			map?.close();
			cancelAnimationFrame(frame);
		},
	};
}
