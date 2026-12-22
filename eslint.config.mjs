import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const SHARED_RUNTIME_GLOBALS = {
	...globals.es2022,
	Blob: 'readonly',
	DecompressionStream: 'readonly',
	ReadableStream: 'readonly',
	Response: 'readonly',
	TextDecoder: 'readonly',
	TextEncoder: 'readonly',
	WritableStream: 'readonly',
	crypto: 'readonly',
};

const WORKLET_GLOBALS = {
	...globals.es2022,
	AudioWorkletProcessor: 'readonly',
	registerProcessor: 'readonly',
	sampleRate: 'readonly',
};

export default defineConfig(
	{
		ignores: ['vendor/**', '.orca/**', 'shots/**', 'coverage/**', 'node_modules/**', 'src/display/shaders/**'],
	},
	{
		files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
		extends: [js.configs.recommended, ...tseslint.configs.recommended],
		languageOptions: {
			ecmaVersion: 2022,
			sourceType: 'module',
		},
		rules: {
			'@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'with-single-extends' }],
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
			],
			'@typescript-eslint/no-explicit-any': 'error',
		},
	},
	{
		files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
		ignores: ['tests/**/*.ts'],
		extends: [jsdoc.configs['flat/recommended-typescript']],
		rules: {
			'jsdoc/require-jsdoc': 'off',
			'jsdoc/require-description': 'error',
			'jsdoc/check-values': 'error',
			'jsdoc/check-param-names': ['error', { checkDestructured: false }],
			'jsdoc/check-tag-names': ['error', { definedTags: ['packageDocumentation', 'internal', 'remarks'] }],
			'jsdoc/check-types': 'off',
			'jsdoc/no-undefined-types': 'off',
			'jsdoc/require-param': 'off',
			'jsdoc/require-returns': 'off',
			'jsdoc/tag-lines': ['error', 'any', { startLines: 1 }],
		},
	},
	// Runtime 1: Pure cross-runtime domain & IPC contracts (no DOM, no Node)
	{
		files: ['src/shared/**/*.ts'],
		languageOptions: {
			globals: SHARED_RUNTIME_GLOBALS,
		},
	},
	// Runtime 2: Orca trusted worker, maintainer scripts, and root tooling configs (Node.js)
	{
		files: ['src/worker/**/*.ts', 'scripts/**/*.mjs', '*.mjs', '*.js', 'vitest.config.ts'],
		languageOptions: {
			globals: globals.node,
		},
	},
	// Runtime 3: Emulation Web Workers (melonDS, FCEUmm)
	{
		files: ['src/emulators/melonds/worker.js', 'src/emulators/fceumm/worker.js'],
		languageOptions: {
			globals: globals.worker,
		},
	},
	// Runtime 4: Emulation AudioWorklets (melonDS, FCEUmm)
	{
		files: ['src/emulators/melonds/worklet.js', 'src/emulators/fceumm/worklet.js'],
		languageOptions: {
			globals: WORKLET_GLOBALS,
		},
	},
	// Browser frames (sidebar panel & custom editors)
	{
		files: ['src/**/*.ts'],
		ignores: ['src/shared/**/*.ts', 'src/worker/**/*.ts'],
		languageOptions: {
			globals: globals.browser,
		},
	},
	// Enforce JSDoc on exported public symbols in production modules
	{
		files: ['src/**/*.ts'],
		ignores: ['src/entries/**/*.ts'],
		rules: {
			'jsdoc/require-jsdoc': [
				'error',
				{
					enableFixer: false,
					publicOnly: true,
					require: {
						FunctionDeclaration: true,
						ClassDeclaration: true,
						MethodDefinition: false,
						ArrowFunctionExpression: true,
						FunctionExpression: true,
					},
					contexts: [
						'ExportNamedDeclaration > VariableDeclaration',
						'ExportNamedDeclaration > TSInterfaceDeclaration',
						'ExportNamedDeclaration > TSTypeAliasDeclaration',
						'ExportNamedDeclaration > ClassDeclaration > ClassBody > MethodDefinition[accessibility!="private"][kind!="constructor"]',
					],
				},
			],
			'jsdoc/require-param': [
				'error',
				{
					enableFixer: false,
					checkDestructured: false,
					checkConstructors: false,
					contexts: [
						'ExportNamedDeclaration > FunctionDeclaration',
						'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression',
						'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > FunctionExpression',
						'ExportNamedDeclaration > ClassDeclaration > ClassBody > MethodDefinition[accessibility!="private"][kind!="constructor"] > FunctionExpression',
					],
				},
			],
			'jsdoc/require-returns': [
				'error',
				{
					enableFixer: false,
					publicOnly: true,
					checkGetters: false,
					checkConstructors: false,
				},
			],
		},
	},
	// Test suite: relax JSDoc requirements and allow Node + browser test globals
	{
		files: ['tests/**/*.ts'],
		languageOptions: {
			globals: {
				...globals.node,
				...globals.browser,
			},
		},
		rules: {
			'@typescript-eslint/no-explicit-any': 'off',
			'@typescript-eslint/no-this-alias': 'off',
		},
	}
);
