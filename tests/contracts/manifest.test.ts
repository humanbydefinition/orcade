// Manifest, HTML entry, settings, and packaged-asset contract checks.
// @ts-expect-error Node builtins are available when tests run in Node.
import { createHash } from 'node:crypto';
// @ts-expect-error Node builtins are available when tests run in Node.
import { existsSync, readFileSync, statSync } from 'node:fs';
// @ts-expect-error Node builtins are available when tests run in Node.
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILTER_PRESET_IDS, FILTER_PRESETS } from '../../src/display/presets';
import { REGION_ORDERS } from '../../src/library/catalog/editions';
import { FCEUMM_CORE_RELEASE } from '../../src/emulators/fceumm/core-release';
import { MELONDS_CORE_RELEASE } from '../../src/emulators/melonds/core-release';
import { SNES_CORE_RELEASE } from '../../src/emulators/snes/core-release';
import { DEFAULT_SETTINGS, decodeSettings, type Settings } from '../../src/settings/settings';
import { ALL_ROM_EXTENSIONS, SYSTEMS, SYSTEM_ORDER } from '../../src/shared/systems';
import { FILTER_SETTING_KEYS, SYSTEM_FILTER_KEYS, filterSettingKeyForSystem } from '../../src/settings/filter-keys';
import {
	FCEUMM_BUILD_PROMPT,
	MELONDS_BUILD_PROMPT,
	SNES9X_BUILD_PROMPT,
} from '../../src/player/ui/dock/core-build-prompts';
import {
	AUTO_SLOT,
	AUTO_STATE_FILE,
	AUTO_THUMBNAIL_FILE,
	MANUAL_SLOTS,
	STATE_SLOTS,
	slotStateFileName,
	slotThumbnailFileName,
} from '../../src/saves/slots';
import { REPO_ROOT } from './source-graph';

type ManifestSetting = {
	key: string;
	type: 'boolean' | 'number' | 'string';
	default: unknown;
	enum?: string[];
	minimum?: number;
	maximum?: number;
};

const manifestPath = join(REPO_ROOT, 'orca-plugin.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8') as string) as {
	manifestVersion: number;
	execution: string;
	pluginApi: number;
	main: string;
	icon: string;
	cover?: { path: string };
	screenshots?: Array<{ path: string }>;
	contributes: {
		panels: Array<{ id: string; entry: string; whenHidden?: string }>;
		customEditors: Array<{ id: string; entry: string; extensions?: string[]; contentKind?: string }>;
		newFiles: Array<{ id: string; extension: string }>;
		commands: Array<{ id: string }>;
		events: Array<{ on: string }>;
		statusBarItems: Array<{ id: string; command: string }>;
		settings: ManifestSetting[];
	};
};

function repoPathExists(path: string): boolean {
	const absolute = resolve(REPO_ROOT, path);
	return existsSync(absolute) && statSync(absolute).isFile();
}

describe('plugin manifest contract', () => {
	it('keeps the Orca entry contract and asset paths', () => {
		expect(manifest.manifestVersion).toBe(2);
		expect(manifest.execution).toBe('trusted-worker');
		expect(manifest.pluginApi).toBe(1);
		expect(manifest.main).toBe('src/worker/index.ts');
		expect(repoPathExists(manifest.main)).toBe(true);
		expect(manifest.icon).toBe('assets/icon.png');
		expect(repoPathExists(manifest.icon)).toBe(true);
		expect(manifest.cover?.path).toBe('assets/listing/cover.png');
		for (const screenshot of manifest.screenshots ?? []) expect(repoPathExists(screenshot.path)).toBe(true);

		const panel = manifest.contributes.panels.find((entry) => entry.id === 'orcade');
		expect(panel?.entry).toBe('src/entries/panel.html');
		expect(panel?.whenHidden).toBe('keep');
		expect(repoPathExists(panel!.entry)).toBe(true);

		const editors = new Map(manifest.contributes.customEditors.map((entry) => [entry.id, entry]));
		expect(editors.get('player')?.entry).toBe('src/entries/editor.html');
		expect(editors.get('launcher')?.entry).toBe('src/entries/editor.html');
		expect(editors.get('launcher')?.extensions).toEqual(['.orcade']);
		expect(editors.get('launcher')?.contentKind).toBe('text');
		expect(editors.get('player')?.contentKind).toBe('bytes');
		for (const editor of editors.values()) expect(repoPathExists(editor.entry)).toBe(true);

		const declaredExtensions = new Set<string>(
			(editors.get('player')?.extensions ?? []).map((ext) => ext.slice(1))
		);
		for (const system of SYSTEM_ORDER) {
			for (const extension of SYSTEMS[system].extensions) expect(declaredExtensions).toContain(extension);
		}
		expect(manifest.contributes.newFiles).toContainEqual(expect.objectContaining({ extension: '.orcade' }));

		const commandIds = new Set(manifest.contributes.commands.map((command) => command.id));
		expect(commandIds).toContain('orcade.toggle');
		for (const item of manifest.contributes.statusBarItems) expect(commandIds).toContain(item.command);
		expect(manifest.contributes.events.map((event) => event.on)).toContain('agent.status.changed');
	});

	it('matches runtime settings defaults, validation, and filter enums', () => {
		const settings = new Map(manifest.contributes.settings.map((setting) => [setting.key, setting]));
		expect(new Set(settings.keys())).toEqual(new Set(Object.keys(DEFAULT_SETTINGS)));
		for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
			const setting = settings.get(key as keyof Settings);
			expect(setting, key).toBeDefined();
			expect(setting!.default, key).toEqual(value);
			if (setting!.type === 'boolean') expect(typeof value).toBe('boolean');
			if (setting!.type === 'number') expect(typeof value).toBe('number');
			if (setting!.type === 'string') expect(typeof value).toBe('string');
		}

		const filterIds = ['off', ...FILTER_PRESETS.map((preset) => preset.id)];
		expect(FILTER_PRESET_IDS).toEqual(filterIds);
		expect(settings.has('filterGba') && settings.has('filterGb')).toBe(true);
		for (const key of FILTER_SETTING_KEYS) {
			expect(settings.get(key)?.enum, key).toEqual(filterIds);
		}
		for (const system of SYSTEM_ORDER) {
			expect(filterSettingKeyForSystem(system)).toBe(SYSTEM_FILTER_KEYS[system]);
			expect(settings.has(SYSTEM_FILTER_KEYS[system])).toBe(true);
		}
		expect(settings.has('aspect')).toBe(false);
		expect(settings.get('fastForward')?.enum).toEqual(['1', '2', '4']);
		expect(settings.get('regionOrder')?.enum).toEqual(Object.keys(REGION_ORDERS));

		const decoded = decodeSettings({});
		expect(decoded).toEqual(DEFAULT_SETTINGS);
		expect(AUTO_SLOT).toBe(9);
		expect(MANUAL_SLOTS).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect(STATE_SLOTS).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 9]);
		expect(slotStateFileName(AUTO_SLOT)).toBe(AUTO_STATE_FILE);
		expect(slotThumbnailFileName(AUTO_SLOT)).toBe(AUTO_THUMBNAIL_FILE);
		for (const setting of manifest.contributes.settings) {
			if (setting.enum) {
				for (const value of setting.enum) {
					const input = { ...DEFAULT_SETTINGS, [setting.key]: value };
					expect(
						(decodeSettings(input) as Record<string, unknown>)[setting.key],
						`${setting.key}=${value}`
					).toBe(value);
				}
			}
		}
	});
});

describe('core build instructions', () => {
	it.each([
		{ heading: 'Build the Snes9x core', release: SNES_CORE_RELEASE, prompt: SNES9X_BUILD_PROMPT },
		{ heading: 'Build the melonDS core', release: MELONDS_CORE_RELEASE, prompt: MELONDS_BUILD_PROMPT },
		{ heading: 'Build the FCEUmm core', release: FCEUMM_CORE_RELEASE, prompt: FCEUMM_BUILD_PROMPT },
	])('links to $heading and keeps the documented prompt aligned with the release', ({ heading, release, prompt }) => {
		const { pathname, hash } = new URL(release.sourceUrl);
		const path = pathname.replace('/humanbydefinition/orcade/blob/main/', '');
		const guide = readFileSync(join(REPO_ROOT, path), 'utf8') as string;
		const section = guide.split(/^## /m).find((text) => text.startsWith(`${heading}\n`));
		const promptBlock = /<summary>Build with a coding agent<\/summary>\n\n```text\n([\s\S]*?)\n```/.exec(
			section ?? ''
		);
		expect(promptBlock?.[1]).toBe(prompt);
		expect(hash).toBe(`#${heading.toLowerCase().replaceAll(' ', '-')}`);
		expect(prompt.split('\n').map((line) => line.trim())).toContain(release.build.command);
		expect(prompt).toContain(release.build.outputPath);
		expect(prompt).toContain(release.sha256);
		expect(prompt).toContain(`Emscripten ${release.emscripten}`);
	});

	it('uses the pinned DS Anywhere revision in the melonDS prompt', () => {
		expect(MELONDS_BUILD_PROMPT).toContain(MELONDS_CORE_RELEASE.upstreamRevision);
	});
});

describe('packaged assets', () => {
	it('ships emulator glue, worklets, and provenance without core binaries or chip dumps', () => {
		for (const path of [
			'vendor/mgba/mgba.js',
			'vendor/snes9x/snes9x.js',
			'vendor/snes9x/snes9x-state.js',
			'vendor/snes9x/snes9x-cartridge.js',
			'vendor/snes9x/LICENSE',
			'vendor/sdk/engine-specs.js',
			'vendor/snes9x/snes9x.sdk.js',
			'vendor/snes9x/snes9x-worklet.js',
			'vendor/snes9x/CORE.json',
			'vendor/melonds/melonds.js',
			'vendor/melonds/CORE.json',
			'vendor/fceumm/fceumm.js',
			'vendor/fceumm/LICENSE',
			'vendor/fceumm/CORE.json',
		]) {
			expect(repoPathExists(path), path).toBe(true);
		}
		for (const path of [
			'vendor/mgba/mgba.wasm',
			'vendor/snes9x/snes9x.wasm',
			'vendor/snes9x/snes9x-firmware.js',
			'vendor/snes9x/engine-specs.js',
			'vendor/mgba/engine-specs.js',
			'vendor/melonds/melonds.wasm',
			'vendor/fceumm/fceumm.wasm',
		]) {
			expect(repoPathExists(path), path).toBe(false);
		}
		const snesCore = readFileSync(join(REPO_ROOT, 'vendor/snes9x/snes9x.core.js'), 'utf8') as string;
		expect(snesCore).toContain('WebAssembly.compile(init.coreBytes)');
		expect(snesCore).toContain('prepareSnesState(data)');
		expect(snesCore).toContain('loadSnesCartridge(');
		expect(readFileSync(join(REPO_ROOT, 'vendor/snes9x/snes9x.js'), 'utf8')).not.toContain(
			'orcade_install_firmware'
		);
		expect(snesCore).not.toContain("new URL('./snes9x.wasm'");
		expect(snesCore).not.toContain('wasmUrl');
		const snesSdk = readFileSync(join(REPO_ROOT, 'vendor/snes9x/snes9x.sdk.js'), 'utf8') as string;
		expect(snesSdk).toContain('a local WebAssembly core is required');
		expect(snesSdk).toContain('portableSnesState(state.bytes)');
		expect(snesSdk).not.toContain('wasmUrl');
		const melons = readFileSync(join(REPO_ROOT, 'vendor/melonds/melonds.js'), 'utf8') as string;
		expect(melons).toContain('wasmBinary=Module["wasmBinary"]');
		expect(melons).toContain('Nintendo DS core bytes are required.');
		expect(melons).not.toContain('WebAssembly.instantiateStreaming');
		expect(melons).not.toContain('fetch(binaryFile');
		const mgbaCore = readFileSync(join(REPO_ROOT, 'vendor/mgba/mgba.core.js'), 'utf8') as string;
		expect(mgbaCore).toContain('WebAssembly.compile(init.coreBytes)');
		const workerClient = readFileSync(join(REPO_ROOT, 'src/emulators/melonds/worker-client.ts'), 'utf8') as string;
		expect(workerClient).toContain("new URL('./worker.js', import.meta.url)");
		const fceummGlue = readFileSync(join(REPO_ROOT, 'vendor/fceumm/fceumm.js'), 'utf8') as string;
		expect(fceummGlue).toContain('FCEUmm core bytes are required.');
		expect(fceummGlue).not.toContain('WebAssembly.instantiateStreaming');
		expect(fceummGlue).not.toContain('fetch(binaryFile');
		const fceummWorkerClient = readFileSync(
			join(REPO_ROOT, 'src/emulators/fceumm/worker-client.ts'),
			'utf8'
		) as string;
		expect(fceummWorkerClient).toContain("new URL('./worker.js', import.meta.url)");
	});
	it('keeps import pins aligned with vendor provenance and shipped-file checksums', () => {
		const snes = JSON.parse(readFileSync(join(REPO_ROOT, 'vendor/snes9x/CORE.json'), 'utf8') as string) as {
			byteLength: number;
			sha256: string;
		};
		const melonds = JSON.parse(readFileSync(join(REPO_ROOT, 'vendor/melonds/CORE.json'), 'utf8') as string) as {
			byteLength: number;
			sha256: string;
		};
		expect(snes.byteLength).toBe(SNES_CORE_RELEASE.byteLength);
		expect(snes.sha256).toBe(SNES_CORE_RELEASE.sha256);
		expect(melonds.byteLength).toBe(MELONDS_CORE_RELEASE.byteLength);
		expect(melonds.sha256).toBe(MELONDS_CORE_RELEASE.sha256);
		const fceumm = JSON.parse(readFileSync(join(REPO_ROOT, 'vendor/fceumm/CORE.json'), 'utf8') as string) as {
			byteLength: number;
			sha256: string;
		};
		expect(fceumm.byteLength).toBe(FCEUMM_CORE_RELEASE.byteLength);
		expect(fceumm.sha256).toBe(FCEUMM_CORE_RELEASE.sha256);
		for (const directory of ['vendor/mgba', 'vendor/snes9x', 'vendor/melonds', 'vendor/sdk', 'vendor/fceumm']) {
			const lines = (readFileSync(join(REPO_ROOT, directory, 'SHA256SUMS'), 'utf8') as string).trim().split('\n');
			expect(lines.length).toBeGreaterThan(0);
			for (const line of lines) {
				const [expected, name] = line.split('  ');
				const bytes = readFileSync(join(REPO_ROOT, directory, name));
				const actual = createHash('sha256').update(bytes).digest('hex');
				expect(actual, `${directory}/${name}`).toBe(expected);
				if (directory === 'vendor/mgba' && name.endsWith('.js')) {
					expect(bytes.toString('utf8'), name).toMatch(
						/^\/\* This Source Code Form is subject to the terms of the Mozilla Public[\s\S]*?https:\/\/mozilla\.org\/MPL\/2\.0\//
					);
				}
			}
		}
	});
	it('allows every supported ROM extension in both HTML file inputs', () => {
		for (const entry of ['src/entries/panel.html', 'src/entries/editor.html']) {
			const html = readFileSync(join(REPO_ROOT, entry), 'utf8') as string;
			const accept = /id="roms"[^>]*accept="([^"]+)"/.exec(html)?.[1] ?? /accept="([^"]+)"/.exec(html)?.[1];
			expect(accept, entry).toBeTruthy();
			const allowed = new Set((accept ?? '').split(',').map((extension) => extension.trim().toLowerCase()));
			for (const extension of ALL_ROM_EXTENSIONS) {
				expect(allowed.has(`.${extension}`), `${entry} accepts .${extension}`).toBe(true);
			}
		}
	});

	it('resolves every HTML script and stylesheet link', () => {
		for (const entry of ['src/entries/panel.html', 'src/entries/editor.html']) {
			const htmlPath = join(REPO_ROOT, entry);
			const html = readFileSync(htmlPath, 'utf8') as string;
			const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
			expect(references.length, entry).toBeGreaterThan(0);
			expect(references.some((ref) => ref.endsWith('.ts'))).toBe(true);
			for (const ref of references) {
				if (/^(?:https?:|data:)/.test(ref)) continue;
				const target = resolve(dirname(htmlPath), ref);
				expect(existsSync(target), `${entry} -> ${relative(REPO_ROOT, target)}`).toBe(true);
			}
		}
	});

	it('keeps worker scripts, worklets, shader files, and save decoder files present', () => {
		for (const path of [
			'src/emulators/melonds/worker.js',
			'src/emulators/melonds/worklet.js',
			'src/emulators/melonds/timing.js',
			'src/emulators/fceumm/worker.js',
			'src/emulators/fceumm/worklet.js',
			'src/emulators/fceumm/timing.js',
			'src/saves/zstd.ts',
			'vendor/fzstd/fzstd.js',
			'vendor/fzstd/fzstd.d.ts',
			'vendor/fzstd/LICENSE',
			'vendor/melonds/melonds.js',
			'vendor/mgba/mgba-worklet.js',
			'vendor/mgba/mgba.sdk.js',
			'vendor/snes9x/snes9x-worklet.js',
			'vendor/snes9x/snes9x.sdk.js',
		]) {
			expect(repoPathExists(path), path).toBe(true);
		}
		const presets = readFileSync(join(REPO_ROOT, 'src/display/presets.ts'), 'utf8') as string;
		for (const match of presets.matchAll(/new URL\('\.\/shaders\/([^']+)', import\.meta\.url\)/g)) {
			expect(repoPathExists(`src/display/shaders/${match[1]}`), match[1]).toBe(true);
		}
	});
});
