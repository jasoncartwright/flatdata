/** The page's side of the background thread. One is made for each file opened. */
import type { FileSource, Reading, Reply, Request } from "./protocol.ts";
import { h } from "../ui/dom.ts";

export interface DataClient {
	send: (request: Request) => void;
	close: () => void;
}

/** How long to go on opening files from a zip file without checking whether it has changed. */
const KEEP_MS = 5 * 60 * 1000;

/** The last zip file with several files in it, so that opening another needn't download it again. */
let kept: { url: string; file: File; until: number } | undefined;

function findKept(files: FileSource): File | undefined {
	const isSame = !(files instanceof File) && files[0]?.url === kept?.url;
	return isSame && kept && Date.now() < kept.until ? kept.file : undefined;
}

function keep(files: FileSource, reply: Reply): void {
	const file = reply.type === "loaded" || reply.type === "choose" ? reply.zip?.file : undefined;
	const url = files instanceof File ? undefined : files[0]?.url;
	if (file && url !== undefined) {
		kept = { url, file, until: Date.now() + KEEP_MS };
	}
}

/** Connects to the file's site while the background thread is starting, ready for it to ask. */
function connect(files: FileSource): void {
	const [first] = files instanceof File ? [] : files;
	if (first) {
		const { origin } = new URL(first.url);
		document.head.append(h("link", { rel: "preconnect", href: origin, crossorigin: "anonymous" }));
	}
}

export function openData(
	files: FileSource,
	reading: Reading,
	onReply: (reply: Reply) => void,
): DataClient {
	const source = findKept(files) ?? files;
	connect(source);
	const worker = new Worker(new URL("worker.ts", import.meta.url), { type: "module" });
	const send = (request: Request): void => {
		worker.postMessage(request);
	};
	worker.addEventListener("message", (event: MessageEvent<Reply>) => {
		keep(source, event.data);
		onReply(event.data);
	});
	worker.addEventListener("error", () => {
		onReply({ type: "failed", code: "unreadable" });
	});
	send({ type: "load", files: source, reading });
	return {
		send,
		close: () => {
			worker.terminate();
		},
	};
}
