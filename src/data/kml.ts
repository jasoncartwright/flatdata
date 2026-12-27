/** Reads the places in a KML file, with a row for each and a column for everything known about them. */
import { htmlToText, readHtmlTable } from "./html.ts";
import type { HtmlTable } from "./html.ts";
import type { PlaceReader } from "./place-file.ts";
import { lineShape, SHAPE_COLUMNS, shapeCells } from "./shapes.ts";
import type { Position, Shape } from "./shapes.ts";
import { tableOf } from "./tables.ts";
import type { Cell } from "./tables.ts";
import { attributesOf, childOf, textOf } from "./xml.ts";
import type { Element } from "./xml.ts";

type Row = Map<string, Cell>;

interface Placemark {
	/** The names of the folders it is in, from the outside in. */
	folders: Array<string>;
	name: string;
	/** What the file says as data. */
	data: Row;
	/** As it is written, which is often HTML. */
	description: string;
	shapes: Array<Shape>;
}

const FOLDERS = new Set(["Document", "Folder"]);
/** How a place looks, rather than what it is. Snippets are a shorter copy of the description. */
const LOOKS = new Set(["visibility", "open", "styleUrl", "Snippet", "snippet"]);
const LAST_COLUMNS = ["description", "latitude", "longitude", "altitude", ...SHAPE_COLUMNS];
/** How ArcGIS writes a value that isn't there. */
const NOTHING = "<Null>";

/** Positions have spaces between them, and commas in them, though some files have spaces there too. */
function readPositions(text: string): Array<Position> {
	return text
		.replaceAll(/\s*,\s*/gu, ",")
		.split(/\s+/u)
		.flatMap((part): Array<Position> => {
			const [lng = Number.NaN, lat = Number.NaN, altitude = 0] = part
				.split(",")
				.map((number) => (number === "" ? Number.NaN : Number(number)));
			if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
				return [];
			}
			// Most files have a height of 0 for everything, as nobody measured it.
			return [altitude === 0 || Number.isNaN(altitude) ? [lng, lat] : [lng, lat, altitude]];
		});
}

function positionsIn(element: Element | undefined): Array<Position> {
	const coordinates = element && childOf(element, "coordinates");
	return coordinates ? readPositions(textOf(coordinates)) : [];
}

function shapesIn(element: Element): Array<Shape> {
	const { name, children } = element;
	if (name === "Point") {
		return positionsIn(element)
			.slice(0, 1)
			.map((coordinates) => ({ type: "Point", coordinates }));
	}
	if (name === "LineString" || name === "LinearRing") {
		return lineShape(positionsIn(element));
	}
	if (name === "Polygon") {
		const rings = ["outerBoundaryIs", "innerBoundaryIs"].flatMap((side) =>
			children
				.filter((child) => child.name === side)
				.flatMap((child) => child.children.map(positionsIn)),
		);
		const isArea = (rings[0]?.length ?? 0) > 2;
		return isArea
			? [{ type: "Polygon", coordinates: rings.filter((ring) => ring.length > 2) }]
			: [];
	}
	if (name === "Track") {
		// Positions recorded over time have spaces in them instead.
		const coords = children.filter((child) => child.name === "coord");
		return lineShape(
			coords.flatMap((child) => readPositions(textOf(child).replaceAll(/\s+/gu, ","))),
		);
	}
	return name === "MultiGeometry" || name === "MultiTrack" ? children.flatMap(shapesIn) : [];
}

function add(data: Row, name: string, value: string): void {
	if (name !== "" && value !== "" && value !== NOTHING && !data.has(name)) {
		data.set(name, value);
	}
}

/** Data can be written with or without saying beforehand what kind each value is. */
function readData(data: Row, element: Element): void {
	for (const child of element.children) {
		const name = attributesOf(child.tag).get("name") ?? child.name;
		const value = childOf(child, "value");
		if (child.name === "SchemaData") {
			readData(data, child);
		} else if (value) {
			add(data, name, htmlToText(textOf(value)));
		} else if (child.children.length === 0) {
			add(data, name, htmlToText(textOf(child)));
		}
	}
}

function readPlacemark(element: Element, parents: ReadonlyArray<Element>): Placemark {
	const place: Placemark = { folders: [], name: "", data: new Map(), description: "", shapes: [] };
	for (const folder of parents.filter(({ name }) => FOLDERS.has(name))) {
		const name = childOf(folder, "name");
		place.folders.push(name ? textOf(name) : "");
	}
	for (const child of element.children) {
		const { name, children } = child;
		if (name === "name") {
			place.name = htmlToText(textOf(child));
		} else if (name === "description") {
			place.description = textOf(child);
		} else if (name === "ExtendedData" || name === "TimeStamp" || name === "TimeSpan") {
			readData(place.data, child);
		} else if (children.length > 0) {
			place.shapes.push(...shapesIn(child));
		} else if (!LOOKS.has(name)) {
			add(place.data, name, attributesOf(child.tag).get("href") ?? textOf(child));
		}
	}
	return place;
}

/**
 * Uses the tables in descriptions if they are data, which have the same names in most of them. Others
 * are only there for the layout.
 */
function readDescriptions(places: Array<Placemark>): Array<HtmlTable> {
	const tables = places.map(({ description }) => readHtmlTable(description));
	const filled = tables.filter(({ pairs }) => pairs.length > 0);
	const names = new Set(filled.flatMap(({ pairs }) => pairs.map(([name]) => name)));
	const total = filled.reduce((count, { pairs }) => count + pairs.length, 0);
	return total * 2 >= names.size * filled.length
		? tables
		: places.map(({ description }) => ({ pairs: [], rest: description }));
}

/** What is left of a description without its data, or a second copy of the name. */
function shortDescription({ name, data }: Placemark, html: string): string {
	return htmlToText(html)
		.split("\n")
		.filter((line) => {
			const [, key = "", value = ""] = /^([^:]+):\s*(.*)$/u.exec(line) ?? [];
			return line !== name && (value === "" || data.get(key) !== value);
		})
		.join("\n");
}

/** Leaves out the folders that everything is in. */
function folderNames(places: Array<Placemark>): Array<string> {
	const [first] = places;
	const shared = (first?.folders ?? []).findIndex((name, index) =>
		places.some(({ folders }) => folders[index] !== name),
	);
	const start = shared === -1 ? (first?.folders.length ?? 0) : shared;
	return places.map(({ folders }) =>
		folders
			.slice(start)
			.filter((name) => name !== "")
			.join(" / "),
	);
}

function pointCells([shape]: Array<Shape>): Array<[column: string, cell: Cell]> {
	if (shape?.type !== "Point") {
		return [];
	}
	const [longitude = null, latitude = null, altitude = null] = shape.coordinates;
	return [
		["latitude", latitude],
		["longitude", longitude],
		["altitude", altitude],
	];
}

/** Data can have a name or a place of its own, which is only worth showing if it is different. */
function join(own: Row, data: Row): Row {
	const row = new Map(own);
	for (const [name, value] of data) {
		const taken = own.get(name) ?? "";
		if (taken === "") {
			row.set(name, value);
		} else if (String(taken) !== value) {
			row.set(`${name} (2)`, value);
		}
	}
	return row;
}

export function createKmlReader(): PlaceReader {
	const places: Array<Placemark> = [];
	return {
		take: (element, parents) => {
			if (element.name === "Placemark") {
				places.push(readPlacemark(element, parents));
				return true;
			}
			// Styles can be most of a file.
			return element.name === "Style" || element.name === "StyleMap";
		},
		finish: () => {
			if (places.length === 0) {
				return [];
			}
			const folders = folderNames(places);
			const descriptions = readDescriptions(places);
			// Points are easier to read as numbers in columns of their own.
			const arePoints = places.every(
				({ shapes }) => shapes.every(({ type }) => type === "Point") && shapes.length < 2,
			);
			const rows = places.map((place, index): Row => {
				const { name, data, shapes } = place;
				const { pairs, rest } = descriptions[index] ?? { pairs: [], rest: "" };
				for (const [column, value] of pairs) {
					add(data, column, value);
				}
				const description = shortDescription(place, rest);
				const own = new Map<string, Cell>([
					["name", name],
					["folder", folders[index] ?? ""],
					["description", description],
					...(arePoints ? pointCells(shapes) : shapeCells(shapes)),
				]);
				return join(own, data);
			});
			return [tableOf(rows, ["name", "folder"], LAST_COLUMNS)];
		},
	};
}
