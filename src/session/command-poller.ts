// Shared worker command queue poller and agent-state receiver for panel & editor.
import { blockerKeyOf, isNewerState, stateNeedsPerson } from './agent-state';
import { isOrcadeControlAction, type OrcadeCommand, type OrcadeState } from '../shared/protocol';

/** Session control surface driven by queued worker commands and agent-state updates. */
export type CommandSession = {
	readonly sessionId: string;
	pauseUser(): Promise<void>;
	resumeUser(): Promise<void>;
	toggleUser(): Promise<void>;
	save(slot: number): Promise<void>;
	load(slot: number): Promise<void>;
	handleAgent(state: 'blocked' | 'done', blockerKey?: string): Promise<void>;
};

/** RPC transport used to fetch and acknowledge queued session commands. */
export type CommandTransport = {
	pending(sessionId: string): Promise<unknown>;
	ack(sessionId: string, id: string): Promise<unknown>;
};

/** Configuration callbacks and optional transport for {@link createCommandPoller}. */
export type CommandPollerOptions = {
	getSession: () => CommandSession | null;
	isStarted: () => boolean;
	onQuit: () => Promise<void>;
	transport?: CommandTransport;
};

/** Controller returned by {@link createCommandPoller} for draining commands and forwarding agent state. */
export type CommandPoller = ReturnType<typeof createCommandPoller>;

const missingTransport: CommandTransport = {
	pending: async () => {
		throw new Error('Command transport is unavailable.');
	},
	ack: async () => {
		throw new Error('Command transport is unavailable.');
	},
};

function isValidCommand(value: unknown, sessionId: string): value is OrcadeCommand {
	if (!value || typeof value !== 'object') return false;
	const cmd = value as Partial<OrcadeCommand>;
	return (
		typeof cmd.id === 'string' &&
		cmd.id.length > 0 &&
		typeof cmd.action === 'string' &&
		isOrcadeControlAction(cmd.action) &&
		cmd.sessionId === sessionId
	);
}

/**
 * Create a poller that drains queued worker commands for the active session and
 * deduplicates incoming agent-state snapshots.
 *
 * @param options - Session accessors, quit handler, and optional custom command transport.
 * @returns Command poller API for handling control wake-ups, agent updates, and session resets.
 */
export function createCommandPoller(options: CommandPollerOptions) {
	const transport = options.transport ?? missingTransport;
	let agentSnapshot: OrcadeState | null = null;
	let processing = false;
	let needsRefresh = false;
	let appliedSessionId: string | null = null;
	const appliedCommands = new Set<string>();

	function resetSession(sessionId: string | null = null): void {
		if (appliedSessionId === sessionId) return;
		appliedSessionId = sessionId;
		appliedCommands.clear();
	}

	function acceptAgentState(state: OrcadeState): void {
		if (!isNewerState(agentSnapshot, state)) return;
		agentSnapshot = state;
		void options
			.getSession()
			?.handleAgent(stateNeedsPerson(state) ? 'blocked' : 'done', blockerKeyOf(state) ?? undefined);
	}

	function handleControl(): void {
		if (!options.getSession() || !options.isStarted()) return;
		needsRefresh = true;
		if (processing) return;
		processing = true;
		void (async () => {
			try {
				while (needsRefresh) {
					const session = options.getSession();
					if (!session) break;
					needsRefresh = false;
					resetSession(session.sessionId);
					const commands = await transport.pending(session.sessionId);
					for (const command of Array.isArray(commands) ? commands : []) {
						if (!isValidCommand(command, session.sessionId)) continue;
						if (options.getSession() !== session) break;
						if (!appliedCommands.has(command.id)) {
							switch (command.action) {
								case 'pause':
									await session.pauseUser();
									break;
								case 'resume':
									await session.resumeUser();
									break;
								case 'toggle':
									await session.toggleUser();
									break;
								case 'save':
									await session.save(0);
									break;
								case 'load':
									await session.load(0);
									break;
								case 'quit':
									await options.onQuit();
									break;
							}
							appliedCommands.add(command.id);
						}
						await transport.ack(session.sessionId, command.id);
						appliedCommands.delete(command.id);
					}
				}
			} catch {
				// A later wake-up or heartbeat retries the queue.
			} finally {
				processing = false;
				if (needsRefresh && options.getSession() && options.isStarted()) handleControl();
			}
		})();
	}

	return {
		acceptAgentState,
		getAgentSnapshot: () => agentSnapshot,
		handleControl,
		resetSession,
	};
}
