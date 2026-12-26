/** The page's side of the thread that reads earlier versions. */
import type { HistoryReply, HistoryRequest } from "./history.ts";
import type { LoadErrorCode } from "./protocol.ts";

type Without<T> = T extends unknown ? Omit<T, "id"> : never;
type Answer = Exclude<HistoryReply, { type: "failed" }>;

export class HistoryError extends Error {
	readonly code: LoadErrorCode;

	constructor(code: LoadErrorCode) {
		super(code);
		this.name = "HistoryError";
		this.code = code;
	}
}

export interface HistoryClient {
	ask: (request: Without<HistoryRequest>) => Promise<Answer>;
	close: () => void;
}

export function openHistory(): HistoryClient {
	const worker = new Worker(new URL("history-worker.ts", import.meta.url), { type: "module" });
	const waiting = new Map<number, PromiseWithResolvers<Answer>>();
	let last = 0;
	const failAll = (code: LoadErrorCode): void => {
		for (const { reject } of waiting.values()) {
			reject(new HistoryError(code));
		}
		waiting.clear();
	};
	worker.addEventListener("message", ({ data }: MessageEvent<HistoryReply>) => {
		const found = waiting.get(data.id);
		waiting.delete(data.id);
		if (data.type === "failed") {
			found?.reject(new HistoryError(data.code));
		} else {
			found?.resolve(data);
		}
	});
	worker.addEventListener("error", () => {
		failAll("unreadable");
	});
	return {
		ask: async (request) => {
			last += 1;
			const reply = Promise.withResolvers<Answer>();
			waiting.set(last, reply);
			worker.postMessage({ ...request, id: last });
			return await reply.promise;
		},
		close: () => {
			worker.terminate();
			failAll("blocked");
		},
	};
}
