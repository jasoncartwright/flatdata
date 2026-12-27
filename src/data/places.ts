/** Finds where the rows of a table are, from whichever columns hold it. */
import { CONVERT, isEmpty } from "./columns.ts";
import { parseJson } from "../json.ts";
import type { Cell, Json, Table } from "./tables.ts";

export interface Geometry {
	type: string;
	coordinates: unknown;
}

/** Which columns hold the locations. */
export type PlaceColumns =
	| { kind: "pair"; lat: string; lng: string }
	| { kind: "single"; column: string; isLngFirst: boolean }
	/** GeoJSON shapes, which are laid out as two columns such as geometry.type. */
	| { kind: "shape"; column: string };

export interface Places {
	columns: PlaceColumns;
	read: (row: Array<Cell>) => Geometry | undefined;
}

const SAMPLE = 500;
/** With fewer rows than this to go by, every row is read to find more. */
const MIN_SAMPLE = 100;
const SHAPES = new Set([
	"Point",
	"MultiPoint",
	"LineString",
	"MultiLineString",
	"Polygon",
	"MultiPolygon",
]);
const LAT_WORDS = ["latitude", "latt", "lat"];
const LNG_WORDS = ["longitude", "long", "lng", "lon"];
/** Column names that suggest a location. Others need numbers precise enough to be one. */
const PLACE_NAME = /geo|gps|coord|loc|point|position|centroid|centre|center|lat|lng|lon/iu;
const PRECISE = /\.\d{3}/u;
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;
/** Two numbers, with or without brackets, and perhaps a height after them. */
const TWO_NUMBERS = new RegExp(
	String.raw`^[(\[]?\s*(?<first>${NUMBER})(?:\s*[,;|]\s*|\s+)(?<second>${NUMBER})(?:(?:\s*[,;|]\s*|\s+)${NUMBER})?\s*[)\]]?$`,
	"iu",
);
/** Well-known text, such as POINT (-0.12 51.5). */
const WKT =
	/^(?:SRID=\d+;)?\s*(?<type>(?:MULTI)?(?:POINT|LINESTRING|POLYGON))\s*(?:ZM|Z|M)?\s*(?<body>\([\d\s.,()e+-]+\))$/iu;
const WKT_TYPES = new Map([...SHAPES].map((type) => [type.toUpperCase(), type]));

/** Shapes cut in two where the date changes are often a rounding error past it. */
const MAX_LNG = 180.0001;

/** 0,0 is in the sea off Ghana, and nearly always means that nobody filled it in. */
function isPlace(lng: number, lat: number): boolean {
	return Math.abs(lng) <= MAX_LNG && Math.abs(lat) <= 90 && (lng !== 0 || lat !== 0);
}

function pointAt(lng: number, lat: number): Geometry | undefined {
	return isPlace(lng, lat) ? { type: "Point", coordinates: [lng, lat] } : undefined;
}

function tryJson(text: string): Json | undefined {
	try {
		return parseJson<Json>(text);
	} catch {
		return undefined;
	}
}

/** Checks every position in a shape, as maps can't draw one that is partly missing. */
function isShape(coordinates: Json | undefined): boolean {
	if (!Array.isArray(coordinates) || coordinates.length === 0) {
		return false;
	}
	const [first, second] = coordinates;
	return typeof first === "number" && typeof second === "number"
		? isPlace(first, second)
		: coordinates.every(isShape);
}

const DEPTHS: Record<string, number> = {
	Point: 1,
	MultiPoint: 2,
	LineString: 2,
	MultiLineString: 3,
	Polygon: 3,
	MultiPolygon: 4,
};

function depthOf(value: Json | undefined): number {
	return Array.isArray(value) ? 1 + depthOf(value[0]) : 0;
}

function toShape(type: Json | undefined, coordinates: Json | undefined): Geometry | undefined {
	return typeof type === "string" &&
		SHAPES.has(type) &&
		depthOf(coordinates) === DEPTHS[type] &&
		isShape(coordinates)
		? { type, coordinates }
		: undefined;
}

function readWkt(text: string): Geometry | undefined {
	const { type = "", body = "" } = WKT.exec(text)?.groups ?? {};
	const name = WKT_TYPES.get(type.toUpperCase());
	if (name === undefined) {
		return undefined;
	}
	const positions = body
		.replaceAll(/[^(),]+/gu, (part) => {
			const numbers = part.trim().split(/\s+/u).map(Number);
			return part.trim() === "" ? "" : JSON.stringify(numbers.slice(0, 2));
		})
		.replaceAll("(", "[")
		.replaceAll(")", "]");
	const parsed = tryJson(positions);
	if (!Array.isArray(parsed)) {
		return undefined;
	}
	if (name === "Point") {
		return toShape(name, parsed[0]);
	}
	// The points of a MULTIPOINT may each have brackets of their own.
	const isWrapped = name === "MultiPoint" && depthOf(parsed) === 3;
	return toShape(name, isWrapped ? parsed.flat() : parsed);
}

function readGeoJson(text: string): Geometry | undefined {
	const value = tryJson(text);
	if (typeof value !== "object" || value === null) {
		return undefined;
	}
	if ("geometry" in value) {
		return readGeoJson(JSON.stringify(value.geometry));
	}
	return "type" in value && "coordinates" in value
		? toShape(value.type, value.coordinates)
		: undefined;
}

function twoNumbers(cell: Cell | undefined): [number, number] | undefined {
	const { first, second } = TWO_NUMBERS.exec(String(cell ?? "").trim())?.groups ?? {};
	return first === undefined || second === undefined ? undefined : [Number(first), Number(second)];
}

function readSingle(cell: Cell | undefined, isLngFirst: boolean): Geometry | undefined {
	const text = String(cell ?? "").trim();
	if (text.startsWith("{")) {
		return readGeoJson(text);
	}
	const numbers = twoNumbers(text);
	if (!numbers) {
		return readWkt(text);
	}
	const [first, second] = numbers;
	return isLngFirst ? pointAt(first, second) : pointAt(second, first);
}

function sampleOf({ rows }: Table, hasValue: (row: Array<Cell>) => boolean): Array<Array<Cell>> {
	// Reading every row of a long file for each of its columns is slow. So this looks in evenly
	// spaced parts of it, and takes the first row in each that has a value.
	const gap = Math.max(1, Math.floor(rows.length / SAMPLE));
	const found: Array<Array<Cell>> = [];
	for (let start = 0; start < rows.length; start += gap) {
		const end = Math.min(start + gap, rows.length);
		for (let at = start; at < end; at += 1) {
			const row = rows[at];
			if (row && hasValue(row)) {
				found.push(row);
				break;
			}
		}
	}
	if (gap === 1 || found.length >= MIN_SAMPLE) {
		return found;
	}
	const filled = rows.filter(hasValue);
	const step = Math.max(1, Math.floor(filled.length / SAMPLE));
	return filled.filter((_, index) => index % step === 0);
}

function indexOfWord(name: string, words: Array<string>): number {
	return name.toLowerCase().search(new RegExp(words.join("|"), "u"));
}

/** Whether a column of two numbers starts with the longitude. */
function startsWithLng(table: Table, index: number): boolean {
	const cells = sampleOf(table, (row) => !isEmpty(row[index])).map((row) => row[index]);
	const pairs = cells.flatMap((cell) => {
		const numbers = twoNumbers(cell);
		return numbers ? [numbers] : [];
	});
	// Only a longitude can be past 90.
	const first = pairs.filter(([value]) => Math.abs(value) > 90).length;
	const second = pairs.filter(([, value]) => Math.abs(value) > 90).length;
	if (first !== second) {
		return first > second;
	}
	const name = table.columns[index] ?? "";
	const lat = indexOfWord(name, LAT_WORDS);
	const lng = indexOfWord(name, LNG_WORDS);
	if (lat !== -1 && lng !== -1) {
		return lng < lat;
	}
	// Lists in square brackets come from JSON, where GeoJSON's order is the usual one.
	return cells.filter((cell) => String(cell).trim().startsWith("[")).length > cells.length / 2;
}

function pairOf({ columns }: Table, lat: string, lng: string): Places | undefined {
	const latIndex = columns.indexOf(lat);
	const lngIndex = columns.indexOf(lng);
	return latIndex === -1 || lngIndex === -1 || latIndex === lngIndex
		? undefined
		: {
				columns: { kind: "pair", lat, lng },
				read: (row) =>
					pointAt(CONVERT.number(row[lngIndex] ?? null), CONVERT.number(row[latIndex] ?? null)),
			};
}

function singleOf(table: Table, column: string, isLngFirst?: boolean): Places | undefined {
	const index = table.columns.indexOf(column);
	if (index === -1) {
		return undefined;
	}
	const isFirst = isLngFirst ?? startsWithLng(table, index);
	return {
		columns: { kind: "single", column, isLngFirst: isFirst },
		read: (row) => readSingle(row[index], isFirst),
	};
}

function shapeOf({ columns }: Table, column: string): Places | undefined {
	const type = columns.indexOf(`${column}.type`);
	const coordinates = columns.indexOf(`${column}.coordinates`);
	return type === -1 || coordinates === -1
		? undefined
		: {
				columns: { kind: "shape", column },
				read: (row) => toShape(row[type], tryJson(String(row[coordinates] ?? ""))),
			};
}

/**
 * Finds the columns a link names: "lat,lng" for two of them, or "location" for one that holds both.
 * After one, ",lat" or ",lng" says which comes first. Names can have commas in them too.
 */
export function placesFrom(table: Table, setting: string): Places | undefined {
	const whole = singleOf(table, setting) ?? shapeOf(table, setting);
	if (whole) {
		return whole;
	}
	for (let at = setting.indexOf(","); at !== -1; at = setting.indexOf(",", at + 1)) {
		const pair = pairOf(table, setting.slice(0, at), setting.slice(at + 1));
		if (pair) {
			return pair;
		}
	}
	const order = /^(?<column>.+),(?<first>lat|lng)$/su.exec(setting)?.groups;
	return order?.column === undefined
		? undefined
		: singleOf(table, order.column, order.first === "lng");
}

export function placesSetting(columns: PlaceColumns): string {
	if (columns.kind === "pair") {
		return `${columns.lat},${columns.lng}`;
	}
	return columns.kind === "shape"
		? columns.column
		: `${columns.column},${columns.isLngFirst ? "lng" : "lat"}`;
}

/** What is left of a name once each of these words is taken out, so that two halves can be matched. */
function keysOf(name: string, words: Array<string>): Array<string> {
	const lower = name.toLowerCase();
	return words.flatMap((word) => {
		const keys: Array<string> = [];
		for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
			keys.push(`${lower.slice(0, at)}#${lower.slice(at + word.length)}`);
		}
		return keys;
	});
}

interface Pair {
	lat: string;
	lng: string;
	key: string;
	/** Whether they are only called x and y, as charts have those too. */
	isVague: boolean;
}

/** Pairs such as lat and lng, store_lat and store_lng, or x and y. The plainest names come first. */
function namedPairs(columns: Array<string>): Array<Pair> {
	const pairUp = (latWords: Array<string>, lngWords: Array<string>, isVague: boolean) => {
		const byKey = new Map<string, string>();
		for (const name of columns) {
			for (const key of keysOf(name, lngWords)) {
				if (!byKey.has(key)) {
					byKey.set(key, name);
				}
			}
		}
		return columns.flatMap((lat) =>
			keysOf(lat, latWords).flatMap((key): Array<Pair> => {
				const lng = byKey.get(key);
				const isWord = !isVague || /^(?:.*[^a-z\d])?#$/u.test(key);
				return lng === undefined || lng === lat || !isWord ? [] : [{ lat, lng, key, isVague }];
			}),
		);
	};
	return [...pairUp(LAT_WORDS, LNG_WORDS, false), ...pairUp(["y"], ["x"], true)].toSorted(
		(a, b) => Number(a.isVague) - Number(b.isVague) || a.key.length - b.key.length,
	);
}

/** Whether at least half of the rows with something in these columns can be put on a map. */
function isMostlyPlaces(
	table: Table,
	{ read }: Places,
	indexes: Array<number>,
	needsPrecision: boolean,
): boolean {
	const sample = sampleOf(table, (row) => indexes.some((index) => !isEmpty(row[index])));
	const good = sample.filter(
		(row) =>
			read(row) !== undefined &&
			(!needsPrecision || indexes.some((index) => PRECISE.test(String(row[index])))),
	);
	return good.length > 0 && good.length * 2 >= sample.length;
}

/** Works out which columns say where each row is. Absent when none seem to. */
export function findPlaces(table: Table): Places | undefined {
	const { columns } = table;
	for (const name of columns) {
		const places = name.endsWith(".coordinates")
			? shapeOf(table, name.slice(0, -".coordinates".length))
			: undefined;
		if (places && isMostlyPlaces(table, places, [columns.indexOf(name)], false)) {
			return places;
		}
	}
	for (const { lat, lng, isVague } of namedPairs(columns)) {
		const places = pairOf(table, lat, lng);
		const indexes = [columns.indexOf(lat), columns.indexOf(lng)];
		if (places && isMostlyPlaces(table, places, indexes, isVague)) {
			return places;
		}
	}
	for (const [index, name] of columns.entries()) {
		// Most columns are ruled out by their first value, without reading the rest.
		const first = table.rows.find((row) => !isEmpty(row[index]))?.[index];
		const text = String(first ?? "").trim();
		if (/^[\d([{.+-]|^(?:SRID|MULTI|POINT|LINESTRING|POLYGON)/iu.test(text)) {
			const places = singleOf(table, name);
			const isShapeText = /^[{a-z]/iu.test(text);
			const needsPrecision = !isShapeText && !PLACE_NAME.test(name);
			if (places && isMostlyPlaces(table, places, [index], needsPrecision)) {
				return places;
			}
		}
	}
	return undefined;
}
