/**
 * A second background thread, for reading earlier versions of a file. It is kept apart from the
 * first so that the table stays quick while this one works.
 */
import { compareTables } from "./compare.ts";
import { findRow, toDifference } from "./history.ts";
import type { HistoryReply, HistoryRequest } from "./history.ts";
import type { FileRequest, Reading } from "./protocol.ts";
import { LoadError } from "./load-error.ts";
import { readFile } from "./read.ts";
import type { Table } from "./tables.ts";

const MAX_KEPT = 12;
const MAX_KEPT_BYTES = 40 * 1024 * 1024;

type Kept = Pick<Awaited<ReturnType<typeof readFile>>, "tables" | "unzippedBytes">;

/** Versions never change, so the last few read are kept. */
const kept = new Map<string, Promise<Kept>>();
const sizes = new Map<string, number>();

function dropOldest(): void {
	for (const url of kept.keys()) {
		let total = 0;
		for (const size of sizes.values()) {
			total += size;
		}
		if (kept.size <= MAX_KEPT && (total <= MAX_KEPT_BYTES || kept.size <= 2)) {
			return;
		}
		kept.delete(url);
		sizes.delete(url);
	}
}

async function readVersion(files: Array<FileRequest>, reading: Reading): Promise<Kept> {
	const { tables, unzippedBytes } = await readFile(files, reading, undefined, true);
	return { tables, unzippedBytes };
}

async function readTable(
	files: Array<FileRequest>,
	tab: string | undefined,
	how: Reading,
): Promise<Table> {
	const url = files[0]?.url ?? "";
	const reading = kept.get(url) ?? readVersion(files, how);
	// Putting it back at the end marks it as the most recent.
	kept.delete(url);
	kept.set(url, reading);
	try {
		const { unzippedBytes, tables } = await reading;
		if (kept.has(url)) {
			sizes.set(url, unzippedBytes);
		}
		dropOldest();
		const table = tables.find(({ name }) => name === tab) ?? (tab === undefined && tables[0]);
		return table || { name: tab, columns: [], rows: [] };
	} catch (error) {
		kept.delete(url);
		throw error;
	}
}

async function answer(request: HistoryRequest): Promise<HistoryReply> {
	const { id, tab, reading } = request;
	if (request.type === "row") {
		const table = await readTable(request.files, tab, reading);
		// A version without this list has nothing to say about how rows were told apart.
		const row =
			table.columns.length === 0 ? { kind: "absent" as const } : findRow(table, request.key);
		return { type: "row", id, row };
	}
	const [before, after] = await Promise.all([
		readTable(request.before, tab, reading),
		readTable(request.after, tab, reading),
	]);
	const difference = toDifference(compareTables(before, after, request.matchBy));
	return { type: "difference", id, difference };
}

self.addEventListener("message", (event: MessageEvent<HistoryRequest>) => {
	const request = event.data;
	answer(request).then(
		(reply) => {
			self.postMessage(reply);
		},
		(error: unknown) => {
			const code = error instanceof LoadError ? error.code : "unreadable";
			const reply: HistoryReply = { type: "failed", id: request.id, code };
			self.postMessage(reply);
		},
	);
});
