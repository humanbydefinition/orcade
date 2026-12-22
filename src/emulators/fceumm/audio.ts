// NES AudioWorklet pipeline: lazy AudioContext creation, worklet loading,
// gain control, and MessagePort handoff to the emulation worker.
import { messageOf } from '../../shared/message';

/** Configuration for {@link FceummAudio}. */
export type FceummAudioOptions = {
	/** Hand a MessagePort and transfer list to the emulation worker. */
	onWorkerPort: (port: MessagePort, transfer: Transferable[]) => void;
	/** Called once when the audio sink starts routing frames. */
	onReady?: () => void;
	/** True after the engine begins destroying resources. */
	isDisposed: () => boolean;
	/** URL of the AudioWorklet module; defaults to worklet.js beside this module. */
	workletUrl?: string;
	/** Core output sample rate in Hz; the worklet resamples to the context rate. */
	sampleRate?: number;
};

/** Audio output pipeline for the NES engine. */
export class FceummAudio {
	private audio: AudioContext | null = null;
	private sink: AudioWorkletNode | null = null;
	private gain: GainNode | null = null;

	constructor(private readonly options: FceummAudioOptions) {}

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
			this.sink = new AudioWorkletNode(audio, 'orcade-nes-audio', {
				numberOfInputs: 0,
				numberOfOutputs: 1,
				outputChannelCount: [2],
				// The bridge pins the core to 48000 Hz; worklet.js defaults to the same rate.
				processorOptions: { sourceRate: this.options.sampleRate ?? 48000 },
			});
			this.gain = audio.createGain();
			this.sink.connect(this.gain).connect(audio.destination);
			// Route PCM directly to the audio thread, even if Orca's panel is busy.
			const channel = new MessageChannel();
			this.sink.port.postMessage({ port: channel.port1 }, [channel.port1]);
			this.options.onWorkerPort(channel.port2, [channel.port2]);
			this.options.onReady?.();
		} catch (error) {
			if (!this.options.isDisposed()) console.warn('NES audio is unavailable.', error);
		}
	}

	/**
	 * Set output gain.
	 *
	 * @param value - Gain between 0 and 1.
	 */
	setGain(value: number): void {
		if (this.gain) this.gain.gain.value = value;
	}

	/** Close the AudioContext and release audio resources. */
	async close(): Promise<void> {
		const audio = this.audio;
		this.audio = null;
		this.sink = null;
		this.gain = null;
		await audio?.close().catch((error: unknown) => {
			if (!this.options.isDisposed()) console.warn(`NES audio cleanup failed: ${messageOf(error)}`);
		});
	}
}
