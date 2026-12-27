/** The page's side of the background thread. One is made for each file opened. */
import type { DataFormat } from "./format.ts";
import type { FileSource, Reply, Request } from "./protocol.ts";
import { h } from "../ui/dom.ts";

export interface DataClient {
	send: (request: Request) => void;
	close: () => void;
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
	format: DataFormat | undefined,
	onReply: (reply: Reply) => void,
): DataClient {
	connect(files);
	const worker = new Worker(new URL("worker.ts", import.meta.url), { type: "module" });
	const send = (request: Request): void => {
		worker.postMessage(request);
	};
	worker.addEventListener("message", (event: MessageEvent<Reply>) => {
		onReply(event.data);
	});
	worker.addEventListener("error", () => {
		onReply({ type: "failed", code: "unreadable" });
	});
	send({ type: "load", files, format });
	return {
		send,
		close: () => {
			worker.terminate();
		},
	};
}
