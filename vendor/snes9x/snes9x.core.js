/**
 * The running emulator, without the contract around it: one Snes9x module, its audio
 * graph, input, picture and battery RAM. `snes9x.sdk.ts` wraps it in the wasm-gaming
 * contract (Snes9xSDK / Snes9xPlay); nothing here is public API.
 *
 * Moved out of the 0.1 `load()` as it was — the loop, the audio clock, the input and
 * the live settings did not change with the contract.
 */
import { bindConfig, createSettingsStore, } from './snes9x.config.js';
import { loadSnesCartridge } from './snes9x-cartridge.js';
import { markSnesState, prepareSnesState } from './snes9x-state.js';
import { coerceOptionValue, DEFAULT_SNES9X_OPTIONS, SNES9X_ENGINE_OPTIONS, SNES9X_INTERPOLATION_IDS, SNES9X_LOG_LEVEL_IDS, SNES9X_REGION_IDS, } from './snes9x.options.js';
// The SNES renders 224 or 239 lines (doubled when a game turns on interlace).
// Cropping to 224 drops the rows most games leave as garbage; the offsets
// match upstream's OVERSCAN_CROP_ON handling in the libretro port.
const SNES_HEIGHT = 224;
const SNES_HEIGHT_EXTENDED = 239;
/**
 * Bit index of each control within a pad's active-high mask. Must stay in
 * sync with the BTN_* enum in scripts/shim/s9x_shim.cpp.
 */
const PAD_BITS = {
    b: 0, y: 1, select: 2, start: 3,
    up: 4, down: 5, left: 6, right: 7,
    a: 8, x: 9, l: 10, r: 11,
};
/**
 * Default keyboard bindings (KeyboardEvent.code → control). The face-button
 * layout mirrors the pad's diamond on the keyboard: X/Z on the bottom row are
 * B/Y, S/A on the row above are A/X.
 */
export const DEFAULT_KEYMAP = {
    'p1.up': 'ArrowUp',
    'p1.down': 'ArrowDown',
    'p1.left': 'ArrowLeft',
    'p1.right': 'ArrowRight',
    'p1.a': 'KeyS',
    'p1.b': 'KeyX',
    'p1.x': 'KeyA',
    'p1.y': 'KeyZ',
    'p1.l': 'KeyQ',
    'p1.r': 'KeyW',
    'p1.start': 'Enter',
    'p1.select': 'ShiftRight',
    'p2.up': 'KeyI',
    'p2.down': 'KeyK',
    'p2.left': 'KeyJ',
    'p2.right': 'KeyL',
    'p2.a': 'KeyH',
    'p2.b': 'KeyN',
    'p2.x': 'KeyG',
    'p2.y': 'KeyB',
    'p2.l': 'KeyT',
    'p2.r': 'KeyY',
    'p2.start': 'Digit2',
    'p2.select': 'Digit1',
};
/** AudioWorklet processor: a simple SPSC float ring fed int16 chunks. */

const scriptLoadCache = new Map();
function loadClassicScriptOnce(src) {
    const cached = scriptLoadCache.get(src);
    if (cached)
        return cached;
    const p = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`snes9x: failed to load script: ${src}`));
        document.head.appendChild(script);
    });
    scriptLoadCache.set(src, p);
    return p;
}
async function opfsDir(path, create) {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory)
        return null;
    try {
        let dir = await navigator.storage.getDirectory();
        for (const segment of path.split('/').filter(Boolean)) {
            dir = await dir.getDirectoryHandle(segment, { create });
        }
        return dir;
    }
    catch {
        return null;
    }
}
/** Copy bytes into the WASM heap; returns the pointer (caller frees). */
function heapAlloc(mod, bytes) {
    const ptr = mod._malloc(bytes.length);
    mod.HEAPU8.set(bytes, ptr);
    return ptr;
}
/**
 * Default gamepad buttons (standard mapping) per control. The SNES face buttons sit rotated
 * relative to a modern pad: the bottom / right buttons (0 / 1) are B / A, the left / top ones
 * (2 / 3) Y / X.
 */
export const DEFAULT_PADMAP = Object.freeze({
    b: 0,
    a: 1,
    y: 2,
    x: 3,
    l: 4,
    r: 5,
    select: 8,
    start: 9,
    up: 12,
    down: 13,
    left: 14,
    right: 15,
});
export async function createSnes9xCore(init) {
    const { canvas, rom: romBytes } = init;
    const settingsStore = createSettingsStore(init.settingsKey);
    const requested = init.options;
    // This package's defaults, then the player's persisted menu tweaks, then
    // whatever the host asked for explicitly — a caller-supplied option is a
    // deliberate choice and outranks the last session.
    const opts = { ...DEFAULT_SNES9X_OPTIONS };
    // The same object seen by key, which is what the live config writes through:
    // the loop reads `opts` every frame, so a menu change is picked up with no
    // further plumbing.
    const state = opts;
    const persisted = settingsStore.load();
    for (const option of SNES9X_ENGINE_OPTIONS) {
        const stored = persisted[option.key];
        if (stored !== undefined)
            state[option.key] = stored;
        const asked = requested[option.key];
        if (asked === undefined)
            continue;
        const value = coerceOptionValue(option, asked);
        if (value !== undefined)
            state[option.key] = value;
    }
    canvas.style.imageRendering = opts.renderFilter === 'pixelated' ? 'pixelated' : 'auto';
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d)
        throw new Error('snes9x: could not acquire a 2d canvas context');
    // --------------------------------------------------------------- module
    const wasm = await WebAssembly.compile(init.coreBytes);
    const jsUrl = init.jsUrl ?? new URL('./snes9x.js', import.meta.url).href;
    await loadClassicScriptOnce(jsUrl);
    const createModule = globalThis.createSnes9xModule;
    if (typeof createModule !== 'function') {
        throw new Error('snes9x: unable to initialize runtime module from snes9x.js');
    }
    const mod = await createModule({
        instantiateWasm(imports, receiveInstance) {
            const instance = new WebAssembly.Instance(wasm, imports);
            receiveInstance(instance, wasm);
            return instance.exports;
        },
    });
    // ---------------------------------------------------------------- audio
    const audioCtx = new AudioContext();
    const sampleRate = Math.round(audioCtx.sampleRate);
    const workletUrl = new URL('./snes9x-worklet.js', import.meta.url).href;
    await audioCtx.audioWorklet.addModule(workletUrl);
    const sink = new AudioWorkletNode(audioCtx, 'snes9x-sink', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
    });
    const gain = audioCtx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, opts.volume));
    sink.connect(gain).connect(audioCtx.destination);
    let enqueuedFrames = 0;
    let consumedFrames = 0;
    sink.port.onmessage = (e) => {
        consumedFrames = e.data;
    };

    // ----------------------------------------------------------------- boot
    mod._s9xwasm_set_loglevel(SNES9X_LOG_LEVEL_IDS[opts.logLevel]);
    // The APU resamples to whatever rate it is given, so handing it the
    // AudioContext's rate means no second resampling stage in JS.
    if (!mod._s9xwasm_setup(sampleRate, SNES9X_REGION_IDS[opts.region], SNES9X_INTERPOLATION_IDS[opts.interpolation])) {
        throw new Error('snes9x: core initialization failed');
    }
    mod._s9xwasm_set_multitap(opts.multitap ? 1 : 0);
    // s9xwasm_setup() installs the stock values for these two, so they are only
    // hacks once the SDK writes them.
    mod._s9xwasm_set_sprite_tiles_per_line?.(opts.maxSpriteTilesPerLine);
    mod._s9xwasm_set_superfx_multiplier?.(opts.superFXClockMultiplier);
    const romPtr = heapAlloc(mod, romBytes);
    try {
        loadSnesCartridge(mod, romPtr, romBytes.length);
    } catch (error) {
        sink.disconnect();
        gain.disconnect();
        await audioCtx.close().catch(() => {});
        throw error;
    } finally {
        mod._free(romPtr);
    }
    // Region comes from the cartridge header, so the framerate is only known
    // once the ROM is mapped — and changes if the region is later forced.
    let framerate = mod._s9xwasm_framerate_micro() / 1e6;
    let framesPerExec = sampleRate / framerate;
    // ---------------------------------------------------------- persistence
    const persistEnabled = init.persist && typeof navigator !== 'undefined';
    const sramSize = mod._s9xwasm_sram_size();
    let lastSram = null;
    let lastSramAt = null;
    const restoreSram = async () => {
        if (!persistEnabled || !sramSize)
            return;
        const dir = await opfsDir(init.storagePath, false);
        if (!dir)
            return;
        try {
            const handle = await dir.getFileHandle('sram.bin');
            const file = await handle.getFile();
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (bytes.length === sramSize) {
                mod.HEAPU8.set(bytes, mod._s9xwasm_sram_ptr());
                lastSram = bytes;
                lastSramAt = file.lastModified || Date.now();
            }
        }
        catch {
            // nothing saved yet for this namespace
        }
    };
    // Only what changed is written: a flush every few seconds must not rewrite the
    // same bytes forever.
    const persistSram = async () => {
        if (!persistEnabled || !sramSize)
            return false;
        const ptr = mod._s9xwasm_sram_ptr();
        const bytes = mod.HEAPU8.slice(ptr, ptr + sramSize);
        if (lastSram && lastSram.length === bytes.length && lastSram.every((b, i) => b === bytes[i]))
            return false;
        const dir = await opfsDir(init.storagePath, true);
        if (!dir)
            return false;
        try {
            const handle = await dir.getFileHandle('sram.bin', { create: true });
            const writable = await handle.createWritable();
            await writable.write(bytes);
            await writable.close();
            lastSram = bytes;
            lastSramAt = Date.now();
            return true;
        }
        catch {
            // persistence is best-effort
            return false;
        }
    };
    // SRAM lives inside the cart's memory map, so it must be restored after
    // power-on rather than before.
    mod._s9xwasm_reset();
    await restoreSram();
    // ---------------------------------------------------------------- input
    const keyMasks = [0, 0, 0, 0, 0];
    const padMasks = [0, 0, 0, 0, 0];
    const sentMasks = [-1, -1, -1, -1, -1];
    let codeToControl = new Map();
    const heldCodes = new Set();
    const pushInputs = () => {
        for (let p = 0; p < 5; p++) {
            const mask = keyMasks[p] | padMasks[p];
            if (mask !== sentMasks[p]) {
                sentMasks[p] = mask;
                mod._s9xwasm_input(p, mask);
            }
        }
    };
    const recomputeKeyMasks = () => {
        keyMasks.fill(0);
        for (const code of heldCodes) {
            const ctl = codeToControl.get(code);
            if (ctl)
                keyMasks[ctl.pad] |= 1 << ctl.bit;
        }
        pushInputs();
    };
    const buildKeymap = (map) => {
        codeToControl = new Map();
        for (const [action, entry] of Object.entries(map)) {
            const dot = action.indexOf('.');
            if (dot < 0)
                continue;
            const pad = { p1: 0, p2: 1, p3: 2, p4: 3, p5: 4 }[action.slice(0, dot)];
            const bit = PAD_BITS[action.slice(dot + 1)];
            if (pad === undefined || bit === undefined)
                continue;
            const codes = Array.isArray(entry) ? entry : entry ? [entry] : [];
            for (const code of codes) {
                if (typeof code === 'string' && code)
                    codeToControl.set(code, { pad, bit });
            }
        }
    };
    buildKeymap(DEFAULT_KEYMAP);
    // Gamepad button per control (standard mapping), for every pad; the left stick always moves too.
    let padTable = { ...DEFAULT_PADMAP };
    const setControls = (controls) => {
        if (controls.keys !== undefined) {
            const keys = {};
            for (const [control, value] of Object.entries(controls.keys)) {
                if (Array.isArray(value))
                    keys[`p1.${control}`] = value.filter((code) => typeof code === 'string' && code);
                else if (typeof value === 'string' && value)
                    keys[`p1.${control}`] = value;
            }
            buildKeymap(keys);
        }
        padTable = { ...DEFAULT_PADMAP };
        for (const [control, button] of Object.entries(controls.buttons ?? {})) {
            if (Number.isInteger(button) && control in padTable)
                padTable[control] = button;
        }
        heldCodes.clear();
        keyMasks.fill(0);
        pushInputs();
    };
    const applyKey = (code, down) => {
        const ctl = codeToControl.get(code);
        if (!ctl)
            return false;
        if (down)
            heldCodes.add(code);
        else
            heldCodes.delete(code);
        recomputeKeyMasks();
        return true;
    };
    const onKeyDown = (e) => {
        if (e.repeat)
            return;
        if (applyKey(e.code, true))
            e.preventDefault();
    };
    const onKeyUp = (e) => {
        if (applyKey(e.code, false))
            e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    /**
     * Gamepad polling (standard mapping). The SNES face buttons sit rotated
     * relative to a modern pad, so the physical bottom/right buttons (0/1) map
     * to B/A and the left/top ones (2/3) to Y/X — the layout every SNES pad
     * has had.
     */
    const pollGamepads = () => {
        if (!opts.gamepads || !navigator.getGamepads)
            return;
        const pads = navigator.getGamepads();
        const maxPads = opts.multitap ? 5 : 2;
        let changed = false;
        for (let p = 0; p < maxPads; p++) {
            const pad = pads[p];
            let mask = 0;
            if (pad && pad.connected) {
                const btn = (control) => !!pad.buttons[padTable[control]]?.pressed;
                const ax = (i) => pad.axes[i] ?? 0;
                for (const control of ['b', 'a', 'y', 'x', 'l', 'r', 'select', 'start']) {
                    if (btn(control))
                        mask |= 1 << PAD_BITS[control];
                }
                if (btn('up') || ax(1) < -0.4)
                    mask |= 1 << PAD_BITS.up;
                if (btn('down') || ax(1) > 0.4)
                    mask |= 1 << PAD_BITS.down;
                if (btn('left') || ax(0) < -0.4)
                    mask |= 1 << PAD_BITS.left;
                if (btn('right') || ax(0) > 0.4)
                    mask |= 1 << PAD_BITS.right;
            }
            if (mask !== padMasks[p]) {
                padMasks[p] = mask;
                changed = true;
            }
        }
        if (changed)
            pushInputs();
    };
    // Browsers may refuse to start audio without a user gesture; retry on the
    // next interaction if the context comes up suspended.
    const resumeAudio = () => {
        if (audioCtx.state === 'suspended')
            void audioCtx.resume().catch(() => {});
    };
    window.addEventListener('pointerdown', resumeAudio);
    window.addEventListener('keydown', resumeAudio);
    // --------------------------------------------------------------- render
    // Frame geometry changes at runtime: games switch between 224 and 239
    // lines, and hi-res/interlace modes double either dimension mid-game.
    let imageData = null;
    let lastW = 0;
    let lastH = 0;
    // Square-pixel mode still needs the 8:7 correction the SNES applies; 4:3 is
    // what the same picture looked like on a CRT. Kept apart from the resize
    // below so the menu can restyle the canvas without a new frame.
    const applyAspect = () => {
        if (!lastW)
            return;
        canvas.style.aspectRatio = opts.aspect === '4:3' ? '4 / 3' : `${lastW} / ${lastH}`;
        init.onResize?.();
    };
    const renderFrame = () => {
        const w = mod._s9xwasm_frame_width();
        const h = mod._s9xwasm_frame_height();
        if (w <= 0 || h <= 0)
            return;
        // Crop the overscan rows, keeping the interlaced modes' 2x scale.
        let srcY = 0;
        let outH = h;
        if (opts.cropOverscan) {
            if (h === SNES_HEIGHT_EXTENDED) {
                srcY = 7;
                outH = SNES_HEIGHT;
            }
            else if (h === SNES_HEIGHT_EXTENDED * 2) {
                srcY = 14;
                outH = SNES_HEIGHT * 2;
            }
        }
        if (w !== lastW || outH !== lastH || !imageData) {
            canvas.width = w;
            canvas.height = outH;
            imageData = ctx2d.createImageData(w, outH);
            lastW = w;
            lastH = outH;
            applyAspect();
        }
        const ptr = mod._s9xwasm_frame_rgba() + srcY * w * 4;
        imageData.data.set(mod.HEAPU8.subarray(ptr, ptr + w * outH * 4));
        ctx2d.putImageData(imageData, 0, 0);
    };
    // ------------------------------------------------------------ main loop
    // Audio-clocked pacing: keep ~90ms of audio queued ahead of the worklet's
    // consumption. While the AudioContext is suspended (no consumption), fall
    // back to wall-clock pacing so video still runs.
    const TARGET_BUFFER = Math.round(sampleRate * 0.09);
    const MAX_FRAMES_PER_TICK = 5;
    let rafId = 0;
    let running = false;
    let paused = false;
    let wallClockFrames = 0;
    let wallClockStart = 0;
    let persistTimer = null;
    // Audio-clocked pacing only works while the audio clock actually advances.
    // A context can report `running` and still never render a quantum when
    // there is no output device (headless browsers, VMs without a sound card),
    // and then the buffer deficit never reappears and the picture freezes for
    // good. Watch AudioContext.currentTime and treat a clock that has not moved
    // for half a second as stalled, so pacing falls back to the wall clock.
    const AUDIO_STALL_MS = 500;
    let audioClockTime = -1;
    let audioClockWall = 0;
    let audioStalled = false;
    const audioClockAdvancing = (now) => {
        const t = audioCtx.currentTime;
        if (t !== audioClockTime) {
            audioClockTime = t;
            audioClockWall = now;
            audioStalled = false;
        }
        else if (now - audioClockWall > AUDIO_STALL_MS) {
            audioStalled = true;
        }
        return !audioStalled;
    };
    let fastForward = 1;
    const runFrames = (count) => {
        for (let i = 0; i < count; i++) {
            // Only the last frame of a catch-up burst reaches the canvas.
            mod._s9xwasm_skip_render(i < count - 1 ? 1 : 0);
            const samps = mod._s9xwasm_exec();
            if (samps > 0 && (fastForward === 1 || i === count - 1)) {
                const ptr = mod._s9xwasm_audio_ptr();
                const chunk = mod.HEAP16.slice(ptr >> 1, (ptr >> 1) + samps);
                sink.port.postMessage(chunk, [chunk.buffer]);
                enqueuedFrames += samps >> 1;
            }
        }
    };
    const tick = (now) => {
        if (!running || paused)
            return;
        rafId = requestAnimationFrame(tick);
        pollGamepads();
        let frames = 0;
        if (audioCtx.state === 'running' && audioClockAdvancing(now) && fastForward === 1) {
            const buffered = enqueuedFrames - consumedFrames;
            const deficit = TARGET_BUFFER - buffered;
            if (deficit > 0)
                frames = Math.ceil(deficit / framesPerExec);
            wallClockStart = 0;
        }
        else {
            // Wall-clock fallback (audio blocked or stalled): accumulate at the
            // core framerate.
            if (!wallClockStart) {
                wallClockStart = now;
                wallClockFrames = 0;
            }
            const due = Math.floor(((now - wallClockStart) / 1000) * framerate * fastForward);
            frames = due - wallClockFrames;
            wallClockFrames = due;
        }
        frames = Math.max(0, Math.min(MAX_FRAMES_PER_TICK * fastForward, frames));
        if (frames > 0) {
            runFrames(frames);
            renderFrame();
            init.onFrames?.(frames);
        }
    };
    const startLoop = () => {
        if (rafId)
            cancelAnimationFrame(rafId);
        wallClockStart = 0;
        rafId = requestAnimationFrame(tick);
    };
    // -------------------------------------------------------- live settings
    // The region the cartridge was mapped with. The core reads the forced
    // standard in InitROM and clears it there, so a change only lands by
    // re-mapping the cartridge — which is why the option is tagged "needs
    // reset" and applied from reset() below.
    let mappedRegion = opts.region;
    const remapCartridge = () => {
        // Battery RAM survives both a power cycle on hardware and S9xReset here,
        // so it is carried across the re-map rather than lost to it.
        const sramPtr = mod._s9xwasm_sram_ptr();
        const sram = sramSize ? mod.HEAPU8.slice(sramPtr, sramPtr + sramSize) : null;
        mod._s9xwasm_set_region?.(SNES9X_REGION_IDS[opts.region]);
        const ptr = heapAlloc(mod, romBytes);
        const ok = mod._s9xwasm_load_rom(ptr, romBytes.length);
        mod._free(ptr);
        if (!ok)
            throw new Error('snes9x: ROM re-load failed while changing region');
        mappedRegion = opts.region;
        framerate = mod._s9xwasm_framerate_micro() / 1e6;
        framesPerExec = sampleRate / framerate;
        mod._s9xwasm_reset();
        if (sram)
            mod.HEAPU8.set(sram, mod._s9xwasm_sram_ptr());
    };
    /**
     * How each setting reaches the running emulator. A key left out here — or
     * dropped because the loaded wasm predates its shim setter — is reported as
     * unsupported and does not appear in the menu.
     */
    const appliers = {
        renderFilter: (value) => {
            canvas.style.imageRendering = value === 'pixelated' ? 'pixelated' : 'auto';
        },
        aspect: () => applyAspect(),
        cropOverscan: () => {
            // Forces the resize path, which re-crops and re-sizes the backing store.
            lastH = 0;
            renderFrame();
        },
        volume: (value) => {
            gain.gain.value = Math.max(0, Math.min(1, Number(value)));
        },
        gamepads: (value) => {
            // Whatever a pad was holding when polling stopped would otherwise stay
            // pressed forever.
            if (!value) {
                padMasks.fill(0);
                pushInputs();
            }
        },
        multitap: (value) => mod._s9xwasm_set_multitap(value ? 1 : 0),
        logLevel: (value) => mod._s9xwasm_set_loglevel(SNES9X_LOG_LEVEL_IDS[value]),
    };
    const setInterpolation = mod._s9xwasm_set_interpolation;
    if (setInterpolation) {
        appliers.interpolation = (value) => setInterpolation.call(mod, SNES9X_INTERPOLATION_IDS[value]);
    }
    const setSpriteTiles = mod._s9xwasm_set_sprite_tiles_per_line;
    if (setSpriteTiles) {
        appliers.maxSpriteTilesPerLine = (value) => setSpriteTiles.call(mod, Number(value));
    }
    const setSuperFX = mod._s9xwasm_set_superfx_multiplier;
    if (setSuperFX) {
        appliers.superFXClockMultiplier = (value) => setSuperFX.call(mod, Number(value));
    }
    if (mod._s9xwasm_set_region) {
        // Recorded now, applied by reset().
        appliers.region = () => { };
    }
    const engineConfig = bindConfig(state, appliers);
    const reset = () => {
        if (opts.region !== mappedRegion)
            remapCartridge();
        else
            mod._s9xwasm_reset();
    };
    const core = {
        config: engineConfig,
        aspect: () => (opts.aspect === '4:3' || !lastW ? 4 / 3 : lastW / lastH),
        start() {
            if (running)
                return;
            running = true;
            paused = false;
            resumeAudio();
            startLoop();
            if (persistEnabled && sramSize) {
                persistTimer = setInterval(() => void persistSram(), 15000);
            }
        },
        pause() {
            if (!running || paused)
                return;
            paused = true;
            cancelAnimationFrame(rafId);
            rafId = 0;
            void audioCtx.suspend().catch(() => {});
            void persistSram();
        },
        resume() {
            if (!running || !paused)
                return;
            paused = false;
            void audioCtx.resume().catch(() => {});
            startLoop();
        },
        reset,
        saveState() {
            const size = mod._s9xwasm_state_size();
            const ptr = mod._s9xwasm_state_save();
            if (!ptr || !size)
                throw new Error('snes9x: failed to save state');
            return markSnesState(mod.HEAPU8.slice(ptr, ptr + size));
        },
        loadState(data) {
            data = prepareSnesState(data);
            if (!data) return false;
            const ptr = heapAlloc(mod, data);
            const ok = mod._s9xwasm_state_load(ptr, data.length);
            mod._free(ptr);
            // The picture of the loaded moment, now — not on the next frame the loop runs.
            if (ok) {
                mod._s9xwasm_skip_render(0);
                renderFrame();
            }
            return !!ok;
        },
        snapshot() {
            if (!lastW)
                return Promise.resolve(null);
            return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
        },
        persistSram,
        sramInfo: () => ({
            supported: sramSize > 0,
            size: sramSize,
            savedAt: lastSramAt,
        }),
        exportSram: () => {
            if (!sramSize)
                return null;
            const ptr = mod._s9xwasm_sram_ptr();
            return mod.HEAPU8.slice(ptr, ptr + sramSize);
        },
        async importSram(bytes) {
            if (!sramSize)
                throw new Error('This SNES cartridge does not have battery save memory.');
            const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
            if (data.length !== sramSize)
                throw new Error(`Expected a ${sramSize}-byte battery save for this cartridge, got ${data.length} bytes.`);
            mod.HEAPU8.set(data, mod._s9xwasm_sram_ptr());
            lastSram = null;
            await persistSram();
            if (!lastSram) {
                lastSram = data.slice();
                lastSramAt = Date.now();
            }
            reset();
        },
        setFastForward: (multiplier) => {
            fastForward = Math.max(1, Math.min(8, Math.floor(multiplier) || 1));
        },
        setControls,
        async destroy() {
            running = false;
            paused = false;
            if (rafId)
                cancelAnimationFrame(rafId);
            rafId = 0;
            if (persistTimer)
                clearInterval(persistTimer);
            persistTimer = null;
            await persistSram();
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('pointerdown', resumeAudio);
            window.removeEventListener('keydown', resumeAudio);
            sink.disconnect();
            gain.disconnect();
            await audioCtx.close().catch(() => { });
        },
    };
    return core;
}
