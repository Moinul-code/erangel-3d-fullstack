# Godot 4 Asset Pipeline (Terrain3D + Voxel Tools)

Because `TokisanGames/Terrain3D` and `Zylann/godot_voxel` are native C++/GDExtension plugins compiled exclusively for Godot Engine 4, they cannot run directly inside Node.js or a browser Canvas.

To use them alongside this backend:
1. Author your sculpted island in Godot 4 with **Terrain3D** (`https://github.com/TokisanGames/Terrain3D`).
2. Add destructible caves/bunkers with **Voxel Tools for Godot** (`https://github.com/Zylann/godot_voxel`).
3. Export the base heightmap (16-bit PNG or JSON float grid) and load it inside `shared/terrain.js` so the authoritative Node.js + **JoltPhysics.js** server and **Recast Navigation** NavMesh stay 1:1 synced with the Godot client.
