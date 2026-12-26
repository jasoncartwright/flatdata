import type { Version, VersionPage } from "./source.ts";

/**
 * Finds the latest version at a time in the past, for sites that can't be asked for one by date.
 * It reads pages further and further back until one goes past the date, then halves the gap, so a
 * long history takes a few requests rather than all of them.
 */
export async function findVersionByDate(
	readPage: (page: number) => Promise<VersionPage>,
	date: string,
): Promise<Version | undefined> {
	const time = Date.parse(date);
	const isBefore = (version: Version): boolean => Date.parse(version.date) <= time;
	const reaches = async (page: number): Promise<boolean> => {
		const { versions, hasMore } = await readPage(page);
		const oldest = versions.at(-1);
		return !hasMore || oldest === undefined || isBefore(oldest);
	};
	let short = 0;
	let far = 1;
	while (!(await reaches(far))) {
		short = far;
		far *= 2;
	}
	while (far - short > 1) {
		const middle = Math.floor((short + far) / 2);
		if (await reaches(middle)) {
			far = middle;
		} else {
			short = middle;
		}
	}
	const { versions } = await readPage(far);
	return versions.find(isBefore);
}
