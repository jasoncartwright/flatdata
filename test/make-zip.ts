export type Bytes = Uint8Array<ArrayBuffer>;

const encoder = new TextEncoder();
const FULL = 0xff_ff_ff_ff;

function numbers(...parts: Array<[value: number, size: 2 | 4 | 8]>): Bytes {
	return Uint8Array.from(
		parts.flatMap(([value, size]) =>
			Array.from({ length: size }, (_, index) => Math.floor(value / 256 ** index) % 256),
		),
	);
}

function join(parts: Array<Bytes>): Bytes {
	const whole = new Uint8Array(parts.reduce((total, { length }) => total + length, 0));
	let at = 0;
	for (const part of parts) {
		whole.set(part, at);
		at += part.length;
	}
	return whole;
}

interface Options {
	/** What each file's flags say, such as 1 for being locked. */
	flags?: number;
	/** Writes the names in something other than UTF-8. */
	encode?: (name: string) => Bytes;
	/** Keeps the numbers where files over 4 GB have to. */
	isBig?: boolean;
}

/** Makes a zip file, squashing every other file in it. */
export async function zip(
	files: Record<string, string>,
	{ flags = 0, isBig = false, encode = (name) => encoder.encode(name) }: Options = {},
): Promise<Bytes> {
	const bodies: Array<Bytes> = [];
	const entries: Array<Bytes> = [];
	let at = 0;
	for (const [index, [name, text]] of Object.entries(files).entries()) {
		const isSquashed = index % 2 === 0;
		const stream = new Blob([text]).stream();
		const body = isSquashed ? stream.pipeThrough(new CompressionStream("deflate-raw")) : stream;
		// Each file has to be squashed to know where the next one starts.
		const data = new Uint8Array(await new Response(body).arrayBuffer());
		const title = encode(name);
		const sizes = [data.length, text.length];
		const describe = (hasBig: boolean): Bytes =>
			numbers(
				[flags, 2],
				[isSquashed ? 8 : 0, 2],
				[0, 4],
				[0, 4],
				...sizes.map((size): [number, 4] => [hasBig ? FULL : size, 4]),
				[title.length, 2],
				[hasBig ? 28 : 0, 2],
			);
		const local = join([numbers([0x04_03_4b_50, 4], [20, 2]), describe(false), title, data]);
		const place = numbers([0, 2], [0, 2], [0, 2], [0, 4], [isBig ? FULL : at, 4]);
		const start = numbers([0x02_01_4b_50, 4], [20, 2], [20, 2]);
		const extra = numbers([1, 2], [24, 2], [text.length, 8], [data.length, 8], [at, 8]);
		entries.push(join([start, describe(isBig), place, title, ...(isBig ? [extra] : [])]));
		bodies.push(local);
		at += local.length;
	}
	const list = join(entries);
	const { length } = entries;
	const counts = numbers([length, 8], [length, 8], [list.length, 8], [at, 8]);
	const bigEnd = [
		join([numbers([0x06_06_4b_50, 4], [44, 8], [45, 2], [45, 2], [0, 4], [0, 4]), counts]),
		numbers([0x07_06_4b_50, 4], [0, 4], [at + list.length, 8], [1, 4]),
	];
	const [count, size, start] = isBig ? [0xff_ff, FULL, FULL] : [length, list.length, at];
	const end = numbers([0x06_05_4b_50, 4], [0, 4], [count, 2], [count, 2], [size, 4], [start, 4]);
	return join([...bodies, list, ...(isBig ? bigEnd : []), end, numbers([0, 2])]);
}
