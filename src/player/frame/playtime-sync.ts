// Playtime checkpoint wiring: the frame supplies storage/error adapters and owns
// broadcast/local-event cleanup through the returned unsubscribe functions.
import { PlaytimeTracker, type PlaytimeClock } from '../../session/playtime';
import { randomId } from '../../shared/id';

const CHANNEL = 'orcade-playtime';
const EVENT = 'orcade-playtime-changed';
const origin = randomId('playtime-frame');

/** Broadcast payload representing a ROM's updated cumulative playtime in milliseconds. */
export type PlaytimeUpdate = {
	sha1: string;
	playtimeMs: number;
};

/** Host-injected persistence and error adapters for playtime sync. */
export type PlaytimeSyncOptions = {
	/** Persist a cumulative checkpoint and return the updated total. */
	checkpoint: (sha1: string, sessionId: string, elapsedMs: number) => Promise<number>;
	/** Clock used to measure active playtime; defaults to the browser clock. */
	clock?: PlaytimeClock;
	/** Called when a checkpoint failure state changes. */
	onError?: (failed: boolean) => void;
	/** Optional user-facing failure notification hook. */
	notify?: (message: string) => void;
};

let sharedChannel: BroadcastChannel | null = null;
let channelListeners = 0;

function getChannel(): BroadcastChannel | null {
	if (sharedChannel) return sharedChannel;
	if (typeof BroadcastChannel === 'undefined') return null;
	try {
		sharedChannel = new BroadcastChannel(CHANNEL);
		(sharedChannel as unknown as { unref?: () => void }).unref?.();
		return sharedChannel;
	} catch {
		return null;
	}
}

function isPlaytimeUpdate(value: unknown): value is PlaytimeUpdate {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<PlaytimeUpdate>;
	return typeof candidate.sha1 === 'string' && typeof candidate.playtimeMs === 'number';
}

function publish(update: PlaytimeUpdate): void {
	if (typeof window !== 'undefined') {
		window.dispatchEvent(new CustomEvent<PlaytimeUpdate>(EVENT, { detail: update }));
	}
	const channel = getChannel();
	try {
		channel?.postMessage({ origin, sha1: update.sha1, playtimeMs: update.playtimeMs });
	} catch {
		/* Refresh on visibility is the fallback. */
	}
	if (channel && channelListeners === 0 && sharedChannel === channel) {
		sharedChannel = null;
		try {
			channel.close();
		} catch {
			/* Ignore close errors. */
		}
	}
}

/**
 * Create a {@link PlaytimeTracker} using caller-supplied checkpoint, clock, and
 * error adapters. The frame composition root owns the storage and UI adapters.
 *
 * @param sha1 - Content hash identifying the ROM being played.
 * @param options - Injected checkpoint adapter and optional clock/error hooks.
 * @returns Configured playtime tracker for the session.
 */
export function trackPlaytime(sha1: string, options: PlaytimeSyncOptions): PlaytimeTracker {
	// The host's session id can be reused after a frame reload; accounting ids cannot.
	const id = randomId();
	const normalized = sha1.toLowerCase();
	return new PlaytimeTracker(
		async (elapsed) => {
			const playtimeMs = await options.checkpoint(normalized, id, elapsed);
			publish({ sha1: normalized, playtimeMs });
		},
		(failed) => {
			options.onError?.(failed);
			if (failed) options.notify?.('Playtime could not be saved; some time may be lost.');
		},
		options.clock
	);
}

/**
 * Subscribe to playtime checkpoint updates emitted in the current frame or
 * received from sibling frames over `BroadcastChannel`.
 *
 * @param listener - Callback invoked with each valid {@link PlaytimeUpdate}.
 * @returns Unsubscribe function that removes listeners and closes the shared channel when unused.
 */
export function onPlaytimeChange(listener: (update: PlaytimeUpdate) => void): () => void {
	const onLocal = (event: Event): void => {
		const detail = (event as CustomEvent<PlaytimeUpdate>).detail;
		if (isPlaytimeUpdate(detail)) listener(detail);
	};
	const onMessage = (event: MessageEvent): void => {
		const data = event.data as ({ origin?: unknown } & Partial<PlaytimeUpdate>) | null;
		if (data?.origin !== origin && isPlaytimeUpdate(data)) {
			listener({ sha1: data.sha1, playtimeMs: data.playtimeMs });
		}
	};
	if (typeof window !== 'undefined') window.addEventListener(EVENT, onLocal);
	const channel = getChannel();
	if (channel) {
		channelListeners += 1;
		channel.addEventListener('message', onMessage);
	}
	return () => {
		if (typeof window !== 'undefined') window.removeEventListener(EVENT, onLocal);
		if (channel) {
			channel.removeEventListener('message', onMessage);
			channelListeners = Math.max(0, channelListeners - 1);
			if (channelListeners === 0 && sharedChannel === channel) {
				sharedChannel = null;
				try {
					channel.close();
				} catch {
					/* Ignore close errors. */
				}
			}
		}
	};
}
