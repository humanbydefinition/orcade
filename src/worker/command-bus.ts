// Persistent per-session command queue backed by Orca plugin storage.
import type { OrcaWorkerApi } from 'orca/worker';
import { messageOf } from '../shared/message';
import { isOrcadeControlAction, type OrcadeCommand, type OrcadeControlAction } from '../shared/protocol';
const MAX_PENDING_PER_SESSION = 100;

/** Persistent per-session control command queue backed by Orca plugin storage. */
export class CommandBus {
	private readonly pendingCommands = new Map<string, OrcadeCommand[]>();
	private writes: Promise<void> = Promise.resolve();
	private sequence = 0;

	constructor(
		private readonly api: OrcaWorkerApi,
		private readonly epoch: string,
		private readonly hasActiveSession: (sessionId: string) => boolean
	) {}

	private update(change: () => void): Promise<void> {
		const write = this.writes.then(async () => {
			const previous = new Map([...this.pendingCommands].map(([id, commands]) => [id, [...commands]]));
			change();
			try {
				await this.api.storage.set('pendingCommands', [...this.pendingCommands.values()].flat());
			} catch (error) {
				this.pendingCommands.clear();
				for (const [id, commands] of previous) this.pendingCommands.set(id, commands);
				throw error;
			}
		});
		this.writes = write.catch((error: unknown) => {
			void this.api.log?.(`command queue persist failed: ${messageOf(error)}`);
		});
		return write;
	}

	/** Restore queued commands for still-active sessions from Orca plugin storage. */
	async load(): Promise<void> {
		try {
			const stored = await this.api.storage.get('pendingCommands');
			if (!Array.isArray(stored)) return;
			for (const value of stored) {
				if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
				const command = value as Partial<OrcadeCommand>;
				if (
					typeof command.id !== 'string' ||
					typeof command.sessionId !== 'string' ||
					!command.action ||
					!isOrcadeControlAction(command.action) ||
					!this.hasActiveSession(command.sessionId)
				)
					continue;
				const queue = this.pendingCommands.get(command.sessionId) ?? [];
				if (queue.length < MAX_PENDING_PER_SESSION) {
					queue.push(command as OrcadeCommand);
					this.pendingCommands.set(command.sessionId, queue);
				}
			}
		} catch {
			// A later command can still be queued.
		}
	}

	/**
	 * Append a control command for an active session, persist the queue, and notify panels.
	 *
	 * @param sessionId Target active game session identifier.
	 * @param action Control action to queue for the session.
	 */
	async enqueue(sessionId: string, action: OrcadeControlAction): Promise<void> {
		if (!this.hasActiveSession(sessionId)) {
			throw new Error('That game session is no longer active.');
		}
		await this.update(() => {
			if (!this.hasActiveSession(sessionId)) throw new Error('That game session is no longer active.');
			const pending = this.pendingCommands.get(sessionId) ?? [];
			if (pending.length >= MAX_PENDING_PER_SESSION) {
				throw new Error('The game has too many pending commands.');
			}
			pending.push({ id: `${this.epoch}:${++this.sequence}`, sessionId, action });
			this.pendingCommands.set(sessionId, pending);
		});
		try {
			this.api.panels.post('orcade.commands.changed', { sessionId });
		} catch {
			// The panel recovers commands on its next heartbeat.
		}
	}

	/**
	 * Return pending commands for a session after all in-flight storage writes complete.
	 *
	 * @param sessionId Target game session identifier.
	 * @returns Ordered list of queued commands for the session.
	 */
	async pending(sessionId: string): Promise<OrcadeCommand[]> {
		await this.writes;
		return this.pendingCommands.get(sessionId) ?? [];
	}

	/**
	 * Acknowledge and remove the head command for a session when its ID matches.
	 *
	 * @param sessionId Target game session identifier.
	 * @param id Command identifier to acknowledge.
	 */
	async ack(sessionId: string, id: string): Promise<void> {
		await this.update(() => {
			const pending = this.pendingCommands.get(sessionId);
			if (pending?.[0]?.id === id) pending.shift();
			if (pending?.length === 0) this.pendingCommands.delete(sessionId);
		});
	}

	/**
	 * Discard all queued commands for a session and persist the change.
	 *
	 * @param sessionId Session identifier whose pending commands should be cleared.
	 * @returns Promise that resolves once the storage update settles.
	 */
	clearSession(sessionId: string): Promise<void> {
		return this.update(() => {
			this.pendingCommands.delete(sessionId);
		}).catch(() => {});
	}

	/**
	 * Wait for all queued storage writes to settle.
	 *
	 * @returns Promise resolving after the latest pending write finishes.
	 */
	flush(): Promise<void> {
		return this.writes;
	}
}
