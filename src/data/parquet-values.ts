/** Turns what a Parquet file holds into values for cells. */
import type { Parsers, Raw, SchemaElement } from "../../vendor/hyparquet/index.js";
import { wkbToGeojson } from "../../vendor/hyparquet/wkb.js";
import type { Cell, Json } from "./tables.ts";

/** Numbers with more digits than this can't be held exactly, so they are kept as text. */
const MAX_DIGITS = 15;
const DAY = 86_400_000;
const DIGITS = { MILLIS: 3, MICROS: 6, NANOS: 9 };
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000E-\u001F]/u;
const strict = new TextDecoder("utf-8", { fatal: true });

/** Files don't always say which of their columns hold text, so anything that reads as text is. */
function bytesToText(bytes: Uint8Array): string {
	try {
		const text = strict.decode(bytes);
		if (!CONTROL.test(text)) {
			return text;
		}
	} catch {
		// Not text.
	}
	return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function toIso(milliseconds: number): string | undefined {
	const date = new Date(milliseconds);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Splits a count of, say, microseconds into whole seconds and what is left, such as ".25". */
function splitSeconds(count: bigint, digits: number): [seconds: bigint, fraction: string] {
	const unit = 10n ** BigInt(digits);
	const rest = ((count % unit) + unit) % unit;
	const fraction = String(rest).padStart(digits, "0").replace(/0+$/u, "");
	return [(count - rest) / unit, fraction === "" ? "" : `.${fraction}`];
}

function timestamp(value: bigint | number, digits: number): string {
	const [seconds, fraction] = splitSeconds(BigInt(value), digits);
	const iso = toIso(Number(seconds) * 1000);
	return iso === undefined ? String(value) : iso.replace(".000Z", fraction).replace("T", " ");
}

function geometry(bytes: Uint8Array): Raw {
	try {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		return wkbToGeojson({ view, offset: 0 });
	} catch {
		return bytes;
	}
}

/** Used in place of hyparquet's own, which make dates that lose anything under a millisecond. */
export const parsers: Partial<Parsers> = {
	timestampFromMilliseconds: (value) => timestamp(value, DIGITS.MILLIS),
	timestampFromMicroseconds: (value) => timestamp(value, DIGITS.MICROS),
	timestampFromNanoseconds: (value) => timestamp(value, DIGITS.NANOS),
	dateFromDays: (days) => toIso(days * DAY)?.replace(/T.*/u, "") ?? String(days),
	jsonFromBytes: bytesToText,
	geometryFromBytes: geometry,
	geographyFromBytes: geometry,
};

function timeOfDay(value: bigint | number, digits: number): string {
	const [seconds, fraction] = splitSeconds(BigInt(value), digits);
	return `${toIso(Number(seconds) * 1000)?.slice(11, 19) ?? ""}${fraction}`;
}

/** Finds the shortest number that is the same once stored in 32 bits, so 0.1 isn't 0.10000000149. */
function shorten(value: number): number {
	for (let precision = 6; precision < 9; precision += 1) {
		const short = Number(value.toPrecision(precision));
		if (Math.fround(short) === value) {
			return short;
		}
	}
	return value;
}

function fromNumber(value: number, isSingle: boolean): number | null {
	if (Number.isNaN(value)) {
		return null;
	}
	return isSingle && !Number.isInteger(value) ? shorten(value) : value;
}

function fromBigInt(value: bigint): number | string {
	const number = Number(value);
	return Number.isSafeInteger(number) ? number : String(value);
}

function toBigInt(value: Raw): bigint | undefined {
	if (value instanceof Uint8Array) {
		let total = 0n;
		for (const byte of value) {
			total = total * 256n + BigInt(byte);
		}
		return BigInt.asIntN(value.length * 8, total);
	}
	return typeof value === "bigint" || typeof value === "number" ? BigInt(value) : undefined;
}

function decimal(value: Raw, scale: number): Cell {
	const whole = toBigInt(value);
	if (whole === undefined) {
		return null;
	}
	const digits = String(whole < 0n ? -whole : whole).padStart(scale + 1, "0");
	const at = digits.length - scale;
	const fraction = digits.slice(at).replace(/0+$/u, "");
	const text = `${whole < 0n ? "-" : ""}${digits.slice(0, at)}${fraction === "" ? "" : `.${fraction}`}`;
	return at + fraction.length <= MAX_DIGITS ? Number(text) : text;
}

function toJson(value: Raw, isSingle: boolean): Json {
	if (value === null || value === undefined) {
		return null;
	}
	if (typeof value === "string" || typeof value === "boolean") {
		return value;
	}
	if (typeof value === "number") {
		return fromNumber(value, isSingle);
	}
	if (typeof value === "bigint") {
		return fromBigInt(value);
	}
	if (value instanceof Uint8Array) {
		return bytesToText(value);
	}
	if (Array.isArray(value)) {
		return value.map((item) => toJson(item, isSingle));
	}
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [key, toJson(item, isSingle)]),
	);
}

/** For lists, maps and anything else that is shown as JSON. */
export function nestedConverter(isSingle: boolean): (value: Raw) => Cell {
	return (value) => {
		const json = toJson(value, isSingle);
		return typeof json === "object" && json !== null ? JSON.stringify(json) : json;
	};
}

/** Types that are left for converterFor to read, as hyparquet rounds them or can't read them. */
export function isOurs({ converted_type: old, logical_type: type }: SchemaElement): boolean {
	return old === "DECIMAL" || type?.type === "DECIMAL";
}

/** Types that hyparquet stops at. Without their names, they are read as bytes. */
export function isUnknown({ converted_type: old }: SchemaElement): boolean {
	return old === "BSON" || old === "INTERVAL";
}

/** For a column that holds one value in each row. */
export function converterFor(element: SchemaElement): (value: Raw) => Cell {
	const { type, scale, converted_type: old, logical_type: logical } = element;
	if (isOurs(element)) {
		const places = scale ?? (logical?.type === "DECIMAL" ? logical.scale : undefined) ?? 0;
		return (value) => decimal(value, places);
	}
	if (logical?.type === "TIME" || old === "TIME_MILLIS" || old === "TIME_MICROS") {
		const unit = old === "TIME_MILLIS" ? "MILLIS" : "MICROS";
		const digits = DIGITS[(logical?.type === "TIME" ? logical.unit : undefined) ?? unit];
		return (value) =>
			typeof value === "bigint" || typeof value === "number" ? timeOfDay(value, digits) : null;
	}
	if (logical?.type === "TIMESTAMP" && logical.isAdjustedToUTC === true) {
		return (value) => (typeof value === "string" ? `${value}Z` : null);
	}
	return nestedConverter(type === "FLOAT");
}
