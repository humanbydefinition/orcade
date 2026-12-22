// Agent-state helpers shared by every Orcade frame (sidebar panel and editor tab).
import type { OrcadeAgent, OrcadeState } from '../shared/protocol';

function waitingAgents(state: OrcadeState): OrcadeAgent[] {
	return Array.isArray(state.agents)
		? state.agents.filter((agent) => agent && (agent.state === 'blocked' || agent.state === 'waiting'))
		: [];
}

/**
 * Compute a stable identity key for the currently waiting or blocked agents so
 * a new blocker can be distinguished from a repeated update for the same wait.
 *
 * @param state - Latest Orcade agent-state snapshot.
 * @returns Pipe-delimited identifier string for waiting agents, or `null` if none are waiting.
 */
export function blockerKeyOf(state: OrcadeState): string | null {
	const waiting = waitingAgents(state);
	if (waiting.length > 0) {
		return waiting.map((agent) => agent.terminalId ?? `title:${agent.title}`).join('|');
	}
	return state.waitingOn ? `title:${state.waitingOn}` : null;
}

/**
 * Determine whether the agent state currently requires human attention.
 *
 * @param state - Orcade agent-state snapshot to inspect.
 * @returns `true` if `needsPerson` is true or at least one agent is blocked/waiting.
 */
export function stateNeedsPerson(state: OrcadeState): boolean {
	return typeof state.needsPerson === 'boolean' ? state.needsPerson : waitingAgents(state).length > 0;
}

/**
 * Check whether an incoming agent-state snapshot supersedes the currently held state.
 *
 * @param current - Previously accepted state snapshot, or `null` if none yet.
 * @param next - Candidate state snapshot to evaluate.
 * @returns `true` when `next` is valid and has a different epoch or a higher revision.
 */
export function isNewerState(current: OrcadeState | null, next: OrcadeState): boolean {
	if (!next || typeof next !== 'object') return false;
	if (typeof next.epoch !== 'string' || !Number.isFinite(next.revision)) return false;
	return current?.epoch !== next.epoch || next.revision > current.revision;
}
