import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Download one npm package with lifecycle scripts disabled and verify its pinned integrity when supplied. */
export function packNpm(specifier, directory, integrity, cache) {
	const args = ['pack', specifier, '--ignore-scripts', '--json'];
	if (cache) args.push('--cache', cache);
	const output = execFileSync('npm', args, {
		cwd: directory,
		encoding: 'utf8',
	});
	const [result] = JSON.parse(output);
	if (!result?.filename) throw new Error(`npm pack returned no tarball for ${specifier}`);
	const archive = join(directory, result.filename);
	if (integrity) {
		const actual = 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64');
		if (actual !== integrity) throw new Error(`Package integrity mismatch for ${specifier}`);
	}
	return archive;
}
