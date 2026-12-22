// Orca agent status tracker: merges live status events with periodic roster
// reconciliation and expiry so Orcade knows when an agent needs attention.
import type { OrcaWorkerApi } from 'orca/worker';
import type { OrcadeAgent, OrcadeAgentState } from '../shared/protocol';

type AgentEntry = {
	agent: OrcadeAgent;
	time: number;
	observedAt: number;
	scope?: string;
};

/** Payload delivered by Orca's `agent.status.changed` event. */
export type AgentStatusEvent = {
	state: string;
	workspaceId: string | null;
	workspaceListId?: string;
	terminalId?: string;
	paneKey: string;
	title?: string;
	receivedAt: number;
	sessionId?: string;
	mainAgent?: { state: string; outcome?: string; stateStartedAt: number };
};

const AGENT_EXPIRY_MS = 10 * 60 * 1000;
const ROSTER_TIMEOUT_MS = 8_000;

function isWaitingState(state: OrcadeAgentState): boolean {
	return state === 'blocked' || state === 'waiting';
}

/** Dependencies injected into `AgentTracker` by the worker entry point. */
export type AgentTrackerDeps = {
	api: OrcaWorkerApi;
	isCurrentGeneration: () => boolean;
	hasActiveSessions: () => boolean;
	notify: (title: string, body: string) => void;
	onChange: () => void;
};

/** Tracks live Orca agent statuses by combining push events with periodic roster reconciliation and expiry. */
export class AgentTracker {
	private readonly entries = new Map<string, AgentEntry>();
	private readonly workspaceObservedAt = new Map<string, number>();
	private reconciling = false;
	private embeddedNotified = false;

	constructor(private readonly deps: AgentTrackerDeps) {}

	private firstWaiting(): OrcadeAgent | null {
		for (const { agent } of this.entries.values()) {
			if (isWaitingState(agent.state)) return agent;
		}
		return null;
	}

	/**
	 * Build a bounded snapshot of currently tracked agents and whether any require attention.
	 *
	 * @returns Up to 12 tracked agents, a `needsPerson` flag, and the first waiting agent's title.
	 */
	snapshot(): { agents: OrcadeAgent[]; needsPerson: boolean; waitingOn: string | null } {
		const agents: OrcadeAgent[] = [];
		let waiting: OrcadeAgent | null = null;
		for (const { agent } of this.entries.values()) {
			if (agents.length < 12) agents.push(agent);
			if (!waiting && isWaitingState(agent.state)) waiting = agent;
		}
		return {
			agents,
			needsPerson: waiting !== null,
			waitingOn: waiting?.title ?? null,
		};
	}

	/**
	 * Ingest a live agent status event, deduplicating stale or out-of-order terminal updates
	 * and notifying the user when an agent begins waiting during an active game session.
	 *
	 * @param event Status change event from the Orca host.
	 */
	async handleEvent(event: AgentStatusEvent): Promise<void> {
		const key = `${event.workspaceId ?? ''}:${event.paneKey}`;
		const existing = this.entries.get(key);
		if ((existing?.time ?? -Infinity) > event.receivedAt) return;
		if (event.terminalId) {
			for (const [otherKey, entry] of this.entries) {
				if (otherKey !== key && entry.agent.terminalId === event.terminalId && entry.time > event.receivedAt) {
					return;
				}
			}
		}
		const now = Date.now();
		if (event.workspaceListId) this.workspaceObservedAt.set(event.workspaceListId, now);
		if (event.terminalId) {
			// The same terminal can be keyed by an old pane or a snapshot alias.
			// A newer event replaces every older alias; newer aliases win above.
			for (const [otherKey, entry] of this.entries) {
				if (otherKey === key || entry.agent.terminalId !== event.terminalId) continue;
				if (entry.time > event.receivedAt) continue;
				this.entries.delete(otherKey);
			}
		}
		this.entries.set(key, {
			agent: {
				terminalId: event.terminalId ?? null,
				title: event.title ?? 'Agent',
				state: (event.state ?? 'unknown') as OrcadeAgentState,
			},
			time: event.receivedAt,
			observedAt: now,
			scope: event.workspaceListId ?? existing?.scope,
		});
		const waiting = this.firstWaiting();
		if (this.deps.hasActiveSessions() && waiting && !this.embeddedNotified) {
			this.embeddedNotified = true;
			this.deps.notify('Orcade paused', `${waiting.title} needs you.`);
		}
		if (!waiting) this.embeddedNotified = false;
		this.deps.onChange();
	}

	private async listAgents(workspaceId?: string) {
		const abort = new AbortController();
		let timeout: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([
				this.deps.api.host.call('agents.list', workspaceId ? { workspaceId } : undefined, {
					signal: abort.signal,
				}),
				new Promise<never>((_resolve, reject) => {
					timeout = setTimeout(() => {
						abort.abort();
						reject(new Error('Agent roster timed out.'));
					}, ROSTER_TIMEOUT_MS);
				}),
			]);
		} finally {
			if (timeout !== undefined) clearTimeout(timeout);
		}
	}

	private async reconcileWorkspace(workspaceId: string): Promise<void> {
		const requestedAt = Date.now();
		try {
			const response = await this.listAgents(workspaceId);
			if (!this.deps.isCurrentGeneration() || !Array.isArray(response?.agents)) return;
			const listed = new Set(response.agents.map((agent) => agent.terminalId).filter(Boolean));
			for (const [key, entry] of this.entries) {
				if (entry.scope !== workspaceId) continue;
				// An event observed after this roster was requested is newer than the roster.
				if (entry.observedAt > requestedAt) continue;
				if (entry.agent.terminalId && !listed.has(entry.agent.terminalId)) {
					this.entries.delete(key);
				}
			}
			const now = Date.now();
			for (const agent of response.agents) {
				if (!agent.terminalId) continue;
				this.entries.delete(`snapshot:${agent.terminalId}`);
				let existingKey: string | undefined;
				let existingEntry: AgentEntry | undefined;
				for (const [key, entry] of this.entries) {
					if (entry.scope === workspaceId && entry.agent.terminalId === agent.terminalId) {
						existingKey = key;
						existingEntry = entry;
						break;
					}
				}
				const key = existingKey ?? `snapshot:${workspaceId}:${agent.terminalId}`;
				if (
					existingEntry &&
					agent.state !== existingEntry.agent.state &&
					agent.stateStartedAt < existingEntry.time
				)
					continue;
				this.entries.set(key, {
					agent: {
						terminalId: agent.terminalId,
						title: agent.title ?? 'Agent',
						state: agent.state,
					},
					scope: workspaceId,
					time: Math.max(existingEntry?.time ?? -Infinity, agent.stateStartedAt),
					observedAt: now,
				});
			}
			if (!this.firstWaiting()) this.embeddedNotified = false;
			this.deps.onChange();
		} catch {
			// Keep the last observed state if Orca cannot answer for this workspace.
		}
	}

	/** Populate or refresh tracked agents from the global `agents.list` host roster. */
	async hydrate(): Promise<void> {
		try {
			const response = await this.listAgents();
			if (!this.deps.isCurrentGeneration() || !Array.isArray(response?.agents)) return;
			const now = Date.now();
			for (const agent of response.agents) {
				if (!agent.terminalId) continue;
				let existingKey: string | undefined;
				let existingEntry: AgentEntry | undefined;
				for (const [key, entry] of this.entries) {
					if (entry.agent.terminalId === agent.terminalId) {
						existingKey = key;
						existingEntry = entry;
						break;
					}
				}
				const key = existingKey ?? `snapshot:${agent.terminalId}`;
				if (
					existingEntry &&
					agent.state !== existingEntry.agent.state &&
					agent.stateStartedAt < existingEntry.time
				)
					continue;
				this.entries.set(key, {
					agent: {
						terminalId: agent.terminalId,
						title: agent.title ?? 'Agent',
						state: agent.state,
					},
					scope: existingEntry?.scope,
					time: Math.max(existingEntry?.time ?? -Infinity, agent.stateStartedAt),
					observedAt: now,
				});
			}
			this.deps.onChange();
		} catch {
			// Agent events continue to update the roster when the snapshot is unavailable.
		}
	}

	/** Forget states that have not been confirmed by an event or roster for ten minutes. */
	private expire(): void {
		const now = Date.now();
		const cutoff = now - AGENT_EXPIRY_MS;
		let changed = false;
		const activeScopes = new Set<string>();
		for (const [key, entry] of this.entries) {
			if (entry.observedAt <= cutoff) {
				this.entries.delete(key);
				changed = true;
			} else if (entry.scope) {
				activeScopes.add(entry.scope);
			}
		}
		const workspaceCutoff = now - 3 * AGENT_EXPIRY_MS;
		for (const [workspaceId, observedAt] of this.workspaceObservedAt) {
			if (observedAt > workspaceCutoff || activeScopes.has(workspaceId)) continue;
			this.workspaceObservedAt.delete(workspaceId);
		}
		if (!changed) return;
		if (!this.firstWaiting()) this.embeddedNotified = false;
		this.deps.onChange();
	}

	/** Refresh the global roster, reconcile observed workspaces in batches, and expire stale entries. */
	async reconcile(): Promise<void> {
		if (this.reconciling) return;
		this.reconciling = true;
		try {
			await this.hydrate();
			if (!this.deps.isCurrentGeneration()) return;
			const workspaces = [...this.workspaceObservedAt.keys()];
			for (let index = 0; index < workspaces.length; index += 4) {
				await Promise.all(workspaces.slice(index, index + 4).map((id) => this.reconcileWorkspace(id)));
				if (!this.deps.isCurrentGeneration()) return;
			}
			this.expire();
		} finally {
			if (this.deps.isCurrentGeneration()) this.reconciling = false;
		}
	}
}
