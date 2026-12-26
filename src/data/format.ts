export type DataFormat = "csv" | "tsv" | "json" | "yaml";

const EXTENSIONS = new Map<string, DataFormat>([
	["csv", "csv"],
	["tsv", "tsv"],
	["json", "json"],
	["geojson", "json"],
	["topojson", "json"],
	["yaml", "yaml"],
	["yml", "yaml"],
]);

/** The ends of the names of files that can be opened. */
export const DATA_EXTENSIONS: ReadonlyArray<string> = [...EXTENSIONS.keys()];

/** Settings for tools rather than data, so they are left out of file lists. */
const SETTINGS =
	/(?:^|\/)(?:(?:package|package-lock|tsconfig|composer)\.json|(?:docker-compose|compose|mkdocs|pnpm-lock|pnpm-workspace|codecov|appveyor|_config|action)\.ya?ml)$|(?:^|\/)\./u;

export function formatOf(path: string): DataFormat | undefined {
	return EXTENSIONS.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

/** What the page says it can open. */
export const FORMAT_NAMES = "CSV, TSV, JSON, GeoJSON, TopoJSON and YAML";

export function isDataFile(path: string): boolean {
	return formatOf(path) !== undefined && !SETTINGS.test(path);
}

export function isParquet(path: string): boolean {
	return /\.parquet$/iu.test(path);
}

/** For addresses with no file extension, such as an API or an export link. */
export function guessFormat(contentType: string, text: string): DataFormat {
	if (/\bjson\b/iu.test(contentType) || /^\s*[[{]/u.test(text)) {
		return "json";
	}
	if (/\byaml\b/iu.test(contentType)) {
		return "yaml";
	}
	return contentType.includes("tab-separated-values") ? "tsv" : "csv";
}
