# Contributing to Orcade

Report bugs and suggest features in [GitHub Issues](https://github.com/humanbydefinition/orcade/issues). For bugs, include the Orcade and Orca versions, your operating system, and steps to reproduce.

## Quick start

Use the Node.js version in [`.nvmrc`](.nvmrc) and a [supported version of Orca Desktop](README.md#install).

```sh
npm ci
orca plugin types .
npm run check
```

Run `orca plugin dev watch .` to load the plugin in Orca Desktop and reload it as you edit.

CI generates plugin declarations and validates the manifest and entry points using the minimum Orca version in `orca-plugin.json`.

Build [Snes9x](docs/emulator-cores.md#build-the-snes9x-core), [melonDS](docs/emulator-cores.md#build-the-melonds-core), and [FCEUmm](docs/emulator-cores.md#build-the-fceumm-core), then run the real-core compatibility suites.

```sh
npm run test:cores
```

`npm run test:cores` provisions and verifies all pinned fixtures in `.orca/core-builds/fixtures/`. CI builds the fixtures and runs the same command. Ordinary `npm test` skips tests that need missing fixtures.

## Pull requests

Branch from `dev`, target `dev`, and use Conventional Commits. Update tests and docs when behavior changes. Test the affected workflow in Orca Desktop and attach before-and-after screenshots or a recording for visual changes. Use homebrew ROMs or generated fixtures in shared test cases.

See [Architecture](ARCHITECTURE.md) for the code and test layout and [Third-party notices](THIRD_PARTY_NOTICES.md) for dependency refresh commands. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report vulnerabilities privately via [SECURITY.md](SECURITY.md).
