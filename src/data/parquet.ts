/**
 * Reads Parquet files. They can be very big, but keep a list of their parts at the end, so only
 * the start of a big one is downloaded. This brings a library with it, so it is only imported to
 * open one.
 */
import { decompress } from "../../vendor/fzstd/index.mjs";
import { decompressBrotli } from "../../vendor/hyparquet-compressors/brotli.js";
import { gunzip } from "../../vendor/hyparquet-compressors/gzip.js";
import { decompressLz4, decompressLz4Raw } from "../../vendor/hyparquet-compressors/lz4.js";
import { parquetMetadataAsync, parquetRead, parquetSchema } from "../../vendor/hyparquet/index.js";
import type {
	ColumnMetaData,
	Compressors,
	FileMetaData,
	Raw,
	RowGroup,
	SchemaElement,
	SchemaTree,
} from "../../vendor/hyparquet/index.js";
import { LoadError } from "./load-error.ts";
import { converterFor, isOurs, isUnknown, nestedConverter, parsers } from "./parquet-values.ts";
import type { ByteRange, RangedFile } from "./ranged-file.ts";
import type { Cell, Table } from "./tables.ts";
import { uniqueNames } from "./headings.ts";

interface Size {
	/** As downloaded. */
	bytes: number;
	/** Once decompressed. */
	unpacked: number;
	/** Counts each item in a list. */
	values: number;
}

interface Limits extends Size {
	requests: number;
}

const MB = 1024 * 1024;
/** Files up to this size are read in full. */
const WHOLE: Limits = { bytes: 100 * MB, unpacked: 300 * MB, values: 10_000_000, requests: 100 };
/** How much is read of any that are bigger, which is less so that they open quickly. */
const PART: Limits = { bytes: 25 * MB, unpacked: 100 * MB, values: 5_000_000, requests: 50 };
/** Parts this close together are fetched in one go, along with what is between them. */
const MAX_GAP = MB;
/** Binary values longer than this on average are pictures, sound and the like. */
const MAX_BINARY = 1000;

const compressors: Compressors = {
	GZIP: (input, length) => gunzip(input, new Uint8Array(length)),
	BROTLI: decompressBrotli,
	ZSTD: (input) => decompress(input),
	LZ4: decompressLz4,
	LZ4_RAW: decompressLz4Raw,
};

interface Column {
	name: string;
	/** Where it is among the file's outermost columns, then the names that lead to it from there. */
	index: number;
	path: Array<string>;
	convert: (value: Raw) => Cell;
}

function chunksOf({ columns }: RowGroup): Array<ColumnMetaData> {
	return columns.flatMap(({ meta_data: data }) => (data ? [data] : []));
}

function keyOf(path: Array<string>): string {
	return path.join("\0");
}

/** Says whether something only groups other columns, and so can be laid out as columns itself. */
function isGroup({ children, element }: SchemaTree): boolean {
	const { repetition_type: repetition, converted_type: old, logical_type: type } = element;
	return children.length > 0 && repetition !== "REPEATED" && !old && !type;
}

function isBinary({ type, converted_type: old, logical_type: logical }: SchemaElement): boolean {
	return type === "BYTE_ARRAY" && !old && !logical;
}

/** Finds columns of pictures and the like. They are most of the file, and can't be shown. */
function findMedia(metadata: FileMetaData): Set<string> {
	const sizes = new Map<string, { unpacked: number; values: number }>();
	for (const { path_in_schema: path, ...chunk } of metadata.row_groups.flatMap(chunksOf)) {
		const key = keyOf(path);
		const { unpacked = 0, values = 0 } = sizes.get(key) ?? {};
		sizes.set(key, {
			unpacked: unpacked + Number(chunk.total_uncompressed_size),
			values: values + Number(chunk.num_values),
		});
	}
	const media = new Set<string>();
	const visit = ({ children }: SchemaTree): void => {
		const names = children.map(({ element }) => element.name);
		// Hugging Face keeps pictures and sound like this, however small they are.
		const isFile = names.length === 2 && names.includes("bytes") && names.includes("path");
		for (const child of children) {
			const { unpacked = 0, values = 0 } = sizes.get(keyOf(child.path)) ?? {};
			const isLong = unpacked > values * MAX_BINARY;
			if (isBinary(child.element) && (isLong || (isFile && child.element.name === "bytes"))) {
				media.add(keyOf(child.path));
			}
			visit(child);
		}
	};
	visit(parquetSchema(metadata));
	return media;
}

/** Leaves some columns out, along with any groups that had nothing else in them. */
function withoutColumns(metadata: FileMetaData, unwanted: Set<string>): FileMetaData {
	const keep = ({ children, element, path }: SchemaTree): Array<SchemaElement> => {
		if (children.length === 0) {
			return unwanted.has(keyOf(path)) ? [] : [element];
		}
		const kept = children.map(keep).filter((elements) => elements.length > 0);
		return kept.length === 0 ? [] : [{ ...element, num_children: kept.length }, ...kept.flat()];
	};
	return {
		...metadata,
		schema: keep(parquetSchema(metadata)),
		row_groups: metadata.row_groups.map((group) => ({
			...group,
			columns: group.columns.filter(
				({ meta_data: data }) => !data || !unwanted.has(keyOf(data.path_in_schema)),
			),
		})),
	};
}

/** Hides the types that hyparquet would round or refuse. */
function withPlainTypes(metadata: FileMetaData): FileMetaData {
	const ours = new Set<SchemaElement>();
	const visit = (tree: SchemaTree, isSingle: boolean): void => {
		if (isUnknown(tree.element) || (isSingle && isOurs(tree.element))) {
			ours.add(tree.element);
		}
		for (const child of tree.children) {
			const isRepeated = child.element.repetition_type === "REPEATED";
			visit(child, isSingle && !isRepeated && (child.children.length === 0 || isGroup(child)));
		}
	};
	visit(parquetSchema(metadata), true);
	return {
		...metadata,
		schema: metadata.schema.map((element) =>
			ours.has(element)
				? { ...element, converted_type: undefined, logical_type: undefined }
				: element,
		),
	};
}

function hasOnlySingles({ children, element }: SchemaTree): boolean {
	return children.length === 0 ? element.type !== "DOUBLE" : children.every(hasOnlySingles);
}

function layOut(schema: SchemaTree): Array<Column> {
	const visit = (tree: SchemaTree, index: number): Array<Column> => {
		const { children, element, path } = tree;
		if (isGroup(tree)) {
			return children.flatMap((child) => visit(child, index));
		}
		const isSingle = children.length === 0 && element.repetition_type !== "REPEATED";
		const convert = isSingle ? converterFor(element) : nestedConverter(hasOnlySingles(tree));
		return [{ name: path.join("."), index, path: path.slice(1), convert }];
	};
	return schema.children.flatMap(visit);
}

/** The names of columns that were left out, without the levels that lists add. */
function namesOf(schema: SchemaTree, unwanted: Set<string>): Array<string> {
	const isIn = ({ children, path }: SchemaTree): boolean =>
		children.length === 0 ? unwanted.has(keyOf(path)) : children.some(isIn);
	const visit = (tree: SchemaTree): Array<string> => {
		if (isGroup(tree)) {
			return tree.children.flatMap(visit);
		}
		return isIn(tree) ? [tree.path.join(".")] : [];
	};
	return schema.children.flatMap(visit);
}

function rangeOf(chunk: ColumnMetaData): ByteRange {
	const start = Number(chunk.dictionary_page_offset || chunk.data_page_offset);
	return { start, end: start + Number(chunk.total_compressed_size) };
}

/** Joins ranges that are next to each other, or nearly. */
function joinRanges(ranges: Array<ByteRange>): Array<ByteRange> {
	const joined: Array<ByteRange> = [];
	for (const { start, end } of ranges.toSorted((a, b) => a.start - b.start)) {
		const last = joined.at(-1);
		if (last && start - last.end <= MAX_GAP) {
			last.end = Math.max(last.end, end);
		} else {
			joined.push({ start, end });
		}
	}
	return joined;
}

function sizeOf(group: RowGroup): Size {
	const size = { bytes: 0, unpacked: 0, values: 0 };
	for (const chunk of chunksOf(group)) {
		size.bytes += Number(chunk.total_compressed_size);
		size.unpacked += Number(chunk.total_uncompressed_size);
		size.values += Number(chunk.num_values);
	}
	return size;
}

/** Counts how many groups of rows, from the first, can be read within the limits. */
function countFitting(groups: Array<RowGroup>, limits: Limits): number {
	const total = { bytes: 0, unpacked: 0, values: 0 };
	let requests = 0;
	let end = -Infinity;
	for (const [index, group] of groups.entries()) {
		const size = sizeOf(group);
		total.bytes += size.bytes;
		total.unpacked += size.unpacked;
		total.values += size.values;
		for (const range of joinRanges(chunksOf(group).map(rangeOf))) {
			requests += Math.abs(range.start - end) <= MAX_GAP ? 0 : 1;
			({ end } = range);
		}
		if (
			total.bytes > limits.bytes ||
			total.unpacked > limits.unpacked ||
			total.values > limits.values ||
			requests > limits.requests
		) {
			return index;
		}
	}
	return groups.length;
}

interface Plan {
	/** How many rows to read, from the first. */
	rows: number;
	/** What to download first. Absent when it is found out along the way. */
	ranges?: Array<ByteRange>;
}

function toPlan(groups: Array<RowGroup>, needsAll: boolean): Plan {
	const planFor = (count: number): Plan => {
		const chosen = groups.slice(0, count);
		let rows = 0;
		for (const group of chosen) {
			rows += Number(group.num_rows);
		}
		return { rows, ranges: joinRanges(chosen.flatMap(chunksOf).map(rangeOf)) };
	};
	if (countFitting(groups, WHOLE) === groups.length) {
		return planFor(groups.length);
	}
	if (needsAll) {
		throw new LoadError("too_large_to_compare");
	}
	const count = countFitting(groups, PART);
	const [first] = groups;
	if (count > 0 || !first) {
		return planFor(count);
	}

	// Even the first group is too much, so read some of it. That can only save on what is downloaded
	// if the file says where the pages in each group are.
	const size = sizeOf(first);
	const hasIndex = first.columns.every((column) => column.offset_index_offset !== undefined);
	const isSkipping = hasIndex && size.bytes > PART.bytes;
	if (size.bytes > WHOLE.bytes && !isSkipping) {
		throw new LoadError("too_large");
	}
	const share = Math.min(
		1,
		PART.unpacked / size.unpacked,
		PART.values / size.values,
		isSkipping ? PART.bytes / size.bytes : 1,
	);
	const rows = Math.max(1, Math.floor(Number(first.num_rows) * share));
	return isSkipping ? { rows } : { ...planFor(1), rows };
}

function valueAt(row: Array<Raw>, { index, path }: Column): Raw {
	let value = row[index];
	for (const name of path) {
		value =
			typeof value === "object" &&
			value !== null &&
			!Array.isArray(value) &&
			!(value instanceof Uint8Array)
				? value[name]
				: undefined;
	}
	return value;
}

export async function readParquet(file: RangedFile, needsAll: boolean): Promise<Table> {
	const found = await parquetMetadataAsync(file, { parsers });
	const all = { ...found, row_groups: found.row_groups.filter((group) => group.num_rows > 0n) };
	const media = findMedia(all);
	const wanted = withoutColumns(all, media);
	const columns = layOut(parquetSchema(wanted));
	if (columns.length === 0) {
		throw new LoadError("unreadable", "None of its columns hold text or numbers.");
	}

	const { rows: end, ranges } = toPlan(wanted.row_groups, needsAll);
	await (ranges && file.load(ranges));

	const metadata = withPlainTypes(wanted);
	const rows: Array<Array<Cell>> = [];
	for (const group of metadata.row_groups) {
		if (rows.length >= end) {
			break;
		}
		// One group at a time, so that only one is in memory twice.
		await parquetRead({
			file,
			metadata,
			rowStart: rows.length,
			rowEnd: Math.min(end, rows.length + Number(group.num_rows)),
			compressors,
			parsers,
			utf8: false,
			useOffsetIndex: ranges === undefined,
			onComplete: (read) => {
				for (const row of read) {
					rows.push(columns.map((column) => column.convert(valueAt(row, column))));
				}
			},
		});
	}

	const total = Number(found.num_rows);
	const names = columns.map(({ name }) => name);
	return {
		columns: uniqueNames(names, names.length),
		rows,
		...(rows.length < total ? { totalRows: total } : null),
		...(media.size > 0 ? { leftOut: namesOf(parquetSchema(all), media) } : null),
	};
}
