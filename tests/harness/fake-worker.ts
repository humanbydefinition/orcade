import type { MelonDsWorkerLike, MelonDsWorkerMessage } from '../../src/emulators/melonds/protocol';

/** Scriptable in-memory worker double for melonDS transport and engine tests. */
export function createFakeWorker(
	respond: (message: Record<string, unknown>) => unknown = () => undefined
): MelonDsWorkerLike & {
	messages: Array<Record<string, unknown>>;
	transfers: Transferable[][];
	terminated: number;
} {
	const messages: Array<Record<string, unknown>> = [];
	const transfers: Transferable[][] = [];
	const worker: MelonDsWorkerLike & {
		messages: typeof messages;
		transfers: typeof transfers;
		terminated: number;
	} = {
		messages,
		transfers,
		terminated: 0,
		onmessage: null,
		onerror: null,
		onmessageerror: null,
		postMessage(message, transfer = []) {
			const payload = message as Record<string, unknown>;
			messages.push(payload);
			transfers.push([...transfer]);
			if (payload.id === undefined) return;
			const value = respond(payload);
			if (value === undefined) return;
			queueMicrotask(() =>
				worker.onmessage?.({
					data: { type: 'result', id: payload.id, value },
				} as MessageEvent<MelonDsWorkerMessage>)
			);
		},
		terminate() {
			worker.terminated += 1;
		},
	};
	return worker;
}
