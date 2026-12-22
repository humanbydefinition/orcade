// Active game session lease registry: enforces one live session per ROM hash
// across sidebar panel and editor tab frames, with stale-lease reclamation and
// takeover grace expiry.
import type { OrcaWorkerApi } from 'orca/worker';
import { messageOf } from '../shared/message';
import type {
	ActiveSession,
	OrcadeControlAction,
	OrcadeSessionConflict,
	OrcadeSessionSource,
	OrcadeSessionSystem,
} from '../shared/protocol';

const SESSION_STALE_MS = 5 * 60 * 1000;
/** After a confirmed takeover, a frame that never answers `quit` loses its lease. */
export const TAKEOVER_FORCE_EXPIRE_MS = 4_000;
/** Same-source session with no heartbeat this long is a dead prior incarnation. */
export const SESSION_RECLAIM_MS = 45_000;
/**
 * Same-owner (same host tab/pane) session silent this long is a prior frame
 * incarnation: the host recreates the frame on tab switch, and any real
 * silence means the old frame is gone. Fresh duplicate begins still prompt.
 */
export const SESSION_OWNER_RECLAIM_MS = 2_000;

/**
 * Find the live session, if any, already running the given ROM from another frame.
 *
 * @param sessions Iterable of tracked sessions to inspect.
 * @param romHash Canonical ROM hash being claimed.
 * @param ownSessionId Caller's session identifier to exclude from conflict checks.
 * @param now Reference timestamp in milliseconds used to judge staleness.
 * @returns Conflicting active session, or `null` if none holds a fresh lease.
 */
export function findSessionConflict(
	sessions: Iterable<ActiveSession>,
	romHash: string,
	ownSessionId: string,
	now: number = Date.now()
): ActiveSession | null {
	for (const session of sessions) {
		if (
			session.romHash === romHash &&
			session.sessionId !== ownSessionId &&
			now - session.lastHeartbeatAt < SESSION_STALE_MS
		) {
			return session;
		}
	}
	return null;
}

/**
 * Determine whether a conflicting session lease has been silent long enough
 * for the same surface or host tab owner to reclaim it silently.
 *
 * @param conflict Existing conflicting session record.
 * @param source UI surface (`panel` or `editor`) of the incoming session.
 * @param ownerId Optional host-stable tab or panel identifier of the incoming frame.
 * @param now Reference timestamp in milliseconds.
 * @returns `true` if the lease can be silently reclaimed without prompting.
 */
export function isReclaimableConflict(
	conflict: ActiveSession,
	source: OrcadeSessionSource,
	ownerId?: string,
	now: number = Date.now()
): boolean {
	const silentMs = now - conflict.lastHeartbeatAt;
	if (ownerId && conflict.ownerId === ownerId && silentMs > SESSION_OWNER_RECLAIM_MS) return true;
	return conflict.source === source && silentMs > SESSION_RECLAIM_MS;
}

/** Dependencies injected into `SessionRegistry` by the worker entry point. */
export type SessionRegistryDeps = {
	api: OrcaWorkerApi;
	clearCommands: (sessionId: string) => Promise<void>;
	enqueueCommand: (sessionId: string, action: OrcadeControlAction) => Promise<void>;
	onChange: () => void;
	isCurrentGeneration: () => boolean;
};

/** Manages active game session leases, persistence, conflict reclamation, and takeovers. */
export class SessionRegistry {
	private readonly sessions = new Map<string, ActiveSession>();
	private writes: Promise<void> = Promise.resolve();

	constructor(private readonly deps: SessionRegistryDeps) {}

	/**
	 * Check whether a session identifier is currently registered.
	 *
	 * @param sessionId Session identifier to look up.
	 * @returns `true` if the session exists in the registry.
	 */
	has(sessionId: string): boolean {
		return this.sessions.has(sessionId);
	}

	/** Number of active sessions currently tracked in the registry. */
	get size(): number {
		return this.sessions.size;
	}

	/**
	 * Return the most recently started active session.
	 *
	 * @returns Latest `ActiveSession`, or `null` when no sessions are active.
	 */
	latest(): ActiveSession | null {
		let latest: ActiveSession | null = null;
		for (const session of this.sessions.values()) {
			if (!latest || session.startedAt > latest.startedAt) latest = session;
		}
		return latest;
	}

	private async persist(): Promise<void> {
		const list = [...this.sessions.values()].map((session) => ({ ...session }));
		const write = this.writes.then(() => this.deps.api.storage.set('activeSessions', list));
		this.writes = write.catch(() => {});
		try {
			await write;
		} catch (error) {
			// The in-memory ledger still works, but leave a trace of the failure.
			void this.deps.api.log?.(`session ledger persist failed: ${messageOf(error)}`);
		}
	}

	/** Hydrate active session leases from Orca plugin storage. */
	async load(): Promise<void> {
		try {
			const stored = await this.deps.api.storage.get('activeSessions');
			if (!Array.isArray(stored)) return;
			for (const value of stored) {
				if (!value || typeof value !== 'object') continue;
				const session = value as ActiveSession;
				if (typeof session.sessionId !== 'string') continue;
				this.sessions.set(session.sessionId, {
					...session,
					source: session.source === 'editor' ? 'editor' : 'panel',
					paused: Boolean(session.paused),
					agentBlocked: Boolean(session.agentBlocked),
					lastHeartbeatAt: typeof session.lastHeartbeatAt === 'number' ? session.lastHeartbeatAt : Date.now(),
				});
			}
		} catch {
			// Start empty.
		}
	}

	/** Remove sessions whose heartbeats have expired and clear their pending commands. */
	prune(): void {
		const cutoff = Date.now() - SESSION_STALE_MS;
		let changed = false;
		for (const [id, session] of this.sessions) {
			if (session.lastHeartbeatAt < cutoff) {
				this.sessions.delete(id);
				void this.deps.clearCommands(id);
				changed = true;
			}
		}
		if (changed) {
			void this.persist();
			this.deps.onChange();
		}
	}

	/**
	 * Register or renew a play session lease, reclaiming stale same-surface leases
	 * or reporting a conflict when another live frame owns the same ROM.
	 *
	 * @param input Session metadata (`sessionId`, `romHash`, `title`, `system`, and optional `source`).
	 * @param ownerId Optional host-stable panel or editor tab identifier.
	 * @returns Lease status (`begun` or `conflict`) and any conflicting session details.
	 */
	async begin(
		input: {
			sessionId: string;
			romHash: string;
			title: string;
			system: OrcadeSessionSystem;
			source?: OrcadeSessionSource;
		},
		ownerId?: string
	): Promise<{ sessionStatus: 'begun' | 'conflict'; conflictWith: OrcadeSessionConflict | null }> {
		const existing = this.sessions.get(input.sessionId);
		if (existing) {
			existing.lastHeartbeatAt = Date.now();
			if (ownerId) existing.ownerId = ownerId;
			void this.persist();
			return { sessionStatus: 'begun', conflictWith: null };
		}
		const now = Date.now();
		const source = input.source ?? 'panel';
		const conflict = findSessionConflict(this.sessions.values(), input.romHash, input.sessionId, now);
		if (conflict && !isReclaimableConflict(conflict, source, ownerId, now)) {
			return {
				sessionStatus: 'conflict',
				conflictWith: {
					sessionId: conflict.sessionId,
					title: conflict.title,
					source: conflict.source,
					startedAt: conflict.startedAt,
				},
			};
		}
		// Install the replacement before cleanup can yield to another begin request.
		for (const [id, session] of this.sessions) {
			if (session.romHash === input.romHash) this.sessions.delete(id);
		}
		this.sessions.set(input.sessionId, {
			sessionId: input.sessionId,
			romHash: input.romHash,
			title: input.title,
			system: input.system,
			source,
			ownerId,
			startedAt: now,
			paused: false,
			agentBlocked: false,
			lastHeartbeatAt: now,
		});
		await Promise.all([this.persist(), conflict && this.deps.clearCommands(conflict.sessionId)]);
		this.deps.onChange();
		return { sessionStatus: 'begun', conflictWith: null };
	}

	private async expireTakenOver(sessionId: string, startedAt: number): Promise<void> {
		if (!this.deps.isCurrentGeneration()) return;
		const current = this.sessions.get(sessionId);
		if (!current || current.startedAt !== startedAt) return;
		this.sessions.delete(sessionId);
		await this.deps.clearCommands(sessionId);
		await this.persist();
		this.deps.onChange();
	}

	/**
	 * Stop the live session for a ROM hash so a takeover can begin (best effort),
	 * force-expiring the lease after a grace period if the frame does not respond.
	 *
	 * @param romHash Canonical ROM hash whose active session should yield its lease.
	 */
	async takeover(romHash: string): Promise<void> {
		const target = [...this.sessions.values()]
			.filter((session) => session.romHash === romHash)
			.sort((left, right) => right.lastHeartbeatAt - left.lastHeartbeatAt || right.startedAt - left.startedAt)[0];
		if (!target) return;
		try {
			await this.deps.enqueueCommand(target.sessionId, 'quit');
		} catch {
			// The requester polls beginSession and surfaces its own failure.
		}
		// A frame that died or wedged will never process `quit` or send `end`.
		// Expire its registration after a grace period so the confirmed
		// takeover can proceed; if that frame wakes later, its heartbeat
		// re-registration conflicts with the new owner and it stops itself.
		const { sessionId, startedAt } = target;
		const timer = setTimeout(() => void this.expireTakenOver(sessionId, startedAt), TAKEOVER_FORCE_EXPIRE_MS);
		(timer as { unref?: () => unknown }).unref?.();
	}

	/**
	 * Record a session heartbeat and update its pause or agent-blocked flags.
	 *
	 * @param input Session update payload containing `sessionId` and optional status flags.
	 * @returns Object indicating whether the session is still known to the registry.
	 */
	async update(input: {
		sessionId: string;
		paused?: boolean;
		agentBlocked?: boolean;
	}): Promise<{ sessionKnown: boolean }> {
		const session = this.sessions.get(input.sessionId);
		if (session) {
			if (typeof input.paused === 'boolean') session.paused = input.paused;
			if (typeof input.agentBlocked === 'boolean') session.agentBlocked = input.agentBlocked;
			session.lastHeartbeatAt = Date.now();
			void this.persist();
			this.deps.onChange();
		}
		return { sessionKnown: Boolean(session) };
	}

	/**
	 * End an active session cleanly, clear its queued commands, and persist the registry.
	 *
	 * @param sessionId Identifier of the session to end.
	 */
	async end(sessionId: string): Promise<void> {
		this.sessions.delete(sessionId);
		await this.deps.clearCommands(sessionId);
		await this.persist();
		this.deps.onChange();
	}

	/**
	 * Remove a session that failed to boot and clear its commands.
	 *
	 * @param sessionId Identifier of the failed session.
	 */
	async fail(sessionId: string): Promise<void> {
		this.sessions.delete(sessionId);
		await this.deps.clearCommands(sessionId);
		await this.persist();
		this.deps.onChange();
	}

	/**
	 * Wait for all queued session storage writes to settle.
	 *
	 * @returns Promise resolving after the latest pending write finishes.
	 */
	flush(): Promise<void> {
		return this.writes;
	}
}
