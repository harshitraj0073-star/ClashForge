"""Blender 5.3.1 verification of all 6 baked weapon sockets across all 3 fighter GLBs.

  /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/verify_sockets_blender.py -- apps/web/public/models

Imports each baked GLB and verifies:
- All 6 baked sockets exist and have valid non-degenerate matrices (no NaN/Inf/zero scale).
- All 47 animation clips are present.
- Rest-pose PALM error (< 1 cm) for the 3 right-hand grip sockets.
- Rigid bone-tracking drift (< 1 cm) across sampled frames (0%, 25%, 50%, 75%) of each
  socket's own strict weapon animation pack.
"""
import math
import os
import sys
import bpy
from mathutils import Vector

PALM = {
    "fighter_duelist": (0.0, 0.092, 0.028),
    "fighter": (0.0, 0.082, 0.030),
    "fighter_juggernaut": (0.0, 0.135, 0.038),
}

# (socket_name, parent_bone, pack_key, check_palm_rest)
SOCKET_SPECS = [
    ("socket_sword_r", "mixamorig:RightHand", "unprefixed", True),
    ("socket_shield_l", "mixamorig:LeftForeArm", "unprefixed", False),
    ("socket_greatsword_r", "mixamorig:RightHand", "hm_", True),
    ("socket_battleaxe_r", "mixamorig:RightHand", "ax_", True),
    ("socket_gauntlet_r", "mixamorig:RightHand", "bx_", False),
    ("socket_gauntlet_l", "mixamorig:LeftHand", "bx_", False),
]

PASS_CM = 1.0
WARN_CM = 2.5


def matches_pack(action_name: str, pack_key: str) -> bool:
    if pack_key == "unprefixed":
        return not action_name.startswith(("hm_", "ax_", "bx_"))
    return action_name.startswith(pack_key)


def is_matrix_valid(mat) -> bool:
    for row in mat:
        for val in row:
            if not math.isfinite(val):
                return False
    scale = mat.to_scale()
    return all(abs(c) > 1e-4 for c in scale)


models = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else sys.argv[1]
failed = False

print("\n=== ClashForge 6-Socket Blender Verification ===")
print(f"{'Fighter':<20} {'Socket':<20} {'Bone':<21} {'Pack':<10} {'Clips':>5} {'Rest(cm)':>9} {'Drift(cm)':>10} {'Status':>6}")
print("-" * 108)

for name, palm in PALM.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # TEMPERANCE (the importer default) places bone-child empties correctly; BLENDER does not.
    bpy.ops.import_scene.gltf(filepath=os.path.join(models, name + ".glb"), bone_heuristic="TEMPERANCE")
    scene, objs = bpy.context.scene, bpy.data.objects
    arm = next(o for o in objs if o.type == "ARMATURE")
    actions = list(bpy.data.actions)

    missing = [s for s, _, _, _ in SOCKET_SPECS if s not in objs]
    if missing:
        print(f"FAIL {name}: missing sockets {missing}")
        failed = True
        continue

    if len(actions) != 47:
        print(f"FAIL {name}: expected 47 actions, found {len(actions)}")
        failed = True

    # Measure rest-pose local offsets & PALM errors
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()

    rest_local = {}
    rest_palm_cm = {}
    rest_valid = {}
    for sock_name, bone_name, _, check_palm in SOCKET_SPECS:
        sock_obj = objs[sock_name]
        bone = arm.pose.bones[bone_name]
        bone_world = arm.matrix_world @ bone.matrix
        sock_world = sock_obj.matrix_world
        rest_valid[sock_name] = is_matrix_valid(sock_world) and is_matrix_valid(bone_world)
        rest_local[sock_name] = bone_world.inverted() @ sock_world.translation
        if check_palm:
            s = bone_world.to_scale()[0]
            rest_palm_cm[sock_name] = (sock_world.translation - bone_world @ (Vector(palm) / s)).length * 100.0
        else:
            rest_palm_cm[sock_name] = None

    # Track each socket across sampled frames (0%, 25%, 50%, 75%) of its own weapon pack
    arm.data.pose_position = "POSE"
    anim = arm.animation_data or arm.animation_data_create()

    for sock_name, bone_name, pack_key, _ in SOCKET_SPECS:
        pack_actions = [act for act in actions if matches_pack(act.name, pack_key)]
        sock_obj = objs[sock_name]
        bone = arm.pose.bones[bone_name]
        local_off = rest_local[sock_name]

        worst_cm = 0.0
        mat_ok = rest_valid[sock_name] and len(pack_actions) > 0
        for act in pack_actions:
            anim.action = act
            if act.slots:
                anim.action_slot = act.slots[0]
            a, b = act.frame_range
            span = b - a
            for frac in (0.0, 0.25, 0.50, 0.75):
                scene.frame_set(int(round(a + span * frac)))
                bone_world = arm.matrix_world @ bone.matrix
                sock_world = sock_obj.matrix_world
                if not is_matrix_valid(sock_world) or not is_matrix_valid(bone_world):
                    mat_ok = False
                expected = bone_world @ local_off
                err_cm = (sock_world.translation - expected).length * 100.0
                if err_cm > worst_cm:
                    worst_cm = err_cm

        palm_err = rest_palm_cm[sock_name]
        max_err = max(worst_cm, palm_err if palm_err is not None else 0.0)
        if not mat_ok or len(actions) != 47 or max_err >= WARN_CM:
            status = "FAIL"
            failed = True
        elif max_err >= PASS_CM:
            status = "WARN"
        else:
            status = "PASS"

        rest_str = f"{palm_err:.3f}" if palm_err is not None else "-"
        print(
            f"{name:<20} {sock_name:<20} {bone_name:<21} {pack_key:<10} "
            f"{len(pack_actions):>5} {rest_str:>9} {worst_cm:>10.3f} {status:>6}"
        )

print("-" * 108)
print(f"OVERALL: {'FAIL' if failed else 'PASS'}")
sys.exit(1 if failed else 0)
