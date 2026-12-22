// TypeScript-parsed source graph for architecture, dependency, and asset checks.
// @ts-expect-error Node builtins are available when tests run in Node.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
// @ts-expect-error Node builtins are available when tests run in Node.
import { dirname, join, relative, resolve } from 'node:path';
// @ts-expect-error Node builtins are available when tests run in Node.
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SRC_DIR = join(REPO_ROOT, 'src');

export type SourceReference = {
	/** Raw module specifier or literal URL path. */
	specifier: string;
	kind: 'module' | 'dynamic-import' | 'asset';
	typeOnly: boolean;
	line: number;
};

export type SourceFileGraph = {
	/** Repository-relative POSIX path. */
	path: string;
	absolutePath: string;
	references: SourceReference[];
};

export function toPosix(path: string): string {
	return path.replace(/\\/g, '/');
}

export function collectSourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true }) as Array<{ name: string; isDirectory(): boolean }>) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			collectSourceFiles(full, out);
			continue;
		}
		if (!/\.(?:ts|js)$/.test(entry.name)) continue;
		if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.d.ts')) continue;
		out.push(full);
	}
	return out;
}

export function collectTestFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true }) as Array<{ name: string; isDirectory(): boolean }>) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			collectTestFiles(full, out);
			continue;
		}
		if (/\.test\.[^.]+$/.test(entry.name)) out.push(toPosix(relative(REPO_ROOT, full)));
	}
	return out;
}

function shouldSkipImport(node: ts.ImportDeclaration): boolean {
	const clause = node.importClause;
	if (!clause) return false;
	if (clause.isTypeOnly) return true;
	if (clause.name) return false;
	const bindings = clause.namedBindings;
	if (!bindings || !ts.isNamedImports(bindings)) return false;
	return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

function shouldSkipExport(node: ts.ExportDeclaration): boolean {
	if (node.isTypeOnly) return true;
	const clause = node.exportClause;
	return Boolean(clause && ts.isNamedExports(clause) && clause.elements.every((element) => element.isTypeOnly));
}

/**
 * Parse static imports, type imports, re-exports, literal dynamic imports, and
 * literal `new URL(..., import.meta.url)` asset references from one source file.
 *
 * @param filePath Absolute path of the source file.
 * @returns Parsed references with source line numbers.
 */
export function parseSourceReferences(filePath: string): SourceReference[] {
	const text = readFileSync(filePath, 'utf8') as string;
	const kind = filePath.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
	const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, kind);
	const references: SourceReference[] = [];

	const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
	const add = (specifier: string, referenceKind: SourceReference['kind'], typeOnly: boolean, node: ts.Node): void => {
		references.push({ specifier, kind: referenceKind, typeOnly, line: lineOf(node) });
	};
	const isImportMetaUrl = (node: ts.Expression): boolean =>
		ts.isPropertyAccessExpression(node) &&
		node.name.text === 'url' &&
		ts.isMetaProperty(node.expression) &&
		node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
		node.expression.name.text === 'meta';

	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
			add(node.moduleSpecifier.text, 'module', shouldSkipImport(node), node);
		} else if (
			ts.isExportDeclaration(node) &&
			node.moduleSpecifier &&
			ts.isStringLiteralLike(node.moduleSpecifier)
		) {
			add(node.moduleSpecifier.text, 'module', shouldSkipExport(node), node);
		} else if (
			ts.isImportEqualsDeclaration(node) &&
			ts.isExternalModuleReference(node.moduleReference) &&
			node.moduleReference.expression &&
			ts.isStringLiteralLike(node.moduleReference.expression)
		) {
			add(node.moduleReference.expression.text, 'module', node.isTypeOnly, node);
		} else if (
			ts.isCallExpression(node) &&
			node.expression.kind === ts.SyntaxKind.ImportKeyword &&
			node.arguments.length >= 1 &&
			ts.isStringLiteralLike(node.arguments[0])
		) {
			add(node.arguments[0].text, 'dynamic-import', false, node);
		} else if (
			ts.isNewExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === 'URL' &&
			node.arguments?.length === 2 &&
			ts.isStringLiteralLike(node.arguments[0]) &&
			isImportMetaUrl(node.arguments[1])
		) {
			add(node.arguments[0].text, 'asset', false, node);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return references;
}

/**
 * Resolve a relative module specifier to a repository-relative file path.
 *
 * @param fromFile Absolute or repository-relative source file path.
 * @param specifier Relative module specifier from the source.
 * @returns Repository-relative POSIX path, or null for bare or unresolved specifiers.
 */
export function resolveModuleSpecifier(fromFile: string, specifier: string): string | null {
	if (!specifier.startsWith('.')) return null;
	const base = resolve(dirname(fromFile), specifier);
	const candidates = [
		base,
		`${base}.ts`,
		`${base}.tsx`,
		`${base}.js`,
		join(base, 'index.ts'),
		join(base, 'index.js'),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return toPosix(relative(REPO_ROOT, candidate));
	}
	return null;
}

/**
 * Resolve a literal `new URL(..., import.meta.url)` asset path to a repository-relative path.
 *
 * @param fromFile Source file containing the URL expression.
 * @param specifier Literal asset path.
 * @returns Repository-relative POSIX path, or null when the asset does not exist.
 */
export function resolveAssetPath(fromFile: string, specifier: string): string | null {
	if (!specifier.startsWith('.')) return null;
	const candidate = resolve(dirname(fromFile), specifier);
	return existsSync(candidate) ? toPosix(relative(REPO_ROOT, candidate)) : null;
}

/**
 * Build the parsed source graph for every production module under a directory.
 *
 * @param dir Root directory to scan.
 * @returns Parsed files with repository-relative paths and references.
 */
export function collectSourceGraph(dir: string): SourceFileGraph[] {
	return collectSourceFiles(dir).map((absolutePath) => ({
		path: toPosix(relative(REPO_ROOT, absolutePath)),
		absolutePath,
		references: parseSourceReferences(absolutePath),
	}));
}

/**
 * Return the top-level source layer for a repository path (for example `src/session`).
 *
 * @param repoPath Repository-relative POSIX path.
 * @returns Layer directory key.
 */
export function layerOf(repoPath: string): string {
	const parts = repoPath.split('/');
	return parts[0] === 'src' ? `src/${parts[1] ?? ''}` : (parts[0] ?? '');
}
