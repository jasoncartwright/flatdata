/** The page's side of the background thread. One is made for each file opened. */
import type { DataFormat } from "./format.ts";
import type { FileRequest, Reply, Request } from "./protocol.ts";

export interface DataClient {
	send: (request: Request) => void;
	close: () => void;
}

export function openData(
	files: Array<FileRequest>,
	format: DataFormat | undefined,
	onReply: (reply: Reply) => void,
): DataClient {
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
