// One worker activation: owns its registry, command bus, agent tracker,
// maintenance timer, host registrations, and hydration readiness gate.
import type { OrcaWorkerApi } from 'orca/worker';
import { messageOf } from '../shared/message';
import type { ActiveSession, OrcadeControlAction, OrcadeState } from '../shared/protocol';
import { AgentTracker } from './agent-tracker';
import { CommandBus } from './command-bus';
import { SessionRegistry } from './session-registry';

type Disposable = { dispose(): void };

function short(text: string, max = 24): string {
	return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function updateStatusBar(api: OrcaWorkerApi, active: ActiveSession | null, waitingTitle: string | null): void {
	let text = 'Orcade';
	let tone: 'neutral' | 'success' | 'warning' | 'accent' = 'neutral';
	let icon: 'play' | 'pause' = 'play';

	if (active) {
		text = `${active.agentBlocked ? 'Agent needs you' : active.paused ? 'Paused' : 'Playing'} · ${short(
			active.title
		)}`;
		tone = active.agentBlocked ? 'warning' : active.paused ? 'accent' : 'success';
		icon = active.paused || active.agentBlocked ? 'pause' : 'play';
	} else if (waitingTitle !== null) {
		text = 'Agent needs you';
		tone = 'warning';
		icon = 'pause';
	}

	const tooltip = `Orcade · ${waitingTitle ?? 'no agent waiting'}`;
	void api.host.call('statusBar.update', { id: 'orcade-status', text, tone, icon, tooltip }).catch(() => {});
}

/** Lifecycle-owned state and host registrations for a single worker activation. */
export class WorkerRuntime {
	private readonly epoch = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
	private readonly disposables: Disposable[] = [];
	private revision = 0;
	private pruneTimer: ReturnType<typeof setInterval> | null = null;
	private disposed = false;
	private deactivating: Promise<void> | null = null;
	private resolveReady!: () => void;
	private readySettled = false;
	/** Resolves when the activation finishes hydration or is disposed. */
	readonly ready: Promise<void>;
	/** Active session lease registry owned by this activation. */
	readonly registry: SessionRegistry;
	/** Persistent control command queue owned by this activation. */
	readonly commands: CommandBus;
	/** Agent status tracker owned by this activation. */
	readonly agents: AgentTracker;

	constructor(private readonly orca: OrcaWorkerApi) {
		this.ready = new Promise<void>((resolve) => {
			this.resolveReady = resolve;
		});
		const isCurrentGeneration = (): boolean => !this.disposed;
		const notify = (title: string, body: string): void => {
			void orca.host.call('notifications.show', { title, body }).catch(() => {});
		};
		this.commands = new CommandBus(orca, this.epoch, (sessionId) => this.registry.has(sessionId));
		this.registry = new SessionRegistry({
			api: orca,
			clearCommands: (sessionId) => this.commands.clearSession(sessionId),
			enqueueCommand: (sessionId, action: OrcadeControlAction) => this.commands.enqueue(sessionId, action),
			onChange: () => this.postState(),
			isCurrentGeneration,
		});
		this.agents = new AgentTracker({
			api: orca,
			isCurrentGeneration,
			hasActiveSessions: () => this.registry.size > 0,
			notify,
			onChange: () => this.postState(),
		});
	}

	/** Whether this activation has been deactivated or replaced. */
	get isDisposed(): boolean {
		return this.disposed;
	}

	/**
	 * Whether this activation still owns its maintenance resources.
	 *
	 * @returns `true` while the activation has not been deactivated.
	 */
	isCurrentGeneration(): boolean {
		return !this.disposed;
	}

	/**
	 * Adopt a host registration so deactivation disposes it with this activation.
	 *
	 * @param registration Registration returned by the Orca worker host.
	 */
	own(registration: Disposable | void): void {
		if (!registration) return;
		if (this.disposed) registration.dispose();
		else this.disposables.push(registration);
	}

	/**
	 * Build a state snapshot with the current epoch and revision.
	 *
	 * @returns Current worker state snapshot.
	 */
	snapshot(): OrcadeState {
		return {
			epoch: this.epoch,
			revision: this.revision,
			activeSession: this.registry.latest(),
			...this.agents.snapshot(),
		};
	}

	/** Broadcast the current session and agent state to panels and update the status bar. */
	postState(): void {
		if (this.disposed) return;
		this.revision += 1;
		const state = this.snapshot();
		try {
			this.orca.panels.post('orcade.state.changed', state);
		} catch {
			// No panel is open.
		}
		updateStatusBar(this.orca, state.activeSession, state.waitingOn);
	}

	/**
	 * Wait until hydration completes, rejecting if the activation stopped first.
	 *
	 * @returns Promise that resolves when requests may be served.
	 */
	async whenReady(): Promise<void> {
		await this.ready;
		if (this.disposed) throw new Error('The Orcade worker is not ready.');
	}

	private settleReady(): void {
		if (this.readySettled) return;
		this.readySettled = true;
		this.resolveReady();
	}

	/**
	 * Hydrate leases before commands, then start maintenance only if the activation is current.
	 *
	 * @returns Promise that resolves when hydration finishes or the activation stops.
	 */
	async start(): Promise<void> {
		try {
			await this.registry.load();
			if (this.disposed) return;
			await this.commands.load();
			if (this.disposed) return;
			this.registry.prune();
			if (this.disposed) return;
			await this.agents.hydrate();
			if (this.disposed) return;
			this.pruneTimer = setInterval(() => {
				this.registry.prune();
				void this.agents.reconcile();
			}, 60_000);
			this.postState();
		} finally {
			this.settleReady();
		}
	}

	/**
	 * Dispose this activation's registrations and timer, then flush pending storage writes.
	 *
	 * @returns Promise resolving after pending registry and command writes settle.
	 */
	deactivate(): Promise<void> {
		if (this.deactivating) return this.deactivating;
		this.disposed = true;
		if (this.pruneTimer !== null) {
			clearInterval(this.pruneTimer);
			this.pruneTimer = null;
		}
		for (const registration of this.disposables.splice(0)) {
			try {
				registration.dispose();
			} catch (error) {
				void this.orca.log?.(`worker registration cleanup failed: ${messageOf(error)}`);
			}
		}
		this.settleReady();
		this.deactivating = Promise.all([this.commands.flush(), this.registry.flush()])
			.then(() => {})
			.catch((error: unknown) => {
				void this.orca.log?.(`worker flush failed: ${messageOf(error)}`);
			});
		return this.deactivating;
	}
}
