import { describe, expect, it } from "vitest";

import { findPlaces, placesFrom, placesSetting } from "../src/data/places.ts";
import type { Geometry } from "../src/data/places.ts";
import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";

const LONDON = { type: "Point", coordinates: [-0.12, 51.5] };

function csv(...lines: Array<string>): Table {
	return readTables(lines.join("\n"), "tsv")[0] ?? { columns: [], rows: [] };
}

function first(table: Table): Geometry | undefined {
	return findPlaces(table)?.read(table.rows[0] ?? []);
}

function readShape(text: string): Geometry | undefined {
	return first(csv("id\tshape", `1\t${text}`));
}

describe("finding locations", () => {
	it.each([
		"lat\tlng",
		"Latitude\tLongitude",
		"LAT\tLON",
		"store_lat\tstore_long",
		"reclat\treclong",
		"latitude_wgs84\tlongitude_wgs84",
		"geo.lat\tgeo.lon",
	])("uses two columns called %s", (names) => {
		expect(first(csv(names, "51.5\t-0.12"))).toEqual(LONDON);
	});

	it("uses x and y only when they are precise enough to be a place", () => {
		expect(first(csv("x\ty", "-0.1234\t51.5012"))).toEqual({
			type: "Point",
			coordinates: [-0.1234, 51.5012],
		});
		expect(findPlaces(csv("x\ty", "1.5\t2", "3\t4"))).toBeUndefined();
		expect(findPlaces(csv("index\tyndey", "1.2345\t2.3456"))).toBeUndefined();
	});

	it("prefers the plainest of several pairs", () => {
		const table = csv("depot_lat\tdepot_lng\tlat\tlng", "1\t2\t51.5\t-0.12");
		expect(findPlaces(table)?.columns).toEqual({ kind: "pair", lat: "lat", lng: "lng" });
	});

	it.each([
		["latt_long", "51.5,-0.12"],
		["location", "(51.5, -0.12)"],
		["coords", "51.5 -0.12"],
		["lng_lat", "-0.12,51.5"],
		["coordinates", "[-0.12,51.5]"],
		["coordinates", "[-0.12,51.5,30]"],
		["shape", "POINT(-0.12 51.5)"],
		["shape", "SRID=4326;Point Z (-0.12 51.5 3)"],
		["shape", '{"type":"Point","coordinates":[-0.12,51.5]}'],
	])("uses one column called %s holding %s", (name, value) => {
		expect(first(csv(`id\t${name}`, `1\t${value}`))).toEqual(LONDON);
	});

	it("can tell the order from longitudes past 90", () => {
		expect(first(csv("id\tlocation", "1\t151.2,-33.9"))).toEqual({
			type: "Point",
			coordinates: [151.2, -33.9],
		});
	});

	it("reads other well-known text", () => {
		const ring = [
			[0, 1],
			[2, 3],
			[4, 5],
			[0, 1],
		];
		expect(readShape("POLYGON ((0 1, 2 3, 4 5, 0 1))")).toEqual({
			type: "Polygon",
			coordinates: [ring],
		});
		expect(readShape("MULTIPOLYGON (((0 1, 2 3, 4 5, 0 1)))")).toEqual({
			type: "MultiPolygon",
			coordinates: [[ring]],
		});
		expect(readShape("MULTIPOINT ((0 1), (2 3))")).toEqual({
			type: "MultiPoint",
			coordinates: ring.slice(0, 2),
		});
		expect(readShape("MULTIPOINT (0 1, 2 3)")).toEqual(readShape("MULTIPOINT ((0 1), (2 3))"));
		expect(readShape("POINT EMPTY")).toBeUndefined();
	});

	it("uses the shapes in GeoJSON", () => {
		const geometry = {
			type: "LineString",
			coordinates: [
				[-0.12, 51.5],
				[-0.13, 51.6],
			],
		};
		const text = JSON.stringify({
			type: "FeatureCollection",
			features: [
				{ type: "Feature", properties: { name: "A" }, geometry },
				{ type: "Feature", properties: { name: "B" }, geometry: null },
			],
		});
		const [table] = readTables(text, "json");
		expect(table && findPlaces(table)?.columns).toEqual({ kind: "shape", column: "geometry" });
		expect(table && first(table)).toEqual(geometry);
		expect(table && findPlaces(table)?.read(table.rows[1] ?? [])).toBeUndefined();
	});

	it("finds nothing in files without locations", () => {
		expect(findPlaces(csv("name\tscore", "A\t2-1", "B\t3,4"))).toBeUndefined();
		expect(findPlaces(csv("flat\tlong", "12\tyes"))).toBeUndefined();
		expect(findPlaces(csv("lat\tlng", "530000\t180000"))).toBeUndefined();
		expect(findPlaces(csv("lat\tlng", "\t"))).toBeUndefined();
		expect(findPlaces(csv("version\tdate", "1.234\t2024-01-02"))).toBeUndefined();
	});

	it("leaves out rows that are empty, wrong or at 0,0", () => {
		const table = csv("lat\tlng", "51.5\t-0.12", "\t", "0\t0", "95\t10", "51.5\t");
		const places = findPlaces(table) ?? placesFrom(table, "lat,lng");
		expect(table.rows.map((row) => places?.read(row) !== undefined)).toEqual([
			true,
			false,
			false,
			false,
			false,
		]);
	});
});

function long(cellFor: (index: number) => string): Table {
	return csv("id\tlocation", ...Array.from({ length: 5000 }, (_, at) => `r${at}\t${cellFor(at)}`));
}

describe("long files", () => {
	it("finds the few rows with a location, wherever they are", () => {
		const table = long((at) => (at > 4000 && at < 4010 ? "51.5,-0.12" : ""));
		expect(findPlaces(table)?.columns).toEqual({
			kind: "single",
			column: "location",
			isLngFirst: false,
		});
	});

	it("goes by all of the file, not just its start", () => {
		expect(findPlaces(long((at) => (at < 1000 ? "51.5,-0.12" : "none")))).toBeUndefined();
		expect(findPlaces(long((at) => (at < 1000 ? "0,0" : "51.5,-0.12")))).toBeDefined();
	});
});

describe("choosing the columns", () => {
	const table = csv("a,b\tc\tboth", "51.5\t-0.12\t51.5,-0.12");

	it("reads the names in a link, even with commas in them", () => {
		expect(placesFrom(table, "a,b,c")?.columns).toEqual({ kind: "pair", lat: "a,b", lng: "c" });
		expect(placesFrom(table, "both")?.read(table.rows[0] ?? [])).toEqual(LONDON);
		expect(placesFrom(table, "both,lng")?.read(table.rows[0] ?? [])).toEqual({
			type: "Point",
			coordinates: [51.5, -0.12],
		});
		expect(placesFrom(table, "nope,c")).toBeUndefined();
	});

	it("writes them back the same", () => {
		for (const setting of ["a,b,c", "both,lat", "both,lng"]) {
			const places = placesFrom(table, setting);
			expect(places && placesSetting(places.columns)).toBe(setting);
		}
	});
});
