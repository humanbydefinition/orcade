import type { ControlKeyMap, EngineSlot, GameEngine } from '../../src/emulators/engine';
import type { SessionHost, UpdateInput } from '../../src/session/controller';

export class FakeEngine implements GameEngine {
	readonly system = 'gba';
	pausedBy: string | null = null;
	started = 0;
	destroyed = false;
	saved: number[] = [];
	loaded: number[] = [];
	removed: number[] = [];
	auto: EngineSlot | null = null;
	exported = new Map<number, Uint8Array>();
	imported: Array<{ slot: number; payload: Uint8Array }> = [];
	importResult = true;
	batteryBytes: Uint8Array | null = null;
	batteryImported: Uint8Array[] = [];
	screen: Blob | null = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
	speeds: number[] = [];
	controls: { keys: ControlKeyMap; buttons?: Record<string, number> } | null = null;
	setDisplayFilter?: () => boolean | Promise<boolean>;
	captureFiltered?: () => Promise<Blob | null>;

	async start(): Promise<void> {
		this.started += 1;
	}

	pause(owner: string): void {
		if (!this.pausedBy) this.pausedBy = owner;
	}

	resume(owner: string): void {
		if (this.pausedBy === owner) this.pausedBy = null;
	}

	async save(slot: number): Promise<void> {
		this.saved.push(slot);
		if (slot === 9) {
			this.auto = { slot: 9, savedAt: Date.now(), thumbnail: null, locked: false };
		}
	}

	load(slot: number): boolean {
		this.loaded.push(slot);
		return false;
	}

	async remove(slot: number): Promise<void> {
		this.removed.push(slot);
		this.exported.delete(slot);
		if (slot === 9) this.auto = null;
	}

	async exportState(slot: number): Promise<Uint8Array | null> {
		return this.exported.get(slot) ?? null;
	}

	async importState(slot: number, payload: Uint8Array): Promise<boolean> {
		this.imported.push({ slot, payload });
		if (this.importResult) this.exported.set(slot, payload);
		return this.importResult;
	}

	batterySaveInfo() {
		return { supported: true, size: this.batteryBytes?.length ?? 0, savedAt: null };
	}

	async exportBatterySave(): Promise<Uint8Array | null> {
		return this.batteryBytes;
	}

	async importBatterySave(payload: Uint8Array): Promise<void> {
		this.batteryImported.push(payload);
		this.batteryBytes = payload;
		this.auto = null;
	}

	async screenshot(): Promise<Blob | null> {
		return this.screen;
	}

	setFastForward(multiplier: number): void {
		this.speeds.push(multiplier);
	}

	list(): EngineSlot[] {
		return [];
	}

	autoSlot(): EngineSlot | null {
		return this.auto;
	}

	snapshot(): Promise<Blob | null> {
		return Promise.resolve(null);
	}

	setVolume(): void {}

	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void {
		this.controls = controls;
	}

	async restart(): Promise<void> {}

	async destroy(): Promise<void> {
		this.destroyed = true;
	}

	onFrames(): () => void {
		return () => {};
	}
}

export type SessionHostRecord = {
	begins: number;
	updates: UpdateInput[];
	ends: number;
	fails: number;
};

export function createFakeSessionHost(options: { failBegin?: boolean } = {}): {
	host: SessionHost;
	record: SessionHostRecord;
} {
	const record: SessionHostRecord = { begins: 0, updates: [], ends: 0, fails: 0 };
	return {
		record,
		host: {
			async begin() {
				record.begins += 1;
				if (options.failBegin) throw new Error('begin failed');
			},
			async update(input) {
				record.updates.push(input);
			},
			async end() {
				record.ends += 1;
			},
			async fail() {
				record.fails += 1;
			},
		},
	};
}
