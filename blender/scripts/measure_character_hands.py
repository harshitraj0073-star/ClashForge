"""
Read-only diagnostic: measures exact wrist-to-knuckle/fingertip bounding boxes
in mixamorig:RightHand and mixamorig:LeftHand local bone space for all 3 ClashForge classes.
"""
import os
import bpy
from mathutils import Vector

from pathlib import Path

REPO = str(Path(__file__).resolve().parents[2])
MODELS = os.path.join(REPO, "apps/web/public/models")

CHARS = [
    ("duelist", os.path.join(MODELS, "fighter_duelist.glb")),
    ("vanguard", os.path.join(MODELS, "fighter.glb")),
    ("juggernaut", os.path.join(MODELS, "fighter_juggernaut.glb")),
]

def measure_gauntlets():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, "iron_gauntlets.glb"))
    for o in bpy.data.objects:
        if o.type == "MESH":
            pts = [o.matrix_world @ v.co for v in o.data.vertices]
            mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
            mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
            sz = mx - mn
            print(f"[GAUNTLET] {o.name}: size=({sz.x:.4f}, {sz.y:.4f}, {sz.z:.4f}) min=({mn.x:.4f},{mn.y:.4f},{mn.z:.4f}) max=({mx.x:.4f},{mx.y:.4f},{mx.z:.4f})")

def measure_hand(arm, meshes, side_prefix):
    # side_prefix: "RightHand" or "LeftHand"
    hand_bone = None
    for b in arm.data.bones:
        if side_prefix.lower() in b.name.lower() and not any(f in b.name.lower() for f in ("thumb", "index", "middle", "ring", "pinky")):
            hand_bone = b
            break
    if not hand_bone:
        print(f"  [{side_prefix}] bone not found")
        return

    inv_m = (arm.matrix_world @ hand_bone.matrix_local).inverted()
    local_pts = []
    for obj in meshes:
        vg_indices = set()
        for vg in obj.vertex_groups:
            if side_prefix.lower() in vg.name.lower():
                vg_indices.add(vg.index)
        if not vg_indices:
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            w = sum(g.weight for g in v.groups if g.group in vg_indices)
            if w > 0.35:
                local_pts.append(inv_m @ (mw @ v.co))

    if not local_pts:
        print(f"  [{side_prefix}] no weighted vertices found")
        return
    mn = Vector((min(p.x for p in local_pts), min(p.y for p in local_pts), min(p.z for p in local_pts)))
    mx = Vector((max(p.x for p in local_pts), max(p.y for p in local_pts), max(p.z for p in local_pts)))
    sz = mx - mn
    ctr = (mn + mx) * 0.5
    print(f"  [{side_prefix}] verts={len(local_pts)} size=({sz.x:.4f}, {sz.y:.4f}, {sz.z:.4f}) center=({ctr.x:.4f}, {ctr.y:.4f}, {ctr.z:.4f})")

def main():
    measure_gauntlets()
    for cid, path in CHARS:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=path)
        arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
        meshes = [o for o in bpy.data.objects if o.type == "MESH"]
        print(f"\n=== CLASS: {cid.upper()} ({os.path.basename(path)}) ===")
        if not arm:
            print("  NO ARMATURE")
            continue
        measure_hand(arm, meshes, "RightHand")
        measure_hand(arm, meshes, "LeftHand")

if __name__ == "__main__":
    main()
