/** Parses CSV and TSV text (RFC 4180, forgiving about the ways real files break it). */

export const DELIMITERS = [",", ";", "\t", "|"];
export const SNIFF_LENGTH = 20_000;
const SNIFF_ROWS = 10;

export function parseDelimited(text: string, delimiter: string): Array<Array<string>> {
	// Files with only carriage returns come from very old spreadsheets.
	const source = text.includes("\r") && !text.includes("\n") ? text.replaceAll("\r", "\n") : text;
	const { length } = source;
	const rows: Array<Array<string>> = [];
	let row: Array<string> = [];
	let at = 0;
	let nextDelimiter = source.indexOf(delimiter);
	let nextNewline = source.indexOf("\n");

	const endRow = (): void => {
		if (row.length > 1 || row[0] !== "") {
			rows.push(row);
		}
		row = [];
	};

	while (at < length) {
		let quoted: string | undefined;
		if (source[at] === '"') {
			let close = source.indexOf('"', at + 1);
			while (close !== -1 && source[close + 1] === '"') {
				close = source.indexOf('"', close + 2);
			}
			const end = close === -1 ? length : close;
			quoted = source.slice(at + 1, end).replaceAll('""', '"');
			at = Math.min(end + 1, length);
		}

		if (nextDelimiter !== -1 && nextDelimiter < at) {
			nextDelimiter = source.indexOf(delimiter, at);
		}
		if (nextNewline !== -1 && nextNewline < at) {
			nextNewline = source.indexOf("\n", at);
		}
		const isLastInRow = nextDelimiter === -1 || (nextNewline !== -1 && nextNewline < nextDelimiter);
		const newline = nextNewline === -1 ? length : nextNewline;
		const end = isLastInRow ? newline : nextDelimiter;
		const hasReturn = isLastInRow && end > at && source[end - 1] === "\r";
		const plain = source.slice(at, hasReturn ? end - 1 : end);
		row.push(quoted === undefined ? plain : quoted + plain);
		at = end + 1;

		if (isLastInRow) {
			endRow();
		} else if (at === length) {
			// The file ends with a delimiter, so there is one more empty field.
			row.push("");
			endRow();
		}
	}
	return rows;
}

/**
 * Picks the delimiter that splits the first few rows into the most columns, evenly. None does if the file has one
 * column, or starts with something other than its table.
 */
export function sniffDelimiter(text: string): string | undefined {
	const sample = text.slice(0, SNIFF_LENGTH);
	let best: string | undefined;
	let bestScore = 1;
	for (const candidate of DELIMITERS) {
		const rows = parseDelimited(sample, candidate).slice(0, SNIFF_ROWS);
		const widths = rows.map((row) => row.length);
		const header = widths[0] ?? 0;
		const matching = widths.filter((width) => width === header).length;
		const score = header * (matching / Math.max(widths.length, 1));
		if (header > 1 && score > bestScore) {
			best = candidate;
			bestScore = score;
		}
	}
	return best;
}
