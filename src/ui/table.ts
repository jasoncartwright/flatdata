/**
 * The table. Only the rows and columns on screen exist in the page, and rows are fetched from
 * the background thread in blocks as they come into view.
 */
import { splitRange } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import type { Arrangement, Reply, Request, TabInfo } from "../data/protocol.ts";
import type { Cell } from "../data/tables.ts";
import type { View } from "../view.ts";
import { formatCount, h } from "./dom.ts";
import { showRow } from "./row-details.ts";

const ROW_HEIGHT = 32;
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
const HEADER_EXTRAS = 64;
const TYPING_PAUSE_MS = 200;
const LINK = /^https?:\/\/\S+$/iu;

interface TableSettings {
	tab: number;
	info: TabInfo;
	view: View;
	send: (request: Request) => void;
	/** Called when sorting, filtering or pinning changes, so the address can be updated. */
	onChange: (view: View) => void;
}

export interface TableHandle {
	element: HTMLElement;
	receive: (reply: Reply) => void;
	close: () => void;
}

interface HeaderCell {
	element: HTMLElement;
	refresh: () => void;
	clear: () => void;
}

function columnWidth({ name, length }: Column): number {
	const wanted = Math.max(
		length * CHARACTER_WIDTH + CELL_PADDING,
		name.length * CHARACTER_WIDTH + HEADER_EXTRAS,
	);
	return Math.round(Math.min(Math.max(wanted, MIN_WIDTH), MAX_WIDTH));
}

function cellContent(value: Cell | undefined): Node | string {
	if (value === null || value === undefined) {
		return "";
	}
	const text = String(value);
	return LINK.test(text)
		? h("a", { href: text, target: "_blank", rel: "noopener noreferrer nofollow" }, text)
		: text;
}

export function createTable({ tab, info, view, send, onChange }: TableSettings): TableHandle {
	const { columns, rowCount } = info;
	const widths = columns.map(columnWidth);
	let current = view;
	let version = 0;
	let count = 0;
	let isReady = false;
	let activeRow = -1;
	let blocks = new Map<number, Array<Array<Cell>>>();
	const requested = new Set<number>();

	const summary = h("p", { class: "summary", role: "status" });
	const clearButton = h("button", { type: "button", class: "link-button" }, "Clear filters");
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
			role: "table",
			tabindex: 0,
			"aria-label": "Data",
			"aria-colcount": columns.length + 1,
		},
		canvas,
	);
	const element = h(
		"div",
		{ class: "table" },
		h("div", { class: "strip" }, summary, clearButton),
		scroller,
		empty,
	);

	// Columns are drawn as: row number, pinned column, a gap for those scrolled past, the rest.
	const pinnedIndex = (): number => columns.findIndex(({ name }) => name === current.pinned);
	const headerCells = new Map<number, HeaderCell>();
	const drawnRows = new Map<number, HTMLElement>();
	let drawnColumns = "";
	let unpinned: Array<number> = [];
	let lefts: Array<number> = [];

	const layOutColumns = (): void => {
		const pinned = pinnedIndex();
		unpinned = columns.map((_, index) => index).filter((index) => index !== pinned);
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
		drawnRows.clear();
		body.replaceChildren();
	};

	const activeFilters = (): number =>
		columns.filter(({ name }) => Object.hasOwn(current.filters, name)).length;

	const arrange = (): void => {
		version += 1;
		const arrangement: Arrangement = { tab, sort: current.sort, filters: current.filters };
		send({ type: "arrange", version, arrangement });
	};

	const change = (next: View): void => {
		const isOnlyPin = next.sort === current.sort && next.filters === current.filters;
		current = next;
		for (const cell of headerCells.values()) {
			cell.refresh();
		}
		if (isOnlyPin) {
			layOutColumns();
			schedule();
		} else {
			arrange();
		}
		onChange(current);
	};

	const setFilter = (name: string, value: string): void => {
		const { [name]: _, ...others } = current.filters;
		change({ ...current, filters: value === "" ? others : { ...others, [name]: value } });
	};

	const createFilter = ({ name, type }: Column): { element: HTMLElement; clear: () => void } => {
		const saved = Object.hasOwn(current.filters, name) ? (current.filters[name] ?? "") : "";
		const makeInput = (label: string, placeholder: string, value: string): HTMLInputElement =>
			h("input", {
				type: "text",
				"aria-label": `${name}: ${label}`,
				placeholder,
				value,
				autocomplete: "off",
				spellcheck: "false",
			});
		const [low, high] = splitRange(saved);
		const isDate = type === "date";
		const inputs =
			type === "text"
				? [makeInput("contains", "Filter", saved)]
				: [
						makeInput(isDate ? "from" : "minimum", isDate ? "From" : "Min", low),
						makeInput(isDate ? "to" : "maximum", isDate ? "To" : "Max", high),
					];
		const read = (): string => {
			const values = inputs.map((input) => input.value.trim());
			return values.every((value) => value === "") ? "" : values.join(",");
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const apply = (): void => {
			clearTimeout(timer);
			if (read() !== (current.filters[name] ?? "")) {
				setFilter(name, read());
			}
		};
		for (const input of inputs) {
			input.addEventListener("input", () => {
				clearTimeout(timer);
				timer = setTimeout(apply, TYPING_PAUSE_MS);
			});
			input.addEventListener("change", apply);
		}
		return {
			element: h("div", { class: "filter" }, ...inputs),
			clear: () => {
				clearTimeout(timer);
				for (const input of inputs) {
					input.value = "";
				}
			},
		};
	};

	const createHeaderCell = (index: number): HeaderCell => {
		const column = columns[index] ?? { name: "", type: "text", length: 0 };
		const { name, type } = column;
		const sortButton = h("button", { type: "button", class: "sort", title: name }, name);
		const pinButton = h("button", { type: "button", class: "pin" });
		const filter = createFilter(column);
		const cell = h(
			"div",
			{ class: `cell is-${type}`, role: "columnheader", "aria-colindex": index + 2 },
			h("div", { class: "heading" }, sortButton, pinButton),
			filter.element,
		);
		cell.style.width = `${String(widths[index])}px`;

		const refresh = (): void => {
			const sort = current.sort?.column === name ? current.sort : undefined;
			const direction = sort?.descending ? "descending" : "ascending";
			cell.setAttribute("aria-sort", sort ? direction : "none");
			const isPinned = current.pinned === name;
			cell.classList.toggle("is-pinned", isPinned);
			pinButton.setAttribute("aria-pressed", String(isPinned));
			pinButton.title = isPinned ? "Unpin column" : "Pin column";
			pinButton.setAttribute("aria-label", `Pin ${name}`);
		};
		sortButton.addEventListener("click", () => {
			const { sort } = current;
			if (sort?.column !== name) {
				change({ ...current, sort: { column: name, descending: false } });
			} else {
				change({
					...current,
					sort: sort.descending ? undefined : { column: name, descending: true },
				});
			}
			scroller.scrollTop = 0;
		});
		pinButton.addEventListener("click", () => {
			change({ ...current, pinned: current.pinned === name ? undefined : name });
			pinButton.focus();
		});
		refresh();
		return { element: cell, refresh, clear: filter.clear };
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
	const corner = h("div", {
		class: "gutter",
		role: "columnheader",
		"aria-label": "Row",
		"aria-colindex": 1,
	});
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
		const values = blocks.get(Math.floor(index / BLOCK))?.[index % BLOCK];
		const makeCell = (column: number, isPinned: boolean): HTMLElement => {
			const cell = h(
				"div",
				{
					class: `cell is-${columns[column]?.type ?? "text"}${isPinned ? " is-pinned" : ""}`,
					role: "cell",
					"aria-colindex": column + 2,
				},
				values ? cellContent(values[column]) : "",
			);
			cell.style.width = `${String(widths[column])}px`;
			return cell;
		};
		const spacer = h("div", { class: "gap", role: "presentation" });
		spacer.style.width = `${String(gap)}px`;
		const row = h(
			"div",
			{ class: "row", role: "row", id: `row-${String(index)}`, "aria-rowindex": index + 2 },
			h("div", { class: "gutter", role: "cell", "aria-colindex": 1 }, String(index + 1)),
			...(pinned === -1 ? [] : [makeCell(pinned, true)]),
			spacer,
			...visible.map((column) => makeCell(column, false)),
		);
		row.dataset.index = String(index);
		row.classList.toggle("is-loading", !values);
		row.classList.toggle("is-active", index === activeRow);
		row.classList.toggle("is-odd", index % 2 === 1);
		return row;
	};

	const viewport = (): { height: number; canvasHeight: number; scale: number } => {
		const height = Math.max(scroller.clientHeight - headerRow.offsetHeight, ROW_HEIGHT);
		const full = count * ROW_HEIGHT;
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
		const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - EXTRA_ROWS);
		const last = Math.min(count, Math.ceil((top + height) / ROW_HEIGHT) + EXTRA_ROWS);
		requestBlocks(first, last);

		for (const [index, row] of drawnRows) {
			if (index < first || index >= last) {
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
			row.style.transform = `translateY(${String(index * ROW_HEIGHT - top + scrollTop)}px)`;
		}
	};
	function schedule(): void {
		frame ||= requestAnimationFrame(draw);
	}

	const describe = (): void => {
		const filters = activeFilters();
		const total = formatCount(rowCount, "row");
		summary.textContent =
			filters === 0
				? `${total}, ${formatCount(columns.length, "column")}`
				: `${new Intl.NumberFormat().format(count)} of ${total}`;
		clearButton.hidden = filters === 0;
		empty.textContent = rowCount === 0 ? "This file has no rows." : "No rows match these filters.";
		empty.hidden = count > 0;
		scroller.setAttribute("aria-rowcount", String(count + 1));
	};

	const openRow = (index: number): void => {
		activeRow = index;
		for (const [position, row] of drawnRows) {
			row.classList.toggle("is-active", position === index);
		}
		send({ type: "row", version, index });
	};

	const scrollToRow = (index: number): void => {
		const { height, scale } = viewport();
		const top = scroller.scrollTop * scale;
		const start = index * ROW_HEIGHT;
		if (start < top) {
			scroller.scrollTop = start / scale;
		} else if (start + ROW_HEIGHT > top + height) {
			scroller.scrollTop = (start + ROW_HEIGHT - height) / scale;
		}
	};

	const moveTo = (index: number): void => {
		activeRow = Math.max(0, Math.min(index, count - 1));
		scrollToRow(activeRow);
		clearRows();
		draw();
		scroller.setAttribute("aria-activedescendant", `row-${String(activeRow)}`);
	};

	scroller.addEventListener("scroll", schedule, { passive: true });
	scroller.addEventListener("keydown", (event) => {
		if (event.target !== scroller || count === 0) {
			return;
		}
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			moveTo(activeRow + (event.key === "ArrowDown" ? 1 : -1));
		} else if (event.key === "Enter" && activeRow >= 0) {
			openRow(activeRow);
		}
	});
	body.addEventListener("click", (event) => {
		const target = event.target instanceof Element ? event.target : null;
		const row = target?.closest<HTMLElement>(".row");
		const isSelecting = getSelection()?.isCollapsed === false;
		if (row && !target?.closest("a") && !isSelecting) {
			openRow(Number(row.dataset.index));
		}
	});
	clearButton.addEventListener("click", () => {
		for (const cell of headerCells.values()) {
			cell.clear();
		}
		change({ ...current, filters: {} });
		scroller.focus();
	});
	const resize = new ResizeObserver(schedule);
	resize.observe(scroller);

	layOutColumns();
	arrange();

	return {
		element,
		receive: (reply) => {
			if (!("version" in reply) || reply.version !== version) {
				return;
			}
			if (reply.type === "arranged") {
				const { count: newCount } = reply;
				count = newCount;
				isReady = true;
				activeRow = -1;
				blocks = new Map();
				requested.clear();
				clearRows();
				describe();
				schedule();
			} else if (reply.type === "rows") {
				requested.delete(reply.block);
				if (blocks.size >= MAX_BLOCKS) {
					blocks.clear();
				}
				blocks.set(reply.block, reply.rows);
				for (const [index, row] of drawnRows) {
					if (Math.floor(index / BLOCK) === reply.block) {
						row.remove();
						drawnRows.delete(index);
					}
				}
				schedule();
			} else {
				showRow({
					columns,
					row: reply.row,
					index: reply.index,
					count,
					go: (index) => {
						moveTo(index);
						openRow(index);
					},
				});
			}
		},
		close: () => {
			resize.disconnect();
			cancelAnimationFrame(frame);
		},
	};
}
