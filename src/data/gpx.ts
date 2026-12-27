/** Reads the places, routes and tracks in a GPX file. Each kind gets a table, and so do their points. */
import type { PlaceReader } from "./place-file.ts";
import { lineShape, SHAPE_COLUMNS, shapeCells } from "./shapes.ts";
import type { Position } from "./shapes.ts";
import { tableOf } from "./tables.ts";
import type { Cell, Table } from "./tables.ts";
import { attributesOf, textOf } from "./xml.ts";
import type { Element } from "./xml.ts";

type Row = Map<string, Cell>;

const POINT_COLUMNS = ["lat", "lon", "ele", "time"];

/** Adds everything known about something. Extensions, such as heart rates, can be nested. */
function describe(row: Row, { children }: Element): void {
	for (const child of children) {
		// Links are kept in an attribute.
		const link = attributesOf(child.tag).get("href");
		if (link === undefined && child.children.length > 0) {
			describe(row, child);
		} else {
			let { name } = child;
			for (let copy = 2; row.has(name); copy += 1) {
				name = `${child.name} (${String(copy)})`;
			}
			row.set(name, link ?? textOf(child));
		}
	}
}

/** The tracks or the routes in a file. */
class Lines {
	readonly rows: Array<Row> = [];
	readonly points: Array<Row> = [];
	#segments: Array<Array<Position>> = [[]];
	#newPoints: Array<Row> = [];
	readonly #word: string;

	constructor(word: string) {
		this.#word = word;
	}

	addPoint(row: Row): void {
		row.set("segment", this.#segments.length);
		this.#newPoints.push(row);
		const position = [Number(row.get("lon") || Number.NaN), Number(row.get("lat") || Number.NaN)];
		if (position.every(Number.isFinite)) {
			this.#segments.at(-1)?.push(position);
		}
	}

	endSegment(): void {
		this.#segments.push([]);
	}

	/** Its points only learn its name now, as they came first. */
	end(element: Element): void {
		const row: Row = new Map(shapeCells(this.#segments.flatMap(lineShape)));
		describe(row, element);
		const name = row.get("name") || `${this.#word} ${String(this.rows.length + 1)}`;
		row.set("name", name);
		this.rows.push(row);
		for (const point of this.#newPoints) {
			point.set(this.#word.toLowerCase(), name);
			this.points.push(point);
		}
		this.#segments = [[]];
		this.#newPoints = [];
	}

	tables(): Array<Table> {
		const [first] = this.points;
		const column = this.#word.toLowerCase();
		// These only help to tell points apart when there are several.
		const parts = [column, "segment"].filter((name) =>
			this.points.some((point) => point.get(name) !== first?.get(name)),
		);
		for (const point of this.points) {
			for (const name of [column, "segment"]) {
				if (!parts.includes(name)) {
					point.delete(name);
				}
			}
		}
		return [
			{ name: `${this.#word}s`, ...tableOf(this.rows, ["name"], SHAPE_COLUMNS) },
			{
				name: `${this.#word} points`,
				...tableOf(this.points, [...parts, "name", ...POINT_COLUMNS], []),
			},
		];
	}
}

export function createGpxReader(): PlaceReader {
	const waypoints: Array<Row> = [];
	const tracks = new Lines("Track");
	const routes = new Lines("Route");

	const readPoint = (element: Element): Row => {
		const { lat = null, lon = null } = Object.fromEntries(attributesOf(element.tag));
		const row: Row = new Map([
			["lat", lat],
			["lon", lon],
		]);
		describe(row, element);
		return row;
	};

	return {
		take: (element, parents) => {
			const { name } = element;
			if (name === "wpt") {
				waypoints.push(readPoint(element));
			} else if (name === "trkpt") {
				tracks.addPoint(readPoint(element));
			} else if (name === "rtept") {
				routes.addPoint(readPoint(element));
			} else if (name === "trkseg") {
				tracks.endSegment();
			} else if (name === "trk" && parents.length === 1) {
				tracks.end(element);
			} else if (name === "rte" && parents.length === 1) {
				routes.end(element);
			} else {
				return false;
			}
			return true;
		},
		finish: () => {
			const [trackLines, trackPoints] = tracks.tables();
			const [routeLines, routePoints] = routes.tables();
			const places = { name: "Waypoints", ...tableOf(waypoints, ["name", ...POINT_COLUMNS], []) };
			// Most files have a single track, whose points say far more than its one row does.
			return [places, trackLines, routeLines, trackPoints, routePoints]
				.filter((table) => table !== undefined && table.rows.length > 0)
				.toSorted((a, b) => Number(a.rows.length === 1) - Number(b.rows.length === 1));
		},
	};
}
