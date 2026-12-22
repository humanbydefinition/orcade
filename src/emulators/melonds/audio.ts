// Nintendo DS AudioWorklet pipeline: lazy AudioContext creation, worklet
// loading, gain control, and MessagePort handoff to the emulation worker.
import { messageOf } from '../../shared/message';

/** Configuration for {@link MelonDsAudio}. */
export type MelonDsAudioOptions = {
	/** Hand a MessagePort and transfer list to the emulation worker. */
	onWorkerPort: (port: MessagePort, transfer: Transferable[]) => void;
	/** Called once when the audio sink starts routing frames. */
	onReady?: () => void;
	/** True after the engine begins destroying resources. */
	isDisposed: () => boolean;
	/** URL of the AudioWorklet module; defaults to worklet.js beside this module. */
	workletUrl?: string;
};

/** Audio output pipeline for the melonDS engine. */
export class MelonDsAudio {
	private audio: AudioContext | null = null;
	private sink: AudioWorkletNode | null = null;
	private gain: GainNode | null = null;

	constructor(private readonly options: MelonDsAudioOptions) {}

	/**
	 * Set output gain, clamped by the caller's volume policy.
	 *
	 * @param value Linear gain value.
	 */
	setGain(value: number): void {
		if (this.gain) this.gain.gain.value = value;
	}

	/** Start or resume audio output, loading the worklet lazily on first use. */
	async start(): Promise<void> {
		if (this.options.isDisposed()) return;
		if (this.audio) {
			if (this.audio.state === 'suspended') await this.audio.resume().catch(() => {});
			return;
		}
		try {
			const audio = new AudioContext();
			this.audio = audio;
			void audio.resume().catch(() => {});
			const workletUrl = this.options.workletUrl ?? new URL('./worklet.js', import.meta.url).href;
			await audio.audioWorklet.addModule(workletUrl);
			if (this.options.isDisposed()) return;
			this.sink = new AudioWorkletNode(audio, 'orcade-ds-audio', {
				numberOfInputs: 0,
				numberOfOutputs: 1,
				outputChannelCount: [2],
			});
			this.gain = audio.createGain();
			this.sink.connect(this.gain).connect(audio.destination);
			// Route PCM directly to the audio thread, even if Orca's panel is busy.
			const channel = new MessageChannel();
			this.sink.port.postMessage({ port: channel.port1 }, [channel.port1]);
			this.options.onWorkerPort(channel.port2, [channel.port2]);
			this.options.onReady?.();
		} catch (error) {
			if (!this.options.isDisposed()) console.warn('Nintendo DS audio is unavailable.', error);
		}
	}

	/** Close the AudioContext and release audio resources. */
	async close(): Promise<void> {
		const audio = this.audio;
		this.audio = null;
		this.sink = null;
		this.gain = null;
		try {
			await audio?.close();
		} catch (error) {
			console.warn(`Nintendo DS audio cleanup failed: ${messageOf(error)}`);
		}
	}
}
