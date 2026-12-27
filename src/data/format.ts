export type TextFormat = "csv" | "tsv" | "json" | "jsonl" | "yaml";
/** A zip file can hold files in any of the other formats. */
export type DataFormat = TextFormat | "places" | "parquet" | "spreadsheet" | "zip";

const EXTENSIONS = new Map<string, DataFormat>([
	["csv", "csv"],
	["tsv", "tsv"],
	["json", "json"],
	["jsonl", "jsonl"],
	["ndjson", "jsonl"],
	["geojson", "json"],
	["topojson", "json"],
	["yaml", "yaml"],
	["yml", "yaml"],
	["parquet", "parquet"],
	["xlsx", "spreadsheet"],
	["xlsm", "spreadsheet"],
	["ods", "spreadsheet"],
	["kml", "places"],
	["kmz", "places"],
	["gpx", "places"],
	["zip", "zip"],
]);

/** The ends of the names of files that can be opened, apart from zip files. */
export const DATA_EXTENSIONS: ReadonlyArray<string> = [...EXTENSIONS.keys()].filter(
	(extension) => extension !== "zip",
);

/** Settings for tools rather than data, so they are left out of file lists. */
const SETTINGS =
	/(?:^|\/)(?:(?:package|package-lock|tsconfig|composer)\.json|(?:docker-compose|compose|mkdocs|pnpm-lock|pnpm-workspace|codecov|appveyor|_config|action)\.ya?ml)$|(?:^|\/)\./u;

const GZIPPED = /\.gz$/iu;

/** Gzipped files, such as data.csv.gz, have the format of the file inside. */
export function formatOf(path: string): DataFormat | undefined {
	const name = path.replace(GZIPPED, "");
	return EXTENSIONS.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
}

/** What the page says it can open. */
export const FORMAT_NAMES =
	"CSV, TSV, JSON, JSON Lines, GeoJSON, TopoJSON, YAML, Parquet, Excel, OpenDocument, KML and GPX";

/** Zip files are left out, as nobody can say what is in them without loading them. */
export function isDataFile(path: string): boolean {
	const format = formatOf(path);
	return format !== undefined && format !== "zip" && !SETTINGS.test(path);
}

/** Plain text can be data too, as timetables are. These are usually about the data instead. */
const ABOUT = /(?:^|[/_. -])(?:read_?me|licen[cs]e|copying|notice|terms|about|changelog)\b/iu;

/** Picks out the files in a zip file that can be opened. Text files count if there is nothing else. */
export function dataFilesIn<T extends { name: string }>(files: ReadonlyArray<T>): Array<T> {
	const data = files.filter(({ name }) => isDataFile(name));
	return data.length > 0
		? data
		: files.filter(
				({ name }) =>
					/\.(?:txt|tab|dat)$/iu.test(name) && !SETTINGS.test(name) && !ABOUT.test(name),
			);
}

const PLACES_START = /^\s*(?:<\?[^>]*>\s*|<!--[\s\S]*?-->\s*)*<(?:\w+:)?(?:kml|gpx)[\s>]/u;

/** For addresses with no file extension, such as an API or an export link. */
export function guessFormat(contentType: string, text: string): TextFormat | "places" {
	if (/\b(?:kml|gpx)\b/iu.test(contentType) || PLACES_START.test(text)) {
		return "places";
	}
	if (/\b(?:ndjson|jsonl|jsonlines)\b/iu.test(contentType)) {
		return "jsonl";
	}
	if (/\bjson\b/iu.test(contentType) || /^\s*[[{]/u.test(text)) {
		return "json";
	}
	if (/\byaml\b/iu.test(contentType)) {
		return "yaml";
	}
	return contentType.includes("tab-separated-values") ? "tsv" : "csv";
}
