import type { RomSystem } from './systems';

// The contract between Orcade's sidebar and editor frames and the trusted worker.

/** Lifecycle state reported for an Orca agent terminal. */
export type OrcadeAgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'unknown';

/** Summary of an Orca agent included in the Orcade state snapshot. */
export type OrcadeAgent = {
	terminalId: string | null;
	title: string;
	state: OrcadeAgentState;
};

/** Console system identifier for an active play session. */
export type OrcadeSessionSystem = RomSystem;

/** Literal control actions queued from the host or status bar to a playing frame. */
export const ORCADE_CONTROL_ACTIONS = ['pause', 'resume', 'toggle', 'save', 'load', 'quit'] as const;

/** Control action queued from the host or status bar to a playing frame. */
export type OrcadeControlAction = (typeof ORCADE_CONTROL_ACTIONS)[number];

/**
 * Check whether an unknown value is a valid queued control action.
 *
 * @param value Value to inspect.
 * @returns `true` when `value` is an active control action literal.
 */
export function isOrcadeControlAction(value: unknown): value is OrcadeControlAction {
	return typeof value === 'string' && (ORCADE_CONTROL_ACTIONS as readonly string[]).includes(value);
}

/** Queued control command targeting a specific active game session. */
export type OrcadeCommand = {
	id: string;
	sessionId: string;
	action: OrcadeControlAction;
};

/** UI surface hosting a game session (`panel` sidebar or `editor` tab). */
export type OrcadeSessionSource = 'panel' | 'editor';

/** Lease record for a running game session tracked by the worker. */
export type ActiveSession = {
	sessionId: string;
	romHash: string;
	title: string;
	system: OrcadeSessionSystem;
	source: OrcadeSessionSource;
	/** Host-stable tab identity for this session (same tab, new frame incarnation). */
	ownerId?: string;
	startedAt: number;
	paused: boolean;
	agentBlocked: boolean;
	lastHeartbeatAt: number;
};

/** Details of an existing live session blocking another frame from starting the same ROM. */
export type OrcadeSessionConflict = {
	sessionId: string;
	title: string;
	source: OrcadeSessionSource;
	startedAt: number;
};

/** Result of `orcade.session.begin`, combining the latest worker state with lease status. */
export type OrcadeBeginOutput = OrcadeState & {
	sessionStatus: 'begun' | 'conflict';
	conflictWith?: OrcadeSessionConflict | null;
};

/** Snapshot of worker session and agent state shared with Orcade frames. */
export type OrcadeState = {
	epoch: string;
	revision: number;
	activeSession: ActiveSession | null;
	agents: OrcadeAgent[];
	needsPerson: boolean;
	waitingOn: string | null;
};

/** Native folder selection, or a request to enter a path in the frame. */
export type OrcadeScreenshotFolderChoice = { folder: string | null } | { manualEntry: true };
