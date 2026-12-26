/**
 * Lists of versions, kept for a few minutes. Sites limit how many can be loaded, and the pickers and
 * every row's history read the same ones.
 */
import type { Place, VersionPage } from "../sources/source.ts";

const KEEP_MS = 5 * 60 * 1000;

const kept = new Map<string, { at: number; page: Promise<VersionPage> }>();

export interface VersionLists {
	/** Reads a page of versions, counting back from one of them or from the latest. */
	read: (page: number, from?: string) => Promise<VersionPage>;
	/** Whether reading it would load nothing. */
	has: (page: number, from?: string) => boolean;
}

export function versionListsOf({ address, listVersions }: Place): VersionLists | undefined {
	if (!listVersions) {
		return undefined;
	}
	const find = (page: number, from = ""): { key: string; found?: Promise<VersionPage> } => {
		const key = [address, from, page].join("\n");
		const entry = kept.get(key);
		return { key, found: entry && Date.now() - entry.at < KEEP_MS ? entry.page : undefined };
	};
	return {
		has: (page, from) => find(page, from).found !== undefined,
		read: async (page, from) => {
			const { key, found } = find(page, from);
			const reading = found ?? listVersions(page, from);
			if (!found) {
				kept.set(key, { at: Date.now(), page: reading });
			}
			try {
				return await reading;
			} catch (error) {
				kept.delete(key);
				throw error;
			}
		},
	};
}
