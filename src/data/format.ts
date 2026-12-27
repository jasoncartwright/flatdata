export type TextFormat = "csv" | "tsv" | "json" | "jsonl" | "yaml";
/** The last is an Excel file whose sheets are shown just as they are, without looking for tables. */
export type DataFormat = TextFormat | "parquet" | "xlsx" | "xlsx-whole";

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
	["xlsx", "xlsx"],
	["xlsm", "xlsx"],
]);

/** The ends of the names of files that can be opened. */
export const DATA_EXTENSIONS: ReadonlyArray<string> = [...EXTENSIONS.keys()];

/** Settings for tools rather than data, so they are left out of file lists. */
const SETTINGS =
	/(?:^|\/)(?:(?:package|package-lock|tsconfig|composer)\.json|(?:docker-compose|compose|mkdocs|pnpm-lock|pnpm-workspace|codecov|appveyor|_config|action)\.ya?ml)$|(?:^|\/)\./u;

const ZIPPED = /\.gz$/iu;

/** Gzipped files, such as data.csv.gz, have the format of the file inside. */
export function formatOf(path: string): DataFormat | undefined {
	const name = path.replace(ZIPPED, "");
	return EXTENSIONS.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
}

/** What the page says it can open. */
export const FORMAT_NAMES =
	"CSV, TSV, JSON, JSON Lines, GeoJSON, TopoJSON, YAML, Parquet and Excel";

export function isDataFile(path: string): boolean {
	return formatOf(path) !== undefined && !SETTINGS.test(path);
}

/** For addresses with no file extension, such as an API or an export link. */
export function guessFormat(contentType: string, text: string): TextFormat {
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
