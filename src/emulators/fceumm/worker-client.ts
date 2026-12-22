// Isolated FCEUmm Web Worker transport: request ids, timeouts, frame and
// battery notifications, fatal failures, and termination.
import {
	fceummBootTransfer,
	type FceummBootInfo,
	type FceummBootRequest,
	type FceummFramePixels,
	type FceummWorkerLike,
	type FceummWorkerMessage,
} from './protocol';

type TimerHandle = ReturnType<typeof setTimeout>;

/** Pending request tracked until the worker answers or times out. */
type PendingRequest = {
	resolve(value: unknown): void;
	reject(error: Error): void;
	timeout: TimerHandle;
};

/** Configuration for {@link FceummWorkerClient}. */
export type FceummWorkerClientOptions = {
	/** Create the underlying worker; defaults to the module worker beside this file. */
	createWorker?: () => FceummWorkerLike;
	/** Per-request timeout in milliseconds. */
	requestTimeoutMs?: number;
	/** Called for each transferred video frame. */
	onFrame?: (frame: FceummFramePixels) => void;
	/** Called when the worker reports dirty cartridge SRAM. */
	onBatteryDirty?: () => void;
	/** Called once when the client enters a fatal failure state. */
	onFailure?: (error: Error) => void;
};

/**
 * Create the default FCEUmm module worker for the browser adapter.
 *
 * @returns Worker instance loaded from `worker.js` beside this module.
 */
export function createFceummWorker(): FceummWorkerLike {
	return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }) as unknown as FceummWorkerLike;
}

/** Request/response client over the FCEUmm worker message protocol. */
export class FceummWorkerClient {
	private readonly worker: FceummWorkerLike;
	private readonly pending = new Map<number, PendingRequest>();
	private readonly timeoutMs: number;
	private requestId = 0;
	private failure: Error | null = null;
	private terminated = false;

	constructor(private readonly options: FceummWorkerClientOptions = {}) {
		this.worker = (options.createWorker ?? createFceummWorker)();
		this.timeoutMs = options.requestTimeoutMs ?? 15_000;
		this.worker.onmessage = ({ data }) => this.handleMessage(data);
		this.worker.onerror = (event) => this.fail(new Error(event.message || 'NES worker failed.'));
		this.worker.onmessageerror = () => this.fail(new Error('NES worker sent an unreadable response.'));
	}

	/** First fatal client failure, or null while healthy. */
	get error(): Error | null {
		return this.failure;
	}

	/** Whether the worker has been intentionally terminated. */
	get isTerminated(): boolean {
		return this.terminated;
	}

	private clearPending(error: Error): void {
		for (const pending of this.pending.values()) {
			clearTimeout(pending.timeout);
			pending.reject(error);
		}
		this.pending.clear();
	}

	/**
	 * Enter a fatal failure state, reject in-flight requests, and notify the owner.
	 *
	 * @param error Fatal transport or worker error.
	 */
	fail(error: Error): void {
		if (this.failure || this.terminated) return;
		this.failure = error;
		this.clearPending(error);
		this.options.onFailure?.(error);
	}

	private handleMessage(message: FceummWorkerMessage): void {
		if (message.type === 'frame') {
			this.options.onFrame?.({ pixels: message.pixels, width: message.width, height: message.height });
			return;
		}
		if (message.type === 'batteryDirty') {
			this.options.onBatteryDirty?.();
			return;
		}
		if (message.id === undefined) {
			this.fail(new Error(message.message || 'NES emulation failed.'));
			return;
		}
		const pending = this.pending.get(message.id);
		if (!pending) return;
		this.pending.delete(message.id);
		clearTimeout(pending.timeout);
		if (message.type === 'error') pending.reject(new Error(message.message));
		else pending.resolve(message.value);
	}

	/**
	 * Send a fire-and-forget message to the worker.
	 *
	 * @param type Worker command name.
	 * @param args Additional message fields.
	 * @param transfer Transferable objects moved to the worker.
	 */
	post(type: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): void {
		if (this.terminated) return;
		this.worker.postMessage({ type, ...args }, transfer);
	}

	/**
	 * Boot one worker with verified core bytes and the existing ROM payload.
	 *
	 * @param request Typed boot request; the core and transferable ROM move to the worker.
	 * @returns Core facts reported by the worker (battery capacity, fps, sample rate, frame size).
	 */
	boot(request: FceummBootRequest): Promise<FceummBootInfo> {
		return this.request<FceummBootInfo>(
			'boot',
			request as unknown as Record<string, unknown>,
			fceummBootTransfer(request)
		);
	}

	/**
	 * Issue one request and await its matching result or error.
	 *
	 * @param type Worker command name.
	 * @param args Additional request fields.
	 * @param transfer Transferable objects moved to the worker.
	 * @returns Result value returned by the worker.
	 */
	request<T>(type: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
		if (this.failure) return Promise.reject(this.failure);
		if (this.terminated) return Promise.reject(new Error('The NES player closed.'));
		return new Promise<unknown>((resolve, reject) => {
			const id = ++this.requestId;
			const timeout = setTimeout(() => {
				this.fail(new Error(`NES timed out during ${type}.`));
			}, this.timeoutMs);
			this.pending.set(id, { resolve, reject, timeout });
			try {
				this.worker.postMessage({ type, id, ...args }, transfer);
			} catch (error) {
				this.pending.delete(id);
				clearTimeout(timeout);
				reject(error);
			}
		}) as Promise<T>;
	}

	/**
	 * Terminate the worker and reject all pending requests with a closed error.
	 *
	 * @param reason Optional error used for in-flight requests.
	 */
	terminate(reason: Error = new Error('The NES player closed.')): void {
		if (this.terminated) return;
		this.terminated = true;
		this.clearPending(reason);
		this.worker.terminate();
	}
}
