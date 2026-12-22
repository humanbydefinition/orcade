# Saves and compatibility

Orcade shares saves for the same ROM across the sidebar and editor. Each ROM has an auto-save slot and eight manual save-state slots.

## Transfer battery saves

Battery saves hold the progress a game writes using its own save system. Use the **Battery** row in the **Saves** tab, or open the game’s **⋯** menu in the sidebar library to transfer a battery save without starting the game.

Orcade exports raw data as `.sav` for Game Boy, Game Boy Color, Game Boy Advance, and Nintendo DS, or as `.srm` for SNES and NES. Import accepts both extensions. Compatible files can come from RetroArch, desktop mGBA, Snes9x, Delta, OnionOS, Analogue Pocket, and flashcarts.

Importing replaces the local battery save, clears the auto-save state, and restarts the game if it is running.

## Transfer save states

Save states capture the running game at a specific point. In the **Saves** tab, choose a slot and use **Export** or **Import**. Use the trash icon to delete a saved state after confirming. A state needs the same ROM and a compatible core.

| Core | Compatible states |
| --- | --- |
| mGBA | Desktop mGBA and RetroArch’s mGBA core. Formats through version 3 for Game Boy and Game Boy Color, and version 11 for Game Boy Advance. |
| Snes9x | Compatible snapshots through version 12, including states captured during audio startup. |
| melonDS | Compatible 12.1 states from desktop melonDS 1.0 and RetroArch’s melonDS DS 1.1.7 core. |
| FCEUmm | States from FCEUmm builds with a compatible state format. Orcade unwraps RetroArch state containers first; the core then accepts or rejects the state. |

Orcade detects zlib and Zstandard compression in compatible RetroArch save states and battery saves.

A force quit can lose progress since your last save. Create a manual save state before closing to keep a specific point.
