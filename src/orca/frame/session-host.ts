// Worker session host shared by the sidebar panel and the editor tab.
// Registers the running game with the worker, enforces one live session
// per ROM hash (with an explicit takeover prompt), and forwards state.
import type { BeginInput, BeginResult, SessionHost } from '../../session/controller';
import type { OrcadeBeginOutput, OrcadeSessionConflict, OrcadeSessionSource, OrcadeState } from '../../shared/protocol';

/** Delay in milliseconds between retry attempts when taking over a conflicting session lease. */
export const TAKEOVER_POLL_INTERVAL_MS = 250;
/** Maximum takeover poll attempts (`20 x 250ms = 5s`), covering a clean quit and the worker's 4s force-expire. */
export const TAKEOVER_POLL_ATTEMPTS = 20;

/** Configuration options for creating a worker-backed {@link SessionHost}. */
export type WorkerHostOptions = {
	source: OrcadeSessionSource;
	onState?: (state: OrcadeState) => void;
	confirmTakeover?: (conflict: OrcadeSessionConflict) => Promise<boolean>;
	/** Called when the worker no longer holds this session and another frame owns the ROM. */
	onRevoked?: () => void;
	request?: (name: string, input?: unknown) => Promise<unknown>;
	signal?: AbortSignal;
	/** Override poll interval (ms); defaults to TAKEOVER_POLL_INTERVAL_MS (250ms). */
	pollIntervalMs?: number;
};

function abortError(signal: AbortSignal): Error {
	const reason: unknown = signal.reason;
	if (reason instanceof Error) return reason;
	const error = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted.');
	error.name = 'AbortError';
	return error;
}

function combineSignals(first?: AbortSignal, second?: AbortSignal): AbortSignal | undefined {
	if (!first) return second;
	if (!second) return first;
	return AbortSignal.any([first, second]);
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return Promise.reject(abortError(signal));
	return new Promise((resolve, reject) => {
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(abortError(signal!));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

/**
 * Create a {@link SessionHost} backed by Orcade worker RPCs that enforces one
 * live session per ROM hash, coordinates takeover polling, and re-registers or
 * revokes sessions if the worker loses track of them.
 *
 * @param options - Host source identifier, callbacks, optional abort signal, and RPC overrides.
 * @returns Worker-backed session host implementation.
 */
export function makeWorkerHost(options: WorkerHostOptions): SessionHost {
	const request: (name: string, input?: unknown) => Promise<unknown> =
		options.request ?? ((name, input) => orca.plugin.request(name as never, input as never));
	let registration: BeginInput | null = null;

	const notify = (res: unknown): void => {
		if (res && typeof res === 'object' && 'epoch' in res) {
			options.onState?.(res as OrcadeState);
		}
	};

	async function beginOnce(input: BeginInput): Promise<OrcadeBeginOutput> {
		const res = (await request('orcade.session.begin', { ...input, source: options.source })) as OrcadeBeginOutput;
		notify(res);
		return res;
	}

	return {
		async begin(input, callSignal): Promise<BeginResult> {
			const signal = combineSignals(options.signal, callSignal);
			const checkAborted = (): void => {
				if (signal?.aborted) throw abortError(signal);
			};
			checkAborted();
			registration = input;
			let res = await beginOnce(input);
			if (res.sessionStatus !== 'conflict') {
				if (signal?.aborted) {
					await request('orcade.session.end', { sessionId: input.sessionId }).catch(() => {});
					throw abortError(signal);
				}
				return { status: 'begun' };
			}
			checkAborted();
			const conflict = res.conflictWith;
			if (!conflict || !options.confirmTakeover || !(await options.confirmTakeover(conflict))) {
				checkAborted();
				return {
					status: 'conflict',
					title: conflict?.title ?? 'This game',
					source: conflict?.source ?? 'panel',
				};
			}
			checkAborted();
			await request('orcade.session.takeover', { romHash: input.romHash }).catch(() => {});
			const interval = options.pollIntervalMs ?? TAKEOVER_POLL_INTERVAL_MS;
			for (let attempt = 0; attempt < TAKEOVER_POLL_ATTEMPTS; attempt += 1) {
				await wait(interval, signal);
				res = await beginOnce(input);
				if (res.sessionStatus !== 'conflict') {
					if (signal?.aborted) {
						await request('orcade.session.end', { sessionId: input.sessionId }).catch(() => {});
						throw abortError(signal);
					}
					return { status: 'begun' };
				}
				checkAborted();
			}
			return { status: 'conflict', title: conflict.title, source: conflict.source };
		},
		async update(input): Promise<void> {
			const res = (await request('orcade.session.update', input)) as OrcadeState & { sessionKnown?: boolean };
			notify(res);
			if (res?.sessionKnown === false && registration && registration.sessionId === input.sessionId) {
				const again = await beginOnce(registration);
				if (again.sessionStatus !== 'conflict') {
					notify(await request('orcade.session.update', input));
				} else {
					// Another frame now owns this ROM (takeover after this frame went
					// stale). Stop instead of running a second engine on the same saves.
					options.onRevoked?.();
				}
			}
		},
		async end(sessionId): Promise<void> {
			await request('orcade.session.end', { sessionId });
		},
		async fail(sessionId): Promise<void> {
			await request('orcade.session.fail', { sessionId });
		},
	};
}
