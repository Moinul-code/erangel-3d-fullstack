# Optional `.glb` Asset Packs for ERANGEL-3D

Drop CC0 `.glb` files into this folder to automatically replace procedural placeholders.
The client performs a silent `HEAD` check on startup and falls back cleanly to procedural
meshes if a file is not present — zero CORS or 404 console spam.

## Expected Filenames

| File | Replaces | Notes |
| --- | --- | --- |
| `map.glb` | Extra map props / compound kit | Positioned at `(0, 0, 0)`, shadows enabled |
| `terrain.glb` | Custom heightfield terrain mesh | Must match `WORLD_SIZE = 320` for physics sync |
| `soldier.glb` | Player & bot character rigs | Auto-scaled to ~1.8m height |
| `m416.glb` | M416 Assault Rifle | Auto-scaled to ~0.78m length |
| `akm.glb` | AKM Assault Rifle | Auto-scaled to ~0.82m length |
| `ump45.glb` | UMP45 SMG | Auto-scaled to ~0.62m length |
| `vector.glb` | Vector SMG | Auto-scaled to ~0.55m length |
| `kar98k.glb` | Kar98k Sniper | Auto-scaled to ~1.05m length |
| `m24.glb` | M24 Sniper | Auto-scaled to ~1.08m length |
| `awm.glb` | AWM Airdrop Sniper | Auto-scaled to ~1.12m length |
| `p92.glb` | P92 Sidearm | Auto-scaled to ~0.24m length |
| `uaz.glb` | UAZ Jeep | Auto-scaled to ~4.2m length |
| `buggy.glb` | Buggy | Auto-scaled to ~3.6m length |

## Recommended CC0 Sources

- **Quaternius (CC0 low-poly `.glb` packs):** https://quaternius.com/ and https://github.com/trebeljahr/quaternius-showcase
- **Awesome CC0 (Kenney, Poly Haven, The Base Mesh):** https://github.com/madjin/awesome-cc0
- **glTF Sample Models:** https://github.com/KhronosGroupArchives/glTF-Sample-Models
