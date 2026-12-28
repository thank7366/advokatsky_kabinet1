# The Watcher — Minecraft Forge 1.20.1

This is a Forge 47.2.0 / Java 17 starter build of the psychological-horror entity.

## Current features
- The Watcher is registered as a 2.4-block-tall passive-aggressive mob.
- It spawns after the first in-game day, at night or below Y=40, in dark areas.
- Spawn checks run every 600 ticks and use a 10% roll.
- Nearby multiplayer players prevent a spawn, keeping the encounter solitary.
- The entity is invisible by default, repositions behind the player when noticed, and can briefly appear while outside the player's view.
- Close visible contact applies the custom Paranoia status effect for 30 seconds.
- The mob does not deal direct damage.

## Current limitations
This is a playable foundation, not the complete specification: the custom Blockbench/GeckoLib model and animations, custom OGG sound set, vignette/noise shader, camera delay, reflective-water trigger, and advanced multi-phase director are not implemented yet. The initial renderer uses a vanilla humanoid model and texture.

## Build
The Build The Watcher (Forge 1.20.1) GitHub Actions workflow compiles this project with Java 17 and Gradle 8.8. The JAR is uploaded as a workflow artifact.

The resulting file is named the_watcher-1.0.0.jar. Put it in the .minecraft/mods folder of a Forge 1.20.1 installation.
