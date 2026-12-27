/** Reads KML files, from Google Earth and My Maps, and GPX files, from Strava, Garmin and the like. */
import { createGpxReader } from "./gpx.ts";
import { createKmlReader } from "./kml.ts";
import { LoadError } from "./load-error.ts";
import type { Table } from "./tables.ts";
import { readElements } from "./xml.ts";
import type { Take } from "./xml.ts";

export interface PlaceReader {
	/** Called with each element in the file once it ends. */
	take: Take;
	/** Called at the end, for what was in them. */
	finish: () => Array<Table>;
}

/** Some programs leave out the kml element that should be around the others. */
const KML_ROOTS = new Set(["kml", "Document", "Folder", "Placemark"]);

export function readPlaceFile(xml: string): Array<Table> {
	const kml = createKmlReader();
	const gpx = createGpxReader();
	const root = readElements(xml, (element, parents) =>
		(parents[0]?.name === "gpx" ? gpx : kml).take(element, parents),
	);
	if (root?.name !== "gpx" && !KML_ROOTS.has(root?.name ?? "")) {
		throw new Error("It isn't KML or GPX.");
	}
	const tables = [...gpx.finish(), ...kml.finish()];
	if (tables.length === 0) {
		throw new LoadError("no_places");
	}
	return tables;
}
