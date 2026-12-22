import { chmodSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MELONDS_CORE_RELEASE as release } from '../../../src/emulators/melonds/core-release.ts';
import { checksumLines } from '../shared/integrity.mjs';
import { withStagedOutput } from '../shared/stage.mjs';

const vendorFiles = ['melonds.js', 'LICENSE', 'VERSION', 'CORE.json'];
const localFiles = [...vendorFiles, release.fileName, 'FREEBIOS-LICENSE'];

/** Publish verified local build artifacts or refresh the checked-in glue. */
export function publishMelonDsBuild({ destination, source, wasm, glue, refreshVendor }) {
	const files = refreshVendor ? vendorFiles : localFiles;
	mkdirSync(refreshVendor ? dirname(destination) : destination, { recursive: true });
	withStagedOutput(
		destination,
		(stage) => {
			cpSync(join(source, 'LICENSE'), join(stage, 'LICENSE'));
			writeFileSync(join(stage, 'VERSION'), release.upstreamRevision + '\n');
			writeFileSync(join(stage, 'melonds.js'), glue);
			if (!refreshVendor) {
				cpSync(join(source, 'freebios/drastic_bios_readme.txt'), join(stage, 'FREEBIOS-LICENSE'));
				writeFileSync(join(stage, release.fileName), wasm);
			}
			writeFileSync(
				join(stage, 'CORE.json'),
				JSON.stringify(
					{
						name: 'melonds',
						fileName: release.fileName,
						version: release.version,
						byteLength: release.byteLength,
						sha256: release.sha256,
						upstreamRevision: release.upstreamRevision,
						emscripten: release.emscripten,
						build: 'node scripts/vendor/melonds/build.mjs /path/to/ds-anywhere',
						reproducibility:
							'Source-location strings are normalized with -ffile-prefix-map=<source>=. so clean builds match.',
					},
					null,
					'\t'
				) + '\n'
			);
			for (const name of files) chmodSync(join(stage, name), 0o644);
			writeFileSync(join(stage, 'SHA256SUMS'), checksumLines(stage, files).join('\n') + '\n');
		},
		refreshVendor ? undefined : { files: [...localFiles, 'SHA256SUMS'] }
	);
}
