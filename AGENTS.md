# AGENTS.md

Orcade is an Orca Desktop plugin for playing retro games and testing ROM builds.
Use [CONTRIBUTING.md](CONTRIBUTING.md) for setup and PR conventions, and
[ARCHITECTURE.md](ARCHITECTURE.md) for source boundaries and storage contracts.

## Development

- Use the Node.js version in `.nvmrc`. Install dependencies with `npm ci`
  and generate Orca types with `orca plugin types .`.
- Keep browser code, emulator workers, and the trusted Orca worker within
  their runtime boundaries. Preserve save formats and storage keys unless
  the task explicitly changes them.
- Use homebrew ROMs or generated fixtures in shared tests. Keep imported
  emulator cores, personal ROMs, and saves local.
- Use the scripts in `scripts/vendor/` for vendor refreshes.

## Verification

- Run focused tests for the change, then run `npm run check`.
- For core or save compatibility changes, run `npm run test:cores`.
- Verify UI changes in Orca Desktop and keep PR screenshots out of commits.
