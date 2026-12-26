export type DataFormat = "csv" | "tsv" | "json";

const EXTENSIONS = new Map<string, DataFormat>([
	["csv", "csv"],
	["tsv", "tsv"],
	["json", "json"],
	["geojson", "json"],
]);

/** Settings for tools rather than data, so they are left out of file lists. */
const SETTINGS =
	/(?:^|\/)(?:package|package-lock|tsconfig|composer)\.json$|^\.(?:vscode|github|gitlab)\//u;

export function formatOf(path: string): DataFormat | undefined {
	return EXTENSIONS.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

export function isDataFile(path: string): boolean {
	return formatOf(path) !== undefined && !SETTINGS.test(path);
}

/** For addresses with no file extension, such as an API or an export link. */
export function guessFormat(contentType: string, text: string): DataFormat {
	if (/\bjson\b/iu.test(contentType) || /^\s*[[{]/u.test(text)) {
		return "json";
	}
	return contentType.includes("tab-separated-values") ? "tsv" : "csv";
}
