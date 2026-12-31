# ERANGEL-3D — Full-Stack Battle Royale

A playable PUBG-inspired 3D Battle Royale built with **Three.js**, **Socket.IO**, **Express**, **JoltPhysics.js (WASM)**, and **Recast Navigation / DetourCrowd (WASM)** — with **EffekseerForWebGL** VFX hook and procedural Web Audio.

## What's Inside

- **Shared Deterministic Erangel Island (`shared/`)**
  - `shared/terrain.js`: 320m island heightfield with beaches, ridges, road network, flattened POI plateaus (`POCHINKI`, `SCHOOL`, `MILITARY BASE`, `GEORGOPOL`, `ROZHOK`, `MYLTA`, `GATKA`), water level, and dynamic blast crater deformation.
  - `shared/world.js`: 23 enterable buildings (real doorways, windows, roofs, interior crates), shipping containers, sandbag/concrete barriers, 44 rocks, 135 trees, 567 shared collision AABBs, loot spawns, vehicle spawns, and segment/LOS raycasts (blocked by walls & smoke clouds).
  - `shared/weapons.js`: `P92`, `S1897` (8-pellet shotgun), `Vector`, `UMP45`, `M416`, `SCAR-L`, `AKM`, `Kar98k`, `AWM`; scopes (`Iron`, `Red Dot`, `2X`, `4X`, `8X`); Lv1–3 Helmet/Vest/Bag with armor durability; meds & boosts (`Bandage`, `First Aid`, `Med Kit`, `Energy Drink`, `Painkiller`); throwables (`Frag`, `Smoke`, `Stun`).
- **Authoritative Node.js Server (`server/`)**
  - `server/physics.js`: Real **JoltPhysics.js WASM** world with 433 static building/rock/cover colliders for bouncing frag, smoke, and stun grenades.
  - `server/navigation.js`: Real **Recast Navigation + DetourCrowd WASM** NavMesh guiding 23 tactical bots that drop from the C-130, loot gear, rotate inside the safe zone, heal behind cover, throw frags, and fight each other and players.
  - `server/index.js`: Match lifecycle (`LOBBY → PLANE → ACTIVE → ENDED`), 6-phase shrinking **Blue Zone** with real DPS, **Red Zone** artillery barrages, **Airdrop** supply plane (drops `AWM` + Lv3 armor + `8x` + red smoke), death crates, vehicles (`UAZ` & `Buggy`) with roadkill & explosion damage, swept ballistic bullets with drop & headshots.
- **3D Client & Tactical HUD (`client/`)**
  - `client/src/main.js`: Daylight Erangel scene with shadows, clouds, shimmering water, glowing blue/red zone walls, **TPP/FPP toggle** (`V`) with camera anti-clipping, free-look (`Alt`), lean (`Q`/`E`), crouch/prone (`C`/`Z`), recoil/ADS zoom, drivable vehicles, parachute drop.
  - `client/src/models.js`: Articulated soldiers with armor/weapon/parachute visuals, enterable buildings, containers, vehicles, C-130 plane, airdrop crates, loot rings, death crates.
  - `client/src/vfx.js`: EffekseerForWebGL wrapper + muzzle flashes, tracers, wall/metal/dirt/blood impacts, explosions with shockwaves & crater scorch marks, billowing smoke clouds, red airdrop flares.
  - `client/src/audio.js`: Procedural Web Audio synthesizer (distinct gunshots with distance attenuation, hitmarker/headshot dings, footsteps, wind, engine pitch, reload, zone alarm, explosions).
  - `client/src/ui.js`: Compass bar, alive/kills counters, kill feed, live pre-baked minimap & full tactical map (`M`), dynamic crosshair & SVG scope reticles (`Red Dot`, `2X`, `4X`, `8X`), health/boost bars, inventory drawer (`Tab`), pause/settings (`Esc`), Winner Winner Chicken Dinner / Eliminated stats screen.

## Controls

- `WASD` Move · `Shift` Sprint · `Space` Jump / Open Chute / Handbrake
- `C` / `Z` Crouch / Prone · `Q` / `E` Lean Peek · `V` TPP/FPP · `Alt` Free-Look
- `LMB` Fire · `RMB` ADS / Scope · `Wheel` Cycle Scopes · `B` Auto/Semi · `R` Reload
- `1` / `2` / `3` Weapon Slots · `G` Frag · `5` Smoke · `6` Stun
- `F` Jump from C-130 / Loot / Enter or Exit Vehicle
- `H` Smart Heal (or `7`/`8`/`9`/`0`) · `Tab` Inventory · `M` Tactical Map · `Esc` Pause

## Run Locally

```bash
npm run install:all
npm run start:server
# In a second terminal:
npm run start:client
```

Open `http://localhost:5173` and click **PLAY**.
Check `http://localhost:3000/health` to confirm `joltWasmReady: true` and `recastWasmReady: true`.
