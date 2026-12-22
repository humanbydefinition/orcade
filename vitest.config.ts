import { defineConfig } from 'vitest/config';

// Standalone Vitest projects are routed by test path. The Orca-generated
// runner does not read this file, so jsdom test files also declare their
// environment and import setup/jsdom directly.
export default defineConfig({
	// Give standalone tests their own transform settings so they can run before Orca types are generated.
	esbuild: { tsconfigRaw: '{"compilerOptions":{"useDefineForClassFields":true}}' },
	test: {
		coverage: {
			provider: 'v8',
			include: ['src/**/*.{ts,js}'],
			// The manifest and architecture contracts exercise the entry points.
			exclude: ['src/entries/**'],
			reporter: ['text', 'lcov'],
			thresholds: {
				lines: 69,
				functions: 59,
				branches: 58.5,
				statements: 66,
			},
		},
		projects: [
			{
				extends: true,
				test: {
					name: 'contracts',
					environment: 'node',
					include: ['tests/contracts/**/*.test.ts'],
					setupFiles: ['tests/setup/node.ts'],
				},
			},
			{
				extends: true,
				test: {
					name: 'unit-node',
					environment: 'node',
					include: ['tests/unit/node/**/*.test.ts'],
					setupFiles: ['tests/setup/node.ts'],
				},
			},
			{
				extends: true,
				test: {
					name: 'unit-jsdom',
					environment: 'jsdom',
					include: ['tests/unit/jsdom/**/*.test.ts'],
					setupFiles: ['tests/setup/jsdom.ts'],
				},
			},
			{
				extends: true,
				test: {
					name: 'integration-node',
					environment: 'node',
					include: ['tests/integration/node/**/*.test.ts'],
					setupFiles: ['tests/setup/node.ts'],
				},
			},
			{
				extends: true,
				test: {
					name: 'integration-jsdom',
					environment: 'jsdom',
					include: ['tests/integration/jsdom/**/*.test.ts'],
					setupFiles: ['tests/setup/jsdom.ts'],
				},
			},
		],
	},
});
