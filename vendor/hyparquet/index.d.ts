/** The parts of hyparquet that Flat Data uses. */
/** A value as it comes out of a file. */
export type Raw =
	| string
	| number
	| bigint
	| boolean
	| null
	| undefined
	| Uint8Array
	| Array<Raw>
	| { [name: string]: Raw };

export type TimeUnit = "MILLIS" | "MICROS" | "NANOS";

export interface LogicalType {
	type: string;
	scale?: number;
	unit?: TimeUnit;
	isAdjustedToUTC?: boolean;
}

export interface SchemaElement {
	name: string;
	type?: string;
	repetition_type?: "REQUIRED" | "OPTIONAL" | "REPEATED";
	num_children?: number;
	converted_type?: string;
	logical_type?: LogicalType;
	scale?: number;
}

export interface SchemaTree {
	children: Array<SchemaTree>;
	element: SchemaElement;
	path: Array<string>;
}

export interface ColumnMetaData {
	path_in_schema: Array<string>;
	num_values: bigint;
	total_uncompressed_size: bigint;
	total_compressed_size: bigint;
	data_page_offset: bigint;
	dictionary_page_offset?: bigint;
}

export interface ColumnChunk {
	meta_data?: ColumnMetaData;
	offset_index_offset?: bigint;
}

export interface RowGroup {
	columns: Array<ColumnChunk>;
	num_rows: bigint;
}

export interface FileMetaData {
	schema: Array<SchemaElement>;
	num_rows: bigint;
	row_groups: Array<RowGroup>;
}

export interface AsyncBuffer {
	byteLength: number;
	slice: (start: number, end?: number) => Promise<ArrayBuffer>;
}

export interface Parsers {
	timestampFromMilliseconds: (value: bigint | number) => Raw;
	timestampFromMicroseconds: (value: bigint) => Raw;
	timestampFromNanoseconds: (value: bigint) => Raw;
	dateFromDays: (days: number) => Raw;
	jsonFromBytes: (bytes: Uint8Array) => Raw;
	geometryFromBytes: (bytes: Uint8Array) => Raw;
	geographyFromBytes: (bytes: Uint8Array) => Raw;
}

export type Compressors = Record<string, (input: Uint8Array, length: number) => Uint8Array>;

export interface ReadOptions {
	file: AsyncBuffer;
	metadata: FileMetaData;
	rowStart: number;
	rowEnd: number;
	compressors: Compressors;
	parsers: Partial<Parsers>;
	utf8: boolean;
	useOffsetIndex: boolean;
	onComplete: (rows: Array<Array<Raw>>) => void;
}

export function parquetMetadataAsync(
	file: AsyncBuffer,
	options: { parsers: Partial<Parsers> },
): Promise<FileMetaData>;
export function parquetSchema(metadata: FileMetaData): SchemaTree;
export function parquetRead(options: ReadOptions): Promise<void>;
