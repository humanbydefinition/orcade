// Shared, maintainer-only vendor pipeline. All checks run before replacement.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checksumLines, sha256 } from '../shared/integrity.mjs';
import { packNpm } from '../shared/npm-pack.mjs';
import { replaceOnce } from '../shared/patch.mjs';
import { withStagedOutput } from '../shared/stage.mjs';

const engineSpecsHash = 'a7b2f59139fb9b300860edbf1944d139e386dd505a62481bf90f5d5ddfe1e76b';
const withoutSourceMap = (source) => source.replace(/^\s*\/\/# sourceMappingURL=.*$/gm, '').trimEnd() + '\n';

export function refreshSdk({ root, engine, version, integrity, files, patches, prepare, isolatedNpmCache }) {
	const vendor = join(root, 'vendor', engine);
	const packageName = `@wasm-gaming/${engine}-wasm@${version}`;
	withStagedOutput(vendor, (stage, temp) => {
		const packed = packNpm(packageName, temp, integrity, isolatedNpmCache ? join(temp, 'npm-cache') : undefined);
		execFileSync('tar', ['-xzf', packed, '-C', temp]);
		// Stage from empty so files dropped from a package version cannot survive.
		const dist = join(temp, 'package', 'dist', engine);
		const specs = readFileSync(join(dist, 'engine-specs.js'), 'utf8');
		const sharedSpecs = readFileSync(join(root, 'vendor', 'sdk', 'engine-specs.js'), 'utf8');
		if (sha256(specs) !== engineSpecsHash || withoutSourceMap(specs) !== sharedSpecs) {
			throw new Error(`${engine} does not match the shared engine-specs 0.6.2 runtime.`);
		}
		for (const file of files) cpSync(join(dist, file), join(stage, file));

		const corePath = join(stage, `${engine}.core.js`);
		let core = readFileSync(corePath, 'utf8');
		const marker = 'const WORKLET_SOURCE = `';
		const start = core.indexOf(marker);
		if (start < 0) throw new Error('WORKLET_SOURCE not found');
		const bodyStart = start + marker.length;
		const end = core.indexOf('`;\n', bodyStart);
		if (end < 0) throw new Error('WORKLET_SOURCE end not found');
		writeFileSync(join(stage, `${engine}-worklet.js`), `${core.slice(bodyStart, end)}\n`);
		const oldUrl =
			"const workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));";
		core = replaceOnce(
			core,
			oldUrl,
			`const workletUrl = new URL('./${engine}-worklet.js', import.meta.url).href;`,
			'use a local AudioWorklet URL'
		);
		const revoke = core.match(/\n[^\S\n]*URL\.revokeObjectURL\(workletUrl\);/g) ?? [];
		if (revoke.length !== 1) throw new Error('Expected one AudioWorklet URL cleanup');
		core = replaceOnce(core, revoke[0], '', 'remove Blob URL cleanup');
		const workletDeclaration = core.slice(start, end + 2);
		core = replaceOnce(core, workletDeclaration, '', 'remove extracted AudioWorklet source');
		writeFileSync(corePath, core);

		const sdkPath = join(stage, `${engine}.sdk.js`);
		const sdk = readFileSync(sdkPath, 'utf8');
		writeFileSync(
			sdkPath,
			replaceOnce(sdk, './engine-specs.js', '../sdk/engine-specs.js', 'use the shared SDK runtime')
		);

		for (const patch of patches) {
			const patchPath = join(stage, patch.file);
			const text = readFileSync(patchPath, 'utf8');
			writeFileSync(
				patchPath,
				replaceOnce(text, patch.find, patch.replace, `${patch.file}: ${patch.description}`)
			);
			console.log(`patched ${patch.file}: ${patch.description}`);
		}

		prepare?.(stage, temp);

		for (const file of readdirSync(stage)
			.filter((name) => name.endsWith('.js'))
			.sort()) {
			const stagedPath = join(stage, file);
			const source = withoutSourceMap(readFileSync(stagedPath, 'utf8'));
			if (/new Function|eval\(/.test(source)) {
				throw new Error(`${file} contains eval/new Function, which Orca frames refuse`);
			}
			writeFileSync(stagedPath, source);
		}
		writeFileSync(join(stage, 'VERSION'), `${version}\n`);
		const names = readdirSync(stage).filter(
			(name) => name.endsWith('.js') || name === 'CORE.json' || name === 'LICENSE'
		);
		const sums = checksumLines(stage, names);
		writeFileSync(join(stage, 'SHA256SUMS'), `${sums.join('\n')}\n`);

		// Report how the staged tree compares with the current one before swapping.
		const previousSums = new Map();
		const previousPath = join(vendor, 'SHA256SUMS');
		if (existsSync(previousPath)) {
			for (const line of readFileSync(previousPath, 'utf8').split('\n')) {
				const match = /^([a-f0-9]{64}) {2}(.+)$/.exec(line);
				if (match) previousSums.set(match[2], match[1]);
			}
		}
		const stagedSums = new Map(sums.map((line) => [line.slice(66), line.slice(0, 64)]));
		for (const name of [...new Set([...previousSums.keys(), ...stagedSums.keys()])].sort()) {
			const before = previousSums.get(name);
			const after = stagedSums.get(name);
			if (before === after) console.log(`unchanged ${name}`);
			else if (before === undefined) console.log(`added ${name}`);
			else if (after === undefined) console.log(`removed ${name}`);
			else console.log(`changed ${name}`);
		}

		console.log(`Validated ${packageName} and extracted its AudioWorklet`);
	});
	console.log(`Refreshed ${vendor}`);
}
