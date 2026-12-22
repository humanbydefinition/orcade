/** Clipboard prompt for the firmware-stripped Snes9x build. */
export const SNES9X_BUILD_PROMPT = `Prepare the firmware-stripped Snes9x core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/snes9x/snes9x.wasm. Reuse it if its SHA-256 is
   ce3d7abf7f56a53c0d85477df7456b1d92470da711d733d8e3660499d3616980.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 7.0.0,
   Bash, curl, and tar. Reuse an existing SDK if available. Activate Emscripten
   and source emsdk_env.sh in the build shell. From the Orcade root, run:

   node scripts/vendor/snes9x/build.mjs

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → Snes9x → Import.`;

/** Clipboard prompt for the pinned FCEUmm build. */
export const FCEUMM_BUILD_PROMPT = `Prepare the FCEUmm core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/fceumm/fceumm.wasm. Reuse it if its SHA-256 is
   b1061653fabfffdc528b75ec80656cc6f2ab8c75becd8c2b129a2e962f4494b6.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 4.0.10,
   Bash, curl, and tar. Reuse an existing SDK if available. Activate Emscripten
   and source emsdk_env.sh in the build shell. From the Orcade root, run:

   node scripts/vendor/fceumm/build.mjs

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → FCEUmm → Import.`;

/** Clipboard prompt for the pinned melonDS build. */
export const MELONDS_BUILD_PROMPT = `Prepare the melonDS core. Reuse an Orcade checkout or clone
https://github.com/humanbydefinition/orcade if needed.
Run the build on macOS, Linux, or in WSL on Windows.

1. Check .orca/core-builds/melonds/melonds.wasm. Reuse it if its SHA-256 is
   f73e96e4ea4792011cd09d852b0a3636b9cc156552edfe8779d78b80259c2322.
2. If a build is needed, use the Node.js version in .nvmrc, Emscripten 4.0.10,
   Git, CMake, a CMake build tool such as Make, and tar. Reuse an existing SDK if
   available. Activate Emscripten and source emsdk_env.sh in the build shell.
   Set DS_ANYWHERE to a checkout of https://github.com/brxxn/ds-anywhere.git at
   revision 53c7c6cb362560a9e362ae754a162f638fa3cd64. From the Orcade root, run:

   node scripts/vendor/melonds/build.mjs "$DS_ANYWHERE"

3. Give me the absolute path to the verified WASM or explain what blocked the
   build. Leave tracked files and the Orca profile untouched. I’ll import it
   through Settings → Emulator cores → Manage → melonDS → Import.`;
