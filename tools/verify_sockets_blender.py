"""Blender 5.3.1 check of the baked sockets.

  blender -b -P verify_sockets_blender.py -- apps/web/public/models
Imports each baked GLB and, on sword/great-sword clips, asserts that the grip
sits within 1 cm of the palm as Blender itself evaluates the rig.
"""
import bpy, sys, os
from mathutils import Vector

PALM = {"fighter_duelist": (0, .092, .028), "fighter": (0, .082, .030), "fighter_juggernaut": (0, .135, .038)}
SOCKETS = ["socket_sword_r", "socket_greatsword_r", "socket_battleaxe_r",
           "socket_shield_l", "socket_gauntlet_r", "socket_gauntlet_l"]
models = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else sys.argv[1]
failed = False

for name, palm in PALM.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # TEMPERANCE (the importer default) places bone-child empties correctly; BLENDER does not.
    bpy.ops.import_scene.gltf(filepath=os.path.join(models, name + ".glb"), bone_heuristic="TEMPERANCE")
    scene, objs = bpy.context.scene, bpy.data.objects
    arm = next(o for o in objs if o.type == "ARMATURE")
    missing = [s for s in SOCKETS if s not in objs]
    assert not missing, f"{name}: missing {missing}"
    actions = list(bpy.data.actions)
    hand = arm.pose.bones["mixamorig:RightHand"]

    # Palm expressed relative to the socket at rest, then tracked through every clip.
    arm.data.pose_position = "REST"; bpy.context.view_layer.update()
    head = arm.matrix_world @ hand.matrix
    s = head.to_scale()[0]
    rest_err = (objs["socket_sword_r"].matrix_world.translation - head @ (Vector(palm) / s)).length
    arm.data.pose_position = "POSE"

    worst = 0.0
    anim = arm.animation_data or arm.animation_data_create()
    for act in actions:
        anim.action = act
        if act.slots: anim.action_slot = act.slots[0]
        a, b = act.frame_range
        for f in (a, (a + b) / 2, b):
            scene.frame_set(int(f))
            m = arm.matrix_world @ hand.matrix
            target = m @ (Vector(palm) / m.to_scale()[0])
            worst = max(worst, (objs["socket_sword_r"].matrix_world.translation - target).length)
    ok = len(actions) == 47 and rest_err < .01 and worst < .01
    failed |= not ok
    print(f"RESULT {name}: actions={len(actions)} rest={rest_err*100:.3f}cm worst={worst*100:.3f}cm {'PASS' if ok else 'FAIL'}")

sys.exit(1 if failed else 0)
