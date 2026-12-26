/**
 * Flat Data's GitHub Action writes what it fetched into each commit message, after a first line
 * such as "Flat: latest data (2026-12-26)".
 */
import { parseJson } from "../json.ts";

interface FlatCommit {
	files?: Array<{ name?: string; deltaBytes?: number; source?: string }>;
}

export interface FlatDetails {
	/** How much the file grew, in bytes. */
	sizeChange?: number;
	/** The address the data was fetched from. */
	source?: string;
}

export function readFlatCommit(message: string, path: string): FlatDetails {
	const start = message.indexOf("{");
	if (start === -1 || !message.includes('"deltaBytes"')) {
		return {};
	}
	try {
		const { files } = parseJson<FlatCommit>(message.slice(start, message.lastIndexOf("}") + 1));
		const file = files?.find(({ name }) => name === path);
		return {
			sizeChange: typeof file?.deltaBytes === "number" ? file.deltaBytes : undefined,
			source: /^https?:\/\//iu.test(file?.source ?? "") ? file?.source : undefined,
		};
	} catch {
		return {};
	}
}
