import createModule from '../../../vendor/fceumm/fceumm.js';
import { NES_NTSC_FRAME_MS } from './timing.js';

const FRAME_WIDTH = 256;
const FRAME_HEIGHT = 240;
const MAX_STATE_BYTES = 64 * 1024 * 1024;
let core;
let audioPort;
let audioPhase = 0;
let running = false;
let audible = false;
let speed = 1;
let buttons = 0;
let videoRequested = false;
let videoReady = false;
let frameMs = NES_NTSC_FRAME_MS;
let nextFrameAt = 0;
let timer;
let clockVersion = 0;
const ready = new MessageChannel();
ready.port1.onmessage = ({ data }) => runFrame(data);

function copyToHeap(bytes, callback) {
	if (!bytes?.length) return callback(0, 0);
	const pointer = core._malloc(bytes.length);
	if (!pointer) throw new Error('NES ran out of memory.');
	try {
		core.HEAPU8.set(bytes, pointer);
		return callback(pointer, bytes.length);
	} finally {
		core._free(pointer);
	}
}

async function boot({ core: coreBytes, rom, battery }) {
	if (!(coreBytes instanceof ArrayBuffer) || !coreBytes.byteLength) {
		throw new Error('NES core bytes are required. Open Settings → Emulator cores to import the core.');
	}
	core = await createModule({ wasmBinary: coreBytes });
	const size = rom instanceof Blob ? rom.size : rom.byteLength;
	const romPointer = core._malloc(size);
	if (!romPointer) throw new Error('NES could not allocate memory for this ROM.');
	try {
		if (rom instanceof Blob) {
			const reader = rom.stream().getReader();
			let offset = 0;
			try {
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					if (value.length > size - offset) throw new Error('The ROM changed while it was being read.');
					core.HEAPU8.set(value, romPointer + offset);
					offset += value.length;
				}
				if (offset !== size) throw new Error('The ROM could not be read completely.');
			} finally {
				await reader.cancel().catch(() => {});
				reader.releaseLock();
			}
		} else {
			core.HEAPU8.set(new Uint8Array(rom), romPointer);
		}
		const booted = copyToHeap(battery, (pointer, length) => core._nes_boot(romPointer, size, pointer, length));
		if (!booted)
			throw new Error('NES could not start this ROM. The file may be corrupt or use an unsupported format.');
	} finally {
		core._free(romPointer);
	}
	const fps = core._nes_fps();
	frameMs = fps > 0 ? 1000 / fps : NES_NTSC_FRAME_MS;
	return {
		batteryCapacity: core._nes_battery_size(),
		fps,
		sampleRate: core._nes_sample_rate(),
		width: core._nes_width(),
		height: core._nes_height(),
	};
}

function getFrame() {
	const width = core._nes_width() || FRAME_WIDTH;
	const height = core._nes_height() || FRAME_HEIGHT;
	const source = core.HEAPU8.subarray(
		core._nes_frame_pixels(),
		core._nes_frame_pixels() + FRAME_WIDTH * FRAME_HEIGHT * 4
	);
	const pixels = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		pixels.set(source.subarray(y * FRAME_WIDTH * 4, y * FRAME_WIDTH * 4 + width * 4), y * width * 4);
	}
	return { pixels, width, height };
}

function sendVideo() {
	// The player asks for another frame after it paints, so a busy UI cannot queue video.
	if (!running || !videoReady || !videoRequested) return;
	videoReady = videoRequested = false;
	const frame = getFrame();
	self.postMessage({ type: 'frame', ...frame }, [frame.pixels.buffer]);
}

function scheduleFrame() {
	const version = clockVersion;
	const delay = nextFrameAt - performance.now();
	if (delay <= 0) ready.port2.postMessage(version);
	else timer = setTimeout(() => runFrame(version), Math.ceil(delay));
}

function runFrame(version) {
	if (!running || version !== clockVersion) return;
	timer = undefined;
	try {
		if (!core._nes_frame(buttons)) throw new Error('The NES game stopped.');
		const frames = core._nes_audio_frames();
		// At 1× forward every block. Audible fast-forward keeps the original pitch.
		if (++audioPhase === speed) {
			audioPhase = 0;
			if (audible && audioPort && frames) {
				const pcm = new Int16Array(core.HEAP16.buffer, core._nes_audio_pcm(), frames * 2).slice();
				audioPort.postMessage(pcm, [pcm.buffer]);
			}
		}
		if (core._nes_battery_changed()) self.postMessage({ type: 'batteryDirty' });
		videoReady = true;
		sendVideo();
		// Bound the backlog after a stall without tying emulation to display refresh.
		nextFrameAt = Math.max(nextFrameAt + frameMs / speed, performance.now() - 2 * frameMs);
		scheduleFrame();
	} catch (error) {
		running = false;
		audioPort?.postMessage(null);
		self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
}

function setPlayback(playback) {
	const clockChanged = running !== playback.running || speed !== playback.speed;
	if (clockChanged || audible !== playback.audible) {
		audioPhase = 0;
		audioPort?.postMessage(null);
	}
	running = playback.running;
	speed = playback.speed;
	audible = playback.audible;
	if (!clockChanged) return;
	clockVersion += 1;
	clearTimeout(timer);
	timer = undefined;
	videoReady = false;
	videoRequested = running;
	if (running) {
		nextFrameAt = performance.now();
		scheduleFrame();
	}
}

function batteryData() {
	const size = core._nes_battery_size();
	const pointer = core._nes_battery_data();
	if (!size || !pointer) return null;
	const bytes = core.HEAPU8.slice(pointer, pointer + size);
	core._nes_battery_snapshot();
	return bytes;
}

function readBatteryRaw() {
	const size = core._nes_battery_size();
	const pointer = core._nes_battery_data();
	return size && pointer ? core.HEAPU8.slice(pointer, pointer + size) : null;
}

function saveState() {
	const size = core._nes_save_state();
	if (!size) throw new Error('NES could not create a save state.');
	const pointer = core._nes_state_data();
	try {
		return core.HEAPU8.slice(pointer, pointer + size);
	} finally {
		core._nes_release_state();
	}
}

function loadState(bytes) {
	if (!(bytes instanceof Uint8Array) || bytes.length < 16 || bytes.length > MAX_STATE_BYTES) {
		return { loaded: false, pixels: null };
	}
	// Snapshot the running game first so a rejected state leaves it untouched.
	// Cartridge RAM is preserved across loads (as in the melonDS worker):
	// loading a state never rolls back battery progress.
	const rollback = saveState();
	const battery = readBatteryRaw();
	let loaded = false;
	try {
		loaded = Boolean(copyToHeap(bytes, (pointer, length) => core._nes_load_state(pointer, length)));
	} finally {
		restoreAfterLoad(loaded ? null : rollback, battery);
	}
	return { loaded, pixels: loaded ? getFrame() : null };
}

function restoreAfterLoad(rollback, battery) {
	try {
		const restored = !rollback || copyToHeap(rollback, (pointer, length) => core._nes_load_state(pointer, length));
		const batteryRestored =
			!battery || copyToHeap(battery, (pointer, length) => core._nes_replace_battery(pointer, length));
		core._nes_battery_snapshot();
		if (!restored || !batteryRestored) throw new Error('NES state rollback failed.');
	} catch (error) {
		// A damaged session must stop before it can flush cartridge data.
		setPlayback({ running: false, audible: false, speed });
		const message = 'NES could not restore the running game. Reopen it to continue.';
		self.postMessage({ type: 'error', message });
		throw new Error(message, { cause: error });
	}
}

self.onmessage = async ({ data }) => {
	const { id, type } = data;
	try {
		let value;
		switch (type) {
			case 'boot':
				value = await boot(data);
				break;
			case 'playback':
				setPlayback(data);
				return;
			case 'input':
				({ buttons } = data);
				return;
			case 'video':
				videoRequested = true;
				sendVideo();
				return;
			case 'audioPort':
				audioPort?.close();
				audioPort = data.port;
				return;
			case 'save':
				value = saveState();
				break;
			case 'load':
				value = loadState(data.bytes);
				break;
			case 'battery':
				value = batteryData();
				break;
			case 'replaceBattery': {
				value = Boolean(
					copyToHeap(data.bytes, (pointer, length) => core._nes_replace_battery(pointer, length))
				);
				if (value) {
					core._nes_reset();
					core._nes_battery_snapshot();
				}
				break;
			}
			case 'stepBarrier':
				break;
			case 'restart':
				core._nes_reset();
				break;
			default:
				throw new Error('Unknown NES operation.');
		}
		const buffer = value instanceof Uint8Array ? value.buffer : value?.pixels?.pixels?.buffer;
		self.postMessage({ type: 'result', id, value }, buffer ? [buffer] : []);
	} catch (error) {
		self.postMessage({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
	}
};
