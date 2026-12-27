/** Turns a file's text into one or more tables. */
import { parseJson } from "../json.ts";
import { parseDelimited, sniffDelimiter } from "./delimited.ts";
import type { TextFormat } from "./format.ts";
import { parseYaml } from "./yaml.ts";

export type Cell = string | number | boolean | null;

/** How a sheet of a spreadsheet is shown. */
export interface SheetInfo {
	/**
	 * Whether a table was found in it, it doesn't look like one, or someone asked to see it all. The
	 * last two show every row, with letters for column names.
	 */
	shows: "table" | "no_table" | "whole";
	/** What is written above and below the table, starting with its title. */
	notes: Array<string>;
	/** Whether it is a cover, a list of contents or the like, in a file that has tables too. */
	isAside: boolean;
}

export interface Table {
	/** Set when a JSON file holds several lists, each shown as a tab. */
	name?: string;
	columns: Array<string>;
	rows: Array<Array<Cell>>;
	/** How many rows the file has, when it was too big to read them all. */
	totalRows?: number;
	/** Columns that aren't here, as they hold pictures or the like. */
	leftOut?: Array<string>;
	/** Set for a sheet of a spreadsheet. */
	sheet?: SheetInfo;
}

export type Json = string | number | boolean | null | Array<Json> | JsonObject;

interface JsonObject {
	[key: string]: Json;
}

const MAX_DEPTH = 3;
const MAX_FLAT_COLUMNS = 300;
const MAX_NESTED_LISTS = 20;

function isObject(value: Json): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toCell(value: Json | undefined): Cell {
	if (value === undefined || value === null) {
		return null;
	}
	if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
		return value;
	}
	return JSON.stringify(value);
}

export function uniqueNames(names: Array<string>, count: number): Array<string> {
	const seen = new Set<string>();
	return Array.from({ length: count }, (_, index) => {
		const name = names[index]?.trim() || `Column ${String(index + 1)}`;
		let unique = name;
		for (let copy = 2; seen.has(unique); copy += 1) {
			unique = `${name} (${String(copy)})`;
		}
		seen.add(unique);
		return unique;
	});
}

/** Makes a table from rows that each have only some of the columns. Empty columns are left out. */
export function tableOf(
	records: Array<Map<string, Cell>>,
	first: Array<string>,
	last: Array<string>,
): Table {
	const found = new Set<string>();
	for (const record of records) {
		for (const [name, value] of record) {
			if (value !== null && value !== "") {
				found.add(name);
			}
		}
	}
	const isPlaced = new Set([...first, ...last]);
	const columns = [
		...first.filter((name) => found.has(name)),
		...[...found].filter((name) => !isPlaced.has(name)),
		...last.filter((name) => found.has(name)),
	];
	const rows = records.map((record) => columns.map((name) => record.get(name) ?? null));
	return { columns, rows };
}

function delimitedTable(text: string, delimiter: string): Table {
	const [header = [], ...rows] = parseDelimited(text, delimiter);
	let width = header.length;
	for (const row of rows) {
		width = Math.max(width, row.length);
	}
	return { columns: uniqueNames(header, width), rows };
}

/** Lays nested objects out as columns such as address.town, down to a fixed depth. */
function flatten(
	source: JsonObject,
	depth: number,
	prefix = "",
	into: Map<string, Cell> = new Map(),
) {
	for (const [key, value] of Object.entries(source)) {
		const name = prefix + key;
		if (depth > 0 && isObject(value) && Object.keys(value).length > 0) {
			flatten(value, depth - 1, `${name}.`, into);
		} else {
			into.set(name, toCell(value));
		}
	}
	return into;
}

function objectRows(items: Array<Json>, depth: number): Table {
	const positions = new Map<string, number>();
	const rows = items.map((item) => {
		const fields = isObject(item) ? flatten(item, depth) : new Map([["value", toCell(item)]]);
		const row: Array<Cell> = [];
		for (const [name, value] of fields) {
			let position = positions.get(name);
			if (position === undefined) {
				position = positions.size;
				positions.set(name, position);
			}
			row[position] = value;
		}
		// Reading a hole in the array gives undefined, so fill them.
		return Array.from(row, (cell) => cell ?? null);
	});
	return { columns: [...positions.keys()], rows };
}

function listTable(items: Array<Json>): Table {
	if (items.length > 0 && items.every((item) => Array.isArray(item))) {
		const rows = items.map((item: Array<Json>) => item.map(toCell));
		let width = 0;
		for (const row of rows) {
			width = Math.max(width, row.length);
		}
		return { columns: uniqueNames([], width), rows };
	}
	const table = objectRows(items, MAX_DEPTH);
	// Objects used as lookups would otherwise become thousands of columns.
	return table.columns.length > MAX_FLAT_COLUMNS ? objectRows(items, 0) : table;
}

type Entry = [name: string, value: Json];

/** Finds the lists in an object, such as { "results": [...] } or { "wales": { "events": [...] } }. */
function findLists(entries: Array<Entry>): Array<[name: string, items: Array<Json>]> {
	const isList = (entry: Entry): entry is [string, Array<Json>] =>
		Array.isArray(entry[1]) && entry[1].length > 0;
	const lists = entries.filter(isList);
	if (lists.length > 0 || entries.length > MAX_NESTED_LISTS) {
		return lists;
	}
	const nested = entries.map(([name, value]) =>
		Object.entries(isObject(value) ? value : {})
			.filter(isList)
			.filter(([, items]) => items.some(isObject))
			.map(([inner, items]): [string, Array<Json>] => [`${name}.${inner}`, items]),
	);
	return nested.every((found) => found.length > 0) ? nested.flat() : [];
}

/** TopoJSON keeps each layer's shapes as references to shared lines, so show the rest of it. */
function topologyTables(objects: JsonObject): Array<Table> {
	const layers = Object.entries(objects).flatMap(([name, layer]): Array<Table> => {
		if (!isObject(layer)) {
			return [];
		}
		const shapes = Array.isArray(layer.geometries) ? layer.geometries : [layer];
		return [
			{
				name,
				...listTable(
					shapes.map((shape) =>
						isObject(shape)
							? Object.fromEntries(
									Object.entries(shape).filter(([key]) => key !== "arcs" && key !== "geometries"),
								)
							: shape,
					),
				),
			},
		];
	});
	return layers;
}

function jsonTables(value: Json): Array<Table> {
	if (Array.isArray(value)) {
		return [listTable(value)];
	}
	if (!isObject(value)) {
		return [{ columns: ["value"], rows: [[toCell(value)]] }];
	}

	const { type, objects = null } = value;
	if (type === "Topology" && isObject(objects)) {
		return topologyTables(objects);
	}

	const entries = Object.entries(value);
	const lists = findLists(entries);
	if (lists.length > 0) {
		return lists.map(([name, items]) => ({ name, ...listTable(items) }));
	}
	if (entries.length > 1 && entries.every(([, item]) => isObject(item))) {
		return [listTable(entries.map(([id, item]) => ({ id, ...(isObject(item) ? item : null) })))];
	}
	const fields = [...flatten(value, MAX_DEPTH)];
	return [{ columns: ["key", "value"], rows: fields.map(([key, cell]) => [key, cell]) }];
}

/** Reads JSON Lines, which has one item on each line. */
function parseLines(text: string): Array<Json> {
	return text.split("\n").flatMap((line) => (line.trim() === "" ? [] : [parseJson<Json>(line)]));
}

function readJson(text: string): Array<Table> {
	try {
		return jsonTables(parseJson<Json>(text));
	} catch (error) {
		// JSON Lines files are often named .json.
		try {
			return [listTable(parseLines(text))];
		} catch {
			throw error;
		}
	}
}

export function readTables(text: string, format: TextFormat): Array<Table> {
	if (format === "json") {
		return readJson(text);
	}
	if (format === "jsonl") {
		return [listTable(parseLines(text))];
	}
	if (format === "yaml") {
		return jsonTables(parseYaml(text));
	}
	return [delimitedTable(text, format === "tsv" ? "\t" : sniffDelimiter(text))];
}
