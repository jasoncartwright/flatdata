import { describe, expect, it } from "vitest";

import { formatOf, guessFormat, isDataFile } from "../src/data/format.ts";
import { htmlToText, readHtmlTable } from "../src/data/html.ts";
import { findPlaces } from "../src/data/places.ts";
import { readFile } from "../src/data/read.ts";
import type { Cell, Table } from "../src/data/tables.ts";
import { readElements, textOf } from "../src/data/xml.ts";
import { zip } from "./make-zip.ts";

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';

async function read(content: BlobPart, name: string): Promise<Array<Table>> {
	const { tables } = await readFile(new File([content], name), { format: formatOf(name) });
	return tables;
}

/** The rows of a KML file, as objects without their empty values. */
async function placesIn(xml: string): Promise<Array<Record<string, Cell>>> {
	const [table] = await read(`${DECLARATION}<kml><Document>${xml}</Document></kml>`, "x.kml");
	const { columns = [], rows = [] } = table ?? {};
	return rows.map((row) =>
		Object.fromEntries(
			columns.flatMap((name, index): Array<[string, Cell]> => {
				const cell = row[index] ?? null;
				return cell === null || cell === "" ? [] : [[name, cell]];
			}),
		),
	);
}

function point(name: string, inside = "", coordinates = "-0.12,51.5,0"): string {
	return `<Placemark><name>${name}</name>${inside}<Point><coordinates>${coordinates}</coordinates></Point></Placemark>`;
}

function folder(name: string, inside: string): string {
	return `<Folder><name>${name}</name>${inside}</Folder>`;
}

function mark(shape: string): string {
	return `<Placemark>${shape}</Placemark>`;
}

function htmlTable(name: string, homes: string): string {
	return `<description><![CDATA[<table><tr><td>${name}</td></tr><tr><td>Homes</td><td>${homes}</td></tr><tr><td>Band</td><td>&lt;Null&gt;</td></tr></table>]]></description>`;
}

function layoutTable(left: string, right: string): string {
	return `<description>&lt;table>&lt;tr>&lt;td>${left}&lt;/td>&lt;td>${right}&lt;/td>&lt;/tr>&lt;/table></description>`;
}

function dataValue(name: string, value: string): string {
	return `<ExtendedData><Data name="${name}"><value>${value}</value></Data></ExtendedData>`;
}

const HERE = { latitude: 51.5, longitude: -0.12 };
const RING = "<LinearRing><coordinates>0,1 2,1 2,3 0,1</coordinates></LinearRing>";
const CORNERS = [
	[0, 1],
	[2, 1],
	[2, 3],
	[0, 1],
];

describe("XML", () => {
	it("can have anything in quotes, comments and CDATA", () => {
		const names: Array<string> = [];
		const root = readElements(
			`<!DOCTYPE a><a><!-- <b> --><x:b y="1>2" z='"'/><c><![CDATA[<d> & ]]>&amp;<e>f</e></c ></a>`,
			({ name }) => {
				names.push(name);
				return false;
			},
		);
		expect(names).toEqual(["b", "e", "c", "a"]);
		expect(root?.children.map(textOf)).toEqual(["", "<d> & &f"]);
	});

	it("can have elements that nobody closed, but not end early", () => {
		const root = readElements("<a><b><c>1</b><b>2</b></x></a>", () => false);
		expect(root?.children.map(({ name }) => name)).toEqual(["b", "b"]);
		for (const cut of ["<a><b>1</b>", "<a><b", '<a b="', "<a><!-- "]) {
			expect(() => readElements(cut, () => false)).toThrow("damaged or incomplete");
		}
	});
});

describe("HTML in values", () => {
	it("becomes plain text", () => {
		expect(htmlToText("a < b &  c\n   d")).toBe("a < b &  c\nd");
		expect(htmlToText("<style>p{}</style><p>One&nbsp;<b>two</b><br/>6&deg;S</p><p>Three")).toBe(
			"One two\n6°S\nThree",
		);
		expect(
			htmlToText(
				'<img src="https://a.example/b.png"><a href="https://a.example/">Site</a> <a href="#x">Top</a>',
			),
		).toBe("https://a.example/b.png Site https://a.example/ Top");
	});

	it("can hold a table of names and values, however it is nested", () => {
		const { pairs, rest } = readHtmlTable(
			"<table><tr><td>Leeds</td></tr><tr><td><table><tr><td>Homes:</td><td>10</td></tr><tr><th>Band</th><td></td></tr></table></td></tr></table>",
		);
		expect(pairs).toEqual([
			["Homes", "10"],
			["Band", ""],
		]);
		expect(htmlToText(rest)).toBe("Leeds");
	});
});

describe("KML files", () => {
	it("are known by name, or by what is in them", () => {
		expect(["a/b.KML", "b.kmz", "c.gpx", "c.gpx.gz"].map(formatOf)).toEqual(
			Array.from({ length: 4 }, () => "places"),
		);
		expect(isDataFile("a/b.kmz")).toBe(true);
		expect(guessFormat("application/vnd.google-earth.kml+xml", "")).toBe("places");
		expect(guessFormat("text/xml", `${DECLARATION}<!-- Hi -->\n<kml xmlns="x">`)).toBe("places");
		expect(guessFormat("text/plain", "<gpx>")).toBe("places");
		expect(guessFormat("text/plain", "kml,gpx\n1,2")).toBe("csv");
	});

	it("have a row for each place, with its data as columns", async () => {
		const [table] = await read(
			`<kml><Folder>${point("A", '<ExtendedData><Data name="homes"><displayName>Homes</displayName><value>10</value></Data></ExtendedData>')}${point("B &amp; C", '<description>Big</description><TimeStamp><when>2024-01-02</when></TimeStamp><address>1 High St</address><ExtendedData><SchemaData schemaUrl="#a"><SimpleData name="band">A</SimpleData></SchemaData></ExtendedData>', " 1.5, 52 ,30 ")}</Folder></kml>`,
			"x.kml",
		);
		expect(table).toEqual({
			columns: [
				"name",
				"homes",
				"when",
				"address",
				"band",
				"description",
				"latitude",
				"longitude",
				"altitude",
			],
			rows: [
				["A", "10", null, null, null, "", 51.5, -0.12, null],
				["B & C", null, "2024-01-02", "1 High St", "A", "Big", 52, 1.5, 30],
			],
		});
		expect(table && findPlaces(table)?.columns).toEqual({
			kind: "pair",
			lat: "latitude",
			lng: "longitude",
		});
	});

	it("say which folder places are in, when there are several", async () => {
		const north = folder("North", point("A") + folder("Coast", point("B")));
		const places = await placesIn(folder("All", north + folder("South", point("C"))));
		expect(places.map((place) => place.folder)).toEqual(["North", "North / Coast", "South"]);
		expect(await placesIn(folder("All", point("A")))).toEqual([{ name: "A", ...HERE }]);
	});

	it("can have lines and areas, which go on the map", async () => {
		const inner = `<innerBoundaryIs>${RING}</innerBoundaryIs>`;
		const outer = `<outerBoundaryIs>${RING}</outerBoundaryIs>`;
		const line = "<LineString><coordinates>0,1,5 2,3,0</coordinates></LineString>";
		const label = "<Point><coordinates>1,2</coordinates></Point>";
		const area = `<Polygon>${inner}${outer}</Polygon>`;
		const [table] = await read(
			`<kml>${[
				line,
				area,
				`<MultiGeometry>${label}${area}</MultiGeometry>`,
				`<MultiGeometry>${line}<MultiGeometry>${line}</MultiGeometry></MultiGeometry>`,
				"<gx:Track><when>2024</when><gx:coord>0 1 5</gx:coord><gx:coord>2 3 0</gx:coord></gx:Track>",
				label,
				"<Polygon><outerBoundaryIs><LinearRing><coordinates/></LinearRing></outerBoundaryIs></Polygon>",
			]
				.map(mark)
				.join("")}</kml>`,
			"x.kml",
		);
		const places = table && findPlaces(table);
		const path = [
			[0, 1, 5],
			[2, 3],
		];
		expect(table?.rows.map((row) => places?.read(row))).toEqual([
			{ type: "LineString", coordinates: path },
			{ type: "Polygon", coordinates: [CORNERS, CORNERS] },
			{ type: "Polygon", coordinates: [CORNERS, CORNERS] },
			{ type: "MultiLineString", coordinates: [path, path] },
			{ type: "LineString", coordinates: path },
			{ type: "Point", coordinates: [1, 2] },
			undefined,
		]);
	});

	it("can keep their data in an HTML table", async () => {
		expect(
			await placesIn(
				point("Leeds", htmlTable("Leeds", "1")) + point("York", htmlTable("York", "2")),
			),
		).toEqual([
			{ name: "Leeds", Homes: "1", ...HERE },
			{ name: "York", Homes: "2", ...HERE },
		]);
	});

	it("keep tables that are only for layout as text", async () => {
		const places = await placesIn(
			["a", "b", "c"].map((name) => point(name, layoutTable(`Go ${name}`, "now"))).join(""),
		);
		expect(places.map(({ description }) => description)).toEqual([
			"Go a now",
			"Go b now",
			"Go c now",
		]);
	});

	it("don't say the same thing twice", async () => {
		const description = "<description><![CDATA[homes: 10<br>Lovely]]></description>";
		expect(
			await placesIn(
				point("A", description + dataValue("homes", "10")) +
					point("B", dataValue("name", "B")) +
					point("C", dataValue("name", "Sea")),
			),
		).toEqual([
			{ name: "A", homes: "10", description: "Lovely", ...HERE },
			{ name: "B", ...HERE },
			{ name: "C", "name (2)": "Sea", ...HERE },
		]);
	});

	it("can be zipped, whatever they are called", async () => {
		const xml = `<kml>${point("A")}</kml>`;
		const files = { "files/more.kml": "<kml/>", "files/a.png": "x", "doc.kml": xml };
		const bytes = await zip(files);
		const expected = await read(xml, "x.kml");
		expect(await read(bytes, "x.kmz")).toEqual(expected);
		expect(await read(bytes, "x.kml")).toEqual(expected);
		expect(await read(xml, "x.kmz")).toEqual(expected);
		expect(await read(await zip({ "a/x.kml": xml }), "x.zip")).toEqual(expected);
	});

	it("say so when there is nothing in them, or they are something else", async () => {
		const link =
			"<kml><NetworkLink><Link><href>https://a.example/</href></Link></NetworkLink></kml>";
		await expect(read(link, "x.kml")).rejects.toMatchObject({ code: "no_places" });
		await expect(read(await zip({ "a.png": "x" }), "x.kmz")).rejects.toMatchObject({
			code: "no_places",
		});
		await expect(read("<rss></rss>", "x.kml")).rejects.toMatchObject({
			code: "unreadable",
			message: "It isn't KML or GPX.",
		});
		await expect(read("<kml><Document>", "x.kml")).rejects.toMatchObject({ code: "unreadable" });
	});
});

function track(name: string, ...segments: Array<Array<[lat: number, lon: number]>>): string {
	const parts = segments.map((points) => {
		const inside = points.map(
			([lat, lon], index) =>
				`<trkpt lat="${lat}" lon="${lon}"><ele>${index}</ele><extensions><x:More><x:hr>${100 + index}</x:hr></x:More></extensions></trkpt>`,
		);
		return `<trkseg>${inside.join("")}</trkseg>`;
	});
	return `<trk>${name}${parts.join("")}</trk>`;
}

describe("GPX files", () => {
	it("open on the points of a single track, with what was recorded at each", async () => {
		const tables = await read(
			`<gpx><metadata><name>Mine</name></metadata>${track("<name>Run</name><type>running</type>", [
				[51.5, -0.12],
				[51.6, -0.13],
			])}</gpx>`,
			"x.gpx",
		);
		expect(tables).toEqual([
			{
				name: "Track points",
				columns: ["lat", "lon", "ele", "hr"],
				rows: [
					["51.5", "-0.12", "0", "100"],
					["51.6", "-0.13", "1", "101"],
				],
			},
			{
				name: "Tracks",
				columns: ["name", "type", "geometry.type", "geometry.coordinates"],
				rows: [["Run", "running", "LineString", "[[-0.12,51.5],[-0.13,51.6]]"]],
			},
		]);
		expect(tables.map((table) => findPlaces(table)?.columns.kind)).toEqual(["pair", "shape"]);
	});

	it("say which track and part of it each point is in, when there are several", async () => {
		const [tracks, points] = await read(
			`<gpx>${track("", [[1, 2]], [[3, 4]])}${track(
				"<name>Run</name>",
				[
					[5, 6],
					[7, 8],
				],
				[],
			)}</gpx>`,
			"x.gpx",
		);
		expect(tracks?.rows).toEqual([
			["Track 1", "MultiPoint", "[[2,1],[4,3]]"],
			["Run", "LineString", "[[6,5],[8,7]]"],
		]);
		expect(points?.columns.slice(0, 4)).toEqual(["track", "segment", "lat", "lon"]);
		expect(points?.rows.map((row) => row.slice(0, 2))).toEqual([
			["Track 1", 1],
			["Track 1", 2],
			["Run", 1],
			["Run", 1],
		]);
	});

	it("have waypoints and routes too", async () => {
		const tables = await read(
			`${DECLARATION}<gpx><wpt lat="1" lon="2"><time>2024-01-02</time><name>Gate</name><link href="https://a.example/"><text>Site</text></link></wpt><wpt lat="3" lon="4"/><rte><name>Loop</name><rtept lat="1" lon="2"><name>Start</name></rtept><rtept lat="3" lon="4"/></rte></gpx>`,
			"x.gpx",
		);
		expect(tables.map(({ name }) => name)).toEqual(["Waypoints", "Route points", "Routes"]);
		expect(tables[0]).toMatchObject({
			columns: ["name", "lat", "lon", "time", "link"],
			rows: [
				["Gate", "1", "2", "2024-01-02", "https://a.example/"],
				[null, "3", "4", null, null],
			],
		});
		expect(tables[1]?.columns).toEqual(["name", "lat", "lon"]);
	});

	it("say so when there is nothing in them", async () => {
		await expect(read("<gpx></gpx>", "x.gpx")).rejects.toMatchObject({ code: "no_places" });
	});
});

it("puts shapes that end just past the edge of the map on it", () => {
	const table: Table = {
		columns: ["geometry.type", "geometry.coordinates"],
		rows: [["LineString", "[[180.0000000001,50.4],[179.9,50.4]]"]],
	};
	expect(findPlaces(table)?.read(table.rows[0] ?? [])?.type).toBe("LineString");
});
