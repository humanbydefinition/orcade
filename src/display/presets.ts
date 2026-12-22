// Curated display filter presets and async GLSL ES 3.00 shader loader.
// Shader sources live as standalone .vert/.frag files under ./shaders/ with
// per-file license headers; copyleft license texts ship in vendor/shaders/licenses/.

const UPSTREAM = 'https://github.com/libretro/slang-shaders/blob/4227936b46c9f5a843e28031e449689c7a4df585';

const PASSTHROUGH_VERT = new URL('./shaders/passthrough.vert', import.meta.url);
const PASSTHROUGH_FRAG = new URL('./shaders/passthrough.frag', import.meta.url);

/** Configuration for a single shader pass in a display filter preset. */
export type FilterPass = {
	vertexUrl: URL;
	fragmentUrl: URL;
	filterLinear: boolean;
	mipmaps: boolean;
	scaleType: 'viewport' | 'source';
	scale: number;
	parameters: Record<string, number>;
};

/** Filter pass augmented with its loaded GLSL vertex and fragment shader source code. */
export type LoadedFilterPass = FilterPass & {
	vertex: string;
	fragment: string;
};

/** Curated display filter preset metadata and ordered shader pass definitions. */
export type FilterPreset = {
	id: string;
	name: string;
	group: string;
	systems: string[];
	description: string;
	author: string;
	authorShort: string;
	authorUrl?: string;
	license: string;
	details: string;
	sourceUrl: string;
	passes: FilterPass[];
};

/** Async function that loads raw GLSL shader source text from a URL. */
export type ShaderLoader = (url: URL) => Promise<string>;

/** Built-in display filter presets available for handheld and CRT systems. */
export const FILTER_PRESETS: readonly FilterPreset[] = [
	{
		id: 'authentic-gbc',
		name: 'Authentic GBC',
		group: 'Handheld',
		systems: ['gb', 'gbc'],
		description: 'Accurate DMG/GBC subpixels',
		author: 'fishku',
		authorShort: 'fishku',
		license: 'CC0',
		details:
			'Vectorizes Game Boy Color subpixels from measurements of real hardware, including the notch between subpixels. Best results at integer scales.',
		sourceUrl: `${UPSTREAM}/handheld/authentic_gbc_single_pass.slangp`,
		passes: [
			{
				vertexUrl: new URL('./shaders/authentic-gbc.vert', import.meta.url),
				fragmentUrl: new URL('./shaders/authentic-gbc.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					AUTH_GBC_SETTINGS: 0,
					AUTH_GBC_BRIG: 0.6,
					AUTH_GBC_BLUR: 0.3,
					AUTH_GBC_SUBPX: 0,
					AUTH_GBC_SUBPX_ORIENTATION: 0,
				},
			},
		],
	},
	{
		id: 'lcd3x',
		name: 'LCD 3X',
		group: 'Handheld',
		systems: ['gb', 'gbc', 'gba'],
		description: 'LCD grid with colour separation',
		author: 'Gigaherz',
		authorShort: 'Gigaherz',
		authorUrl: 'https://github.com/gigaherz',
		license: 'Public domain',
		details:
			'Sine-wave LCD grid with independent horizontal and vertical brightening. Lightweight and works at any scale.',
		sourceUrl: `${UPSTREAM}/handheld/lcd3x.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/lcd3x.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					brighten_scanlines: 16,
					brighten_lcd: 4,
				},
			},
		],
	},
	{
		id: 'dot-matrix',
		name: 'Dot matrix',
		group: 'Handheld',
		systems: ['gb', 'gbc', 'gba'],
		description: 'Soft, blooming dot-matrix pixels',
		author: 'Themaister',
		authorShort: 'Themaister',
		authorUrl: 'https://github.com/Themaister',
		license: 'Public domain',
		details:
			'Each source pixel blooms as a soft dot with neighbour bleed, mimicking dot-matrix LCDs, with author-tuned gamma, shine and blend defaults.',
		sourceUrl: `${UPSTREAM}/handheld/dot.slangp`,
		passes: [
			{
				vertexUrl: new URL('./shaders/dot-matrix.vert', import.meta.url),
				fragmentUrl: new URL('./shaders/dot-matrix.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					gamma: 2.4,
					shine: 0.05,
					blend: 0.65,
					soft: 0,
				},
			},
		],
	},
	{
		id: 'zfast-lcd',
		name: 'ZFast LCD',
		group: 'Handheld',
		systems: ['gb', 'gbc', 'gba'],
		description: 'Lightweight LCD border darkening',
		author: 'Greg Hogan',
		authorShort: 'Greg Hogan',
		license: 'GPL-2.0-or-later',
		details:
			'Nearest-neighbor scaling with darkened pixel borders for a low-resolution LCD grid. Designed to run full speed on modest hardware.',
		sourceUrl: `${UPSTREAM}/handheld/zfast-lcd.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/zfast-lcd.frag', import.meta.url),
				filterLinear: true,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					BORDERMULT: 14,
					GBAGAMMA: 1,
				},
			},
		],
	},
	{
		id: 'agb001',
		name: 'AGB-001',
		group: 'Handheld',
		systems: ['gba'],
		description: 'Original GBA reflective screen',
		author: 'endrift',
		authorShort: 'endrift',
		authorUrl: 'https://github.com/endrift',
		license: 'MPL-2.0',
		details:
			'Recreation of the original Game Boy Advance reflective TFT, rendered at 4x for subpixel striping and lifted blacks, then smoothed to the screen.',
		sourceUrl: `${UPSTREAM}/handheld/agb001.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/agb001.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'source',
				scale: 4,
				parameters: {},
			},
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: PASSTHROUGH_FRAG,
				filterLinear: true,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {},
			},
		],
	},
	{
		id: 'ags001',
		name: 'AGS-001',
		group: 'Handheld',
		systems: ['gba'],
		description: 'GBA SP frontlit screen',
		author: 'endrift',
		authorShort: 'endrift',
		authorUrl: 'https://github.com/endrift',
		license: 'MPL-2.0',
		details:
			'Recreation of the illuminated Game Boy Advance SP (AGS-001) frontlit screen, with light bleed and a faint reflection pass.',
		sourceUrl: `${UPSTREAM}/handheld/ags001.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/ags001-lcd.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'source',
				scale: 4,
				parameters: {},
			},
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/ags001-light.frag', import.meta.url),
				filterLinear: true,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					reflectionBrightness: 0.07,
					reflectionDistanceX: 0,
					reflectionDistanceY: 0.025,
					lightBrightness: 1,
				},
			},
		],
	},
	{
		id: 'zfast-crt',
		name: 'ZFast CRT',
		group: 'CRT',
		systems: ['snes', 'nes'],
		description: 'Fast scanlines and aperture mask',
		author: 'Greg Hogan',
		authorShort: 'Greg Hogan',
		license: 'GPL-2.0-or-later',
		details:
			'Weighted-linear sharpness, brightness-dependent scanlines and a fine aperture mask. Runs full speed even on low-power hardware.',
		sourceUrl: `${UPSTREAM}/crt/zfast-crt.slangp`,
		passes: [
			{
				vertexUrl: new URL('./shaders/zfast-crt.vert', import.meta.url),
				fragmentUrl: new URL('./shaders/zfast-crt.frag', import.meta.url),
				filterLinear: true,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					BLURSCALEX: 0.3,
					LOWLUMSCAN: 6,
					HILUMSCAN: 8,
					BRIGHTBOOST: 1.25,
					MASK_DARK: 0.25,
					MASK_FADE: 0.8,
				},
			},
		],
	},
	{
		id: 'crt-aperture',
		name: 'CRT aperture',
		group: 'CRT',
		systems: ['snes', 'nes'],
		description: 'Aperture grille with glow',
		author: 'EasyMode',
		authorShort: 'EasyMode',
		authorUrl: 'https://forums.libretro.com/u/EasyMode',
		license: 'GPL',
		details:
			'Aperture-grille CRT with glow and halation, built for high-resolution displays and still decent at non-integer scales.',
		sourceUrl: `${UPSTREAM}/crt/crt-aperture.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/crt-aperture.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					SHARPNESS_IMAGE: 1,
					SHARPNESS_EDGES: 3,
					GLOW_WIDTH: 0.5,
					GLOW_HEIGHT: 0.5,
					GLOW_HALATION: 0.1,
					GLOW_DIFFUSION: 0.05,
					MASK_COLORS: 2,
					MASK_STRENGTH: 0.3,
					MASK_SIZE: 1,
					SCANLINE_SIZE_MIN: 0.5,
					SCANLINE_SIZE_MAX: 1.5,
					SCANLINE_SHAPE: 2.5,
					SCANLINE_OFFSET: 1,
					GAMMA_INPUT: 2.4,
					GAMMA_OUTPUT: 2.4,
					BRIGHTNESS: 1.5,
				},
			},
		],
	},
	{
		id: 'crt-easymode',
		name: 'CRT easymode',
		group: 'CRT',
		systems: ['snes', 'nes'],
		description: 'Simple, flat CRT',
		author: 'EasyMode',
		authorShort: 'EasyMode',
		authorUrl: 'https://forums.libretro.com/u/EasyMode',
		license: 'GPL',
		details:
			'Flat, fast CRT for 1080p-class displays: dilation, Lanczos sharpness, cosine scanlines and an RGB dot mask. The author recommends turning off integer scaling.',
		sourceUrl: `${UPSTREAM}/crt/crt-easymode.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/crt-easymode.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					SHARPNESS_H: 0.5,
					SHARPNESS_V: 1,
					MASK_STRENGTH: 0.3,
					MASK_DOT_WIDTH: 1,
					MASK_DOT_HEIGHT: 1,
					MASK_STAGGER: 0,
					MASK_SIZE: 1,
					SCANLINE_STRENGTH: 1,
					SCANLINE_BEAM_WIDTH_MIN: 1.5,
					SCANLINE_BEAM_WIDTH_MAX: 1.5,
					SCANLINE_BRIGHT_MIN: 0.35,
					SCANLINE_BRIGHT_MAX: 0.65,
					SCANLINE_CUTOFF: 400,
					GAMMA_INPUT: 2,
					GAMMA_OUTPUT: 1.8,
					BRIGHT_BOOST: 1.2,
					DILATION: 1,
				},
			},
		],
	},
	{
		id: 'newpixie-mini',
		name: 'NewPixie CRT',
		group: 'CRT',
		systems: ['snes', 'nes'],
		description: 'Curved screen with vignette',
		author: 'Mattias Gustavsson, adapted by hunterk',
		authorShort: 'M. Gustavsson',
		authorUrl: 'https://github.com/mattiasgustavsson',
		license: 'MIT or Unlicense',
		details:
			'Single-pass curved CRT with barrel distortion, chromatic aberration and vignette; the mini variant of the NewPixie CRT by Mattias Gustavsson, adapted for slang by hunterk.',
		sourceUrl: `${UPSTREAM}/crt/newpixie-mini.slangp`,
		passes: [
			{
				vertexUrl: PASSTHROUGH_VERT,
				fragmentUrl: new URL('./shaders/newpixie-mini.frag', import.meta.url),
				filterLinear: false,
				mipmaps: false,
				scaleType: 'viewport',
				scale: 1,
				parameters: {
					curvature: 2,
					vignette: 1,
				},
			},
		],
	},
];

/** Display filter IDs allowed in settings: `off` plus every built-in preset ID. */
export const FILTER_PRESET_IDS: readonly string[] = ['off', ...FILTER_PRESETS.map((preset) => preset.id)];

/**
 * Check whether a value is an allowed display filter setting ID.
 *
 * @param value Candidate filter ID.
 * @returns `true` for `off` or a built-in preset ID.
 */
export function isFilterPresetId(value: unknown): value is string {
	return typeof value === 'string' && FILTER_PRESET_IDS.includes(value);
}

/**
 * Look up a built-in filter preset by its identifier.
 *
 * @param id - Preset ID, `'off'`, or null/undefined to disable filtering.
 * @returns Matching preset, or null when disabled or not found.
 */
export function resolveFilterPreset(id: string | null | undefined): FilterPreset | null {
	if (!id || id === 'off') return null;
	return FILTER_PRESETS.find((preset) => preset.id === id) ?? null;
}

type NodeFsPromises = {
	readFile(path: URL, encoding: 'utf8'): Promise<string>;
};

type ProcessWithBuiltin = {
	getBuiltinModule?: (name: string) => unknown;
};

async function defaultLoadShader(url: URL): Promise<string> {
	if (url.protocol === 'file:') {
		const proc = (globalThis as { process?: ProcessWithBuiltin }).process;
		const fs = proc?.getBuiltinModule?.('node:fs/promises') as NodeFsPromises | undefined;
		if (fs) return fs.readFile(url, 'utf8');
	}
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Could not load shader ${url.pathname} (${response.status})`);
	}
	return response.text();
}

const shaderCache = new Map<string, Promise<string>>();

/**
 * Load a GLSL shader source file, caching results when using the default loader.
 *
 * @param url - URL of the `.vert` or `.frag` shader asset.
 * @param loader - Optional custom shader loader used instead of the cached default loader.
 * @returns Shader source text.
 */
export function loadShaderSource(url: URL, loader?: ShaderLoader): Promise<string> {
	if (loader) return loader(url);
	const key = url.href;
	const cached = shaderCache.get(key);
	if (cached) return cached;
	const pending = defaultLoadShader(url).catch((error) => {
		shaderCache.delete(key);
		throw error;
	});
	shaderCache.set(key, pending);
	return pending;
}

/**
 * Load the vertex and fragment GLSL sources for every pass in a filter preset.
 *
 * @param preset - Filter preset whose shader passes should be loaded.
 * @param loader - Optional custom shader loader.
 * @returns Ordered list of passes paired with their loaded shader sources.
 */
export function loadPresetPasses(preset: FilterPreset, loader?: ShaderLoader): Promise<LoadedFilterPass[]> {
	return Promise.all(
		preset.passes.map(async (pass) => {
			const [vertex, fragment] = await Promise.all([
				loadShaderSource(pass.vertexUrl, loader),
				loadShaderSource(pass.fragmentUrl, loader),
			]);
			return { ...pass, vertex, fragment };
		})
	);
}
