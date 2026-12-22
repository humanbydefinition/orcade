// Architecture boundary checks parsed from production source with the TypeScript compiler.
import { describe, expect, it } from 'vitest';
import {
	collectSourceGraph,
	collectTestFiles,
	layerOf,
	parseSourceReferences,
	REPO_ROOT,
	SRC_DIR,
	resolveAssetPath,
	resolveModuleSpecifier,
	toPosix,
} from './source-graph';
// @ts-expect-error Node builtins are available when tests run in Node.
import { relative, resolve } from 'node:path';

const graph = collectSourceGraph(SRC_DIR);
const productionPaths = graph.map((file) => file.path);

function modulesFrom(file: (typeof graph)[number]) {
	return file.references
		.filter((ref) => ref.kind === 'module' || ref.kind === 'dynamic-import')
		.map((ref) => ({ ...ref, resolved: resolveModuleSpecifier(file.absolutePath, ref.specifier) }));
}

function formatViolation(rule: string, source: string, target: string, line?: number): string {
	return `${rule}: ${source}${line ? `:${line}` : ''} -> ${target}`;
}

describe('architecture boundaries', () => {
	it('src/ contains zero test files', () => {
		const testFiles = collectTestFiles(SRC_DIR).map((file) =>
			toPosix(relative(REPO_ROOT, resolve(REPO_ROOT, file)))
		);
		expect(testFiles, `Test files found under src/:\n${testFiles.join('\n')}`).toEqual([]);
	});

	it('keeps production modules reachable from a plugin entry point', () => {
		const files = new Map(graph.map((file) => [file.path, file]));
		const reached = new Set<string>();
		function visit(path: string): void {
			const file = files.get(path);
			if (!file || reached.has(path)) return;
			reached.add(path);
			for (const reference of file.references) {
				const target =
					reference.kind === 'asset'
						? resolveAssetPath(file.absolutePath, reference.specifier)
						: resolveModuleSpecifier(file.absolutePath, reference.specifier);
				if (target) visit(target);
			}
		}

		for (const entry of ['src/entries/panel.ts', 'src/entries/editor.ts', 'src/worker/index.ts']) visit(entry);
		expect(productionPaths.filter((path) => !reached.has(path))).toEqual([]);
	});

	it('every relative module import and literal asset URL resolves', () => {
		const violations: string[] = [];
		for (const file of graph) {
			for (const ref of file.references) {
				if (ref.kind === 'asset') {
					if (!resolveAssetPath(file.absolutePath, ref.specifier)) {
						violations.push(formatViolation('unresolved asset', file.path, ref.specifier, ref.line));
					}
				} else if (ref.specifier.startsWith('.')) {
					if (!resolveModuleSpecifier(file.absolutePath, ref.specifier)) {
						violations.push(formatViolation('unresolved module', file.path, ref.specifier, ref.line));
					}
				}
			}
		}
		expect(violations, `Unresolved source references:\n${violations.join('\n')}`).toEqual([]);
	});

	it('src/ production modules have zero circular runtime imports', () => {
		const runtimeGraph = new Map<string, string[]>();
		for (const file of graph) {
			runtimeGraph.set(
				file.path,
				modulesFrom(file)
					.filter((edge) => !edge.typeOnly && edge.resolved?.startsWith('src/'))
					.map((edge) => edge.resolved!)
			);
		}

		const state = new Map<string, 'visiting' | 'visited'>();
		const stack: string[] = [];
		const cycles: string[] = [];
		const visit = (node: string): void => {
			state.set(node, 'visiting');
			stack.push(node);
			for (const next of runtimeGraph.get(node) ?? []) {
				const nextState = state.get(next);
				if (nextState === 'visiting') {
					const start = stack.indexOf(next);
					cycles.push([...stack.slice(start), next].join(' -> '));
				} else if (!nextState && runtimeGraph.has(next)) {
					visit(next);
				}
			}
			stack.pop();
			state.set(node, 'visited');
		};
		for (const node of runtimeGraph.keys()) {
			if (!state.has(node)) visit(node);
		}
		expect(cycles, `Circular runtime imports detected:\n${cycles.join('\n')}`).toEqual([]);
	});

	it('src/ production modules have zero circular type or module imports', () => {
		const graphAll = new Map<string, string[]>();
		for (const file of graph) {
			graphAll.set(
				file.path,
				modulesFrom(file)
					.filter((edge) => edge.resolved?.startsWith('src/'))
					.map((edge) => edge.resolved!)
			);
		}

		const state = new Map<string, 'visiting' | 'visited'>();
		const stack: string[] = [];
		const cycles: string[] = [];
		const visit = (node: string): void => {
			state.set(node, 'visiting');
			stack.push(node);
			for (const next of graphAll.get(node) ?? []) {
				const nextState = state.get(next);
				if (nextState === 'visiting') {
					const start = stack.indexOf(next);
					cycles.push([...stack.slice(start), next].join(' -> '));
				} else if (!nextState && graphAll.has(next)) {
					visit(next);
				}
			}
			stack.pop();
			state.set(node, 'visited');
		};
		for (const node of graphAll.keys()) {
			if (!state.has(node)) visit(node);
		}
		expect(cycles, `Circular imports detected:\n${cycles.join('\n')}`).toEqual([]);
	});

	it('keeps vendor imports in the emulator adapters and the save decoder', () => {
		const violations: string[] = [];
		for (const file of graph) {
			if (file.path.startsWith('src/emulators/')) continue;
			for (const ref of file.references) {
				if (ref.kind === 'asset') continue;
				const resolved = resolveModuleSpecifier(file.absolutePath, ref.specifier);
				if (file.path === 'src/saves/zstd.ts' && resolved === 'vendor/fzstd/fzstd.js') continue;
				if ((resolved && resolved.startsWith('vendor/')) || ref.specifier.includes('vendor/')) {
					violations.push(formatViolation('vendor isolation', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Disallowed vendor/ imports:\n${violations.join('\n')}`).toEqual([]);
	});

	it('src/shared/ has zero DOM, Node, Orca, vendor, or higher-layer imports', () => {
		const violations: string[] = [];
		for (const file of graph) {
			if (!file.path.startsWith('src/shared/')) continue;
			for (const ref of file.references) {
				if (ref.kind === 'asset') continue;
				const resolved = resolveModuleSpecifier(file.absolutePath, ref.specifier);
				if (!resolved || !resolved.startsWith('src/shared/')) {
					violations.push(formatViolation('shared purity', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Disallowed src/shared/ imports:\n${violations.join('\n')}`).toEqual([]);
	});

	it('src/worker/ has zero browser, DOM, UI, emulator, or library runtime imports', () => {
		const allowedLayers = new Set(['src/worker', 'src/shared']);
		const violations: string[] = [];
		for (const file of graph) {
			if (!file.path.startsWith('src/worker/')) continue;
			for (const ref of file.references) {
				if (ref.kind === 'asset') continue;
				if (ref.specifier.startsWith('node:') || ref.specifier === 'orca/worker') continue;
				const resolved = resolveModuleSpecifier(file.absolutePath, ref.specifier);
				if (!resolved || !allowedLayers.has(layerOf(resolved))) {
					violations.push(formatViolation('worker isolation', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Disallowed src/worker/ imports:\n${violations.join('\n')}`).toEqual([]);
	});

	it('browser modules never import src/worker/', () => {
		const violations: string[] = [];
		for (const file of graph) {
			if (file.path.startsWith('src/worker/')) continue;
			for (const ref of file.references) {
				if (ref.kind === 'asset') continue;
				const resolved = resolveModuleSpecifier(file.absolutePath, ref.specifier);
				if (resolved && resolved.startsWith('src/worker/')) {
					violations.push(formatViolation('worker isolation', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Disallowed browser imports of src/worker/:\n${violations.join('\n')}`).toEqual([]);
	});

	it('Node built-ins stay out of browser production modules', () => {
		const violations: string[] = [];
		for (const file of graph) {
			if (file.path.startsWith('src/worker/')) continue;
			for (const ref of file.references) {
				if (ref.kind !== 'asset' && (ref.specifier.startsWith('node:') || ref.specifier === 'node')) {
					violations.push(formatViolation('node isolation', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Node built-ins in browser modules:\n${violations.join('\n')}`).toEqual([]);
	});

	it('parses static imports, type-only imports, re-exports, dynamic imports, and URL assets', () => {
		const refs = parseSourceReferences(resolve(REPO_ROOT, 'src/emulators/factory.ts'));
		expect(refs).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ specifier: '../shared/systems', kind: 'module', typeOnly: true }),
				expect.objectContaining({ specifier: './sdk/adapter', kind: 'module', typeOnly: false }),
				expect.objectContaining({
					specifier: './melonds/engine',
					kind: 'dynamic-import',
					typeOnly: false,
				}),
			])
		);
		const decoderRefs = parseSourceReferences(resolve(REPO_ROOT, 'src/saves/zstd.ts'));
		expect(decoderRefs).toContainEqual(
			expect.objectContaining({ specifier: '../../vendor/fzstd/fzstd.js', kind: 'module', typeOnly: false })
		);
		expect(productionPaths).toContain('src/worker/index.ts');
	});
	it('keeps policy and adapter layers independent of DOM, Orca, and each other where required', () => {
		const policyPrefixes = [
			'src/session/',
			'src/settings/',
			'src/library/catalog/',
			'src/library/dat/',
			'src/library/workflows/',
		];
		const forbiddenLayers = new Set([
			'src/ui',
			'src/player',
			'src/entries',
			'src/surfaces',
			'src/orca',
			'src/worker',
			'src/storage',
		]);
		const violations: string[] = [];
		for (const file of graph) {
			if (!policyPrefixes.some((prefix) => file.path.startsWith(prefix))) continue;
			for (const ref of file.references) {
				if (ref.kind === 'asset') continue;
				const resolved = resolveModuleSpecifier(file.absolutePath, ref.specifier);
				const layer = resolved ? layerOf(resolved) : '';
				const workflowStorage = file.path.startsWith('src/library/workflows/') && layer === 'src/storage';
				if (
					ref.specifier.startsWith('node:') ||
					ref.specifier.startsWith('orca') ||
					(forbiddenLayers.has(layer) && !workflowStorage) ||
					(resolved?.startsWith('vendor/') ?? false)
				) {
					violations.push(formatViolation('policy independence', file.path, ref.specifier, ref.line));
				}
			}
		}
		expect(violations, `Policy layer violations:\n${violations.join('\n')}`).toEqual([]);
	});
});
