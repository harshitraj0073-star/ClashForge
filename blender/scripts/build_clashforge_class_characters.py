"""
Clashforge — Class Characters Builder (fighter_duelist.glb & fighter_juggernaut.glb)
Builds Maria (Duelist) and Castle Guard (Juggernaut) with:
  - Exact same 37 in-place Mixamo mocap clips as fighter.glb (Vanguard Paladin)
  - Normalized 1.80m standing height, feet at Z=0.00, facing Blender +X
  - socket_weapon_r & socket_shield_l bone-parented empties
  - For Maria: deletes built-in Maria_sword / prop meshes before export
  - Daylight 1280x720 proof stills in blender/renders/

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/non/clashforge/blender/scripts/build_clashforge_class_characters.py
"""

import math
import os
import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

from pathlib import Path

REPO_ROOT = str(Path(__file__).resolve().parents[2])
CHAR_DIR = os.path.join(REPO_ROOT, "blender", "imports", "characters")
ANIMS_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims")
ANIMS_HM_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims_hm")
ANIMS_BX_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims_boxing")
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
MODELS_DIR = os.path.join(REPO_ROOT, "apps", "web", "public", "models")

TARGET_HEIGHT = 1.80

ANIM_CLIPS = [
    ("idle", ANIMS_DIR, "sword and shield idle.fbx"),
    ("walk", ANIMS_DIR, "sword and shield walk.fbx"),
    ("run", ANIMS_DIR, "sword and shield run.fbx"),
    ("strafe_l", ANIMS_DIR, "sword and shield strafe.fbx"),
    ("strafe_r", ANIMS_DIR, "sword and shield strafe (2).fbx"),
    ("slash_light", ANIMS_DIR, "sword and shield slash.fbx"),
    ("slash_heavy", ANIMS_DIR, "sword and shield slash (2).fbx"),
    ("block_idle", ANIMS_DIR, "sword and shield block idle.fbx"),
    ("parry", ANIMS_DIR, "sword and shield block.fbx"),
    ("impact", ANIMS_DIR, "sword and shield impact.fbx"),
    ("death", ANIMS_DIR, "sword and shield death.fbx"),
    ("victory", ANIMS_DIR, "sword and shield power up.fbx"),
    # Two-handed heavy weapon mocap (Great Sword Pack)
    ("hm_idle", ANIMS_HM_DIR, "great sword idle (3).fbx"),
    ("hm_walk", ANIMS_HM_DIR, "great sword walk (2).fbx"),
    ("hm_run", ANIMS_HM_DIR, "great sword run.fbx"),
    ("hm_strafe_l", ANIMS_HM_DIR, "great sword strafe (2).fbx"),
    ("hm_strafe_r", ANIMS_HM_DIR, "great sword strafe.fbx"),
    ("hm_slash_light", ANIMS_HM_DIR, "great sword slash.fbx"),
    ("hm_slash_heavy", ANIMS_HM_DIR, "great sword slash (4).fbx"),
    ("hm_block_idle", ANIMS_HM_DIR, "great sword blocking (3).fbx"),
    ("hm_parry", ANIMS_HM_DIR, "great sword blocking (3).fbx"),
    ("hm_impact", ANIMS_HM_DIR, "great sword impact.fbx"),
    ("hm_death", ANIMS_HM_DIR, "two handed sword death.fbx"),
    ("hm_victory", ANIMS_HM_DIR, "great sword power up.fbx"),
    # Hand-to-hand boxing mocap (Iron Gauntlets)
    ("bx_idle", ANIMS_BX_DIR, "fighting_idle.fbx"),
    ("bx_walk", ANIMS_BX_DIR, "boxing_walk_forward.fbx"),
    ("bx_walk_back", ANIMS_BX_DIR, "boxing_walk_backward.fbx"),
    ("bx_strafe_l", ANIMS_BX_DIR, "boxing_strafe_left.fbx"),
    ("bx_strafe_r", ANIMS_BX_DIR, "boxing_strafe_right.fbx"),
    ("bx_run", ANIMS_BX_DIR, "boxing_dodge_advance.fbx"),
    ("bx_slash_light", ANIMS_BX_DIR, "boxing_lead_jab.fbx"),
    ("bx_slash_heavy", ANIMS_BX_DIR, "boxing_lead_uppercut.fbx"),
    ("bx_block_idle", ANIMS_BX_DIR, "boxing_block_center.fbx"),
    ("bx_parry", ANIMS_BX_DIR, "boxing_block_left.fbx"),
    ("bx_impact", ANIMS_BX_DIR, "boxing_hit_head.fbx"),
    ("bx_death", ANIMS_BX_DIR, "boxing_knockdown.fbx"),
    ("bx_victory", ANIMS_BX_DIR, "boxing_victory.fbx"),
]

TARGETS = [
    {
        "id": "duelist",
        "fbx": os.path.join(CHAR_DIR, "maria_duelist.fbx"),
        "glb": os.path.join(MODELS_DIR, "fighter_duelist.glb"),
        "render": os.path.join(RENDER_DIR, "bx_spread_duelist_maria.png"),
        "strip_props": True,
        "bx_arm_out_deg": 12.0,
        "bx_forearm_out_deg": 5.0,
        "gauntlet_scale": 0.62,
    },
    {
        "id": "juggernaut",
        "fbx": os.path.join(CHAR_DIR, "castle_guard_juggernaut.fbx"),
        "glb": os.path.join(MODELS_DIR, "fighter_juggernaut.glb"),
        "render": os.path.join(RENDER_DIR, "bx_spread_juggernaut_guard.png"),
        "strip_props": False,
        "bx_arm_out_deg": 14.0,
        "bx_forearm_out_deg": 6.0,
        "gauntlet_scale": 1.22,
    },
]


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def compute_world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    bpy.context.view_layer.update()
    xs, ys, zs = [], [], []
    for obj in objs:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for corner in obj.bound_box:
            wc = mw @ Vector(corner)
            xs.append(wc.x)
            ys.append(wc.y)
            zs.append(wc.z)
    return Vector((min(xs), min(ys), min(zs))), Vector((max(xs), max(ys), max(zs)))


def create_weapon_sockets(
    armature: bpy.types.Object,
    col: bpy.types.Collection,
) -> tuple[bpy.types.Object, bpy.types.Object]:
    sock_r = bpy.data.objects.new("socket_weapon_r", None)
    sock_r.empty_display_type = "ARROWS"
    sock_r.empty_display_size = 0.15
    col.objects.link(sock_r)
    sock_r.parent = armature
    sock_r.parent_type = "BONE"
    sock_r.parent_bone = "mixamorig:RightHand"
    sock_r.matrix_parent_inverse = Matrix.Identity(4)
    sock_r.location = (0.0, 6.0, 2.0)
    sock_r.rotation_euler = Euler((math.radians(-85.0), 0.0, math.radians(-90.0)), "XYZ")

    sock_l = bpy.data.objects.new("socket_shield_l", None)
    sock_l.empty_display_type = "ARROWS"
    sock_l.empty_display_size = 0.15
    col.objects.link(sock_l)
    sock_l.parent = armature
    sock_l.parent_type = "BONE"
    sock_l.parent_bone = "mixamorig:LeftForeArm"
    sock_l.matrix_parent_inverse = Matrix.Identity(4)
    sock_l.location = (0.0, 12.0, 6.0)
    sock_l.rotation_euler = Euler((0.0, math.radians(-90.0), math.radians(90.0)), "XYZ")
    return sock_r, sock_l


def iter_action_fcurves(action: bpy.types.Action):
    if hasattr(action, "layers") and len(action.layers) > 0:
        for layer in action.layers:
            for strip in layer.strips:
                if hasattr(strip, "channelbags"):
                    for bag in strip.channelbags:
                        for fc in bag.fcurves:
                            yield fc
    elif hasattr(action, "fcurves"):
        for fc in action.fcurves:
            yield fc


def strip_horizontal_root_motion(action: bpy.types.Action) -> None:
    for fc in iter_action_fcurves(action):
        if 'pose.bones["mixamorig:Hips"].location' in fc.data_path and fc.array_index in (0, 2):
            for kp in fc.keyframe_points:
                kp.co.y = 0.0
                kp.handle_left.y = 0.0
                kp.handle_right.y = 0.0
            fc.update()


def widen_boxing_arm_pose(
    action: bpy.types.Action,
    arm_out_deg: float,
    forearm_out_deg: float,
) -> None:
    """
    Applies a subtle outward additive rotation offset to Left/Right Arm & ForeArm
    quaternion fcurves on bx_* clips ONLY, using opposite signs so both arms open outward.
    """
    bone_offsets = {
        'pose.bones["mixamorig:LeftArm"].rotation_quaternion': Quaternion((0.0, 0.0, 1.0), math.radians(-arm_out_deg)),
        'pose.bones["mixamorig:RightArm"].rotation_quaternion': Quaternion((0.0, 0.0, 1.0), math.radians(arm_out_deg)),
        'pose.bones["mixamorig:LeftForeArm"].rotation_quaternion': Quaternion((0.0, 0.0, 1.0), math.radians(-forearm_out_deg)),
        'pose.bones["mixamorig:RightForeArm"].rotation_quaternion': Quaternion((0.0, 0.0, 1.0), math.radians(forearm_out_deg)),
    }
    by_path: dict[str, dict[int, object]] = {}
    for fc in iter_action_fcurves(action):
        if fc.data_path in bone_offsets:
            by_path.setdefault(fc.data_path, {})[fc.array_index] = fc

    for path, fcs in by_path.items():
        if not all(i in fcs for i in (0, 1, 2, 3)):
            continue
        delta_q = bone_offsets[path]
        n_keys = min(len(fcs[i].keyframe_points) for i in (0, 1, 2, 3))
        for k in range(n_keys):
            q = Quaternion((
                fcs[0].keyframe_points[k].co.y,
                fcs[1].keyframe_points[k].co.y,
                fcs[2].keyframe_points[k].co.y,
                fcs[3].keyframe_points[k].co.y,
            ))
            nq = (q @ delta_q).normalized()
            for i in range(4):
                fcs[i].keyframe_points[k].co.y = nq[i]
                fcs[i].keyframe_points[k].handle_left.y = nq[i]
                fcs[i].keyframe_points[k].handle_right.y = nq[i]
        for i in range(4):
            fcs[i].update()


def load_and_bake_mocap_clips(
    armature: bpy.types.Object,
    bx_arm_out_deg: float = 0.0,
    bx_forearm_out_deg: float = 0.0,
) -> list[tuple[str, float]]:
    if not armature.animation_data:
        armature.animation_data_create()
    for track in list(armature.animation_data.nla_tracks):
        armature.animation_data.nla_tracks.remove(track)

    fps = bpy.context.scene.render.fps or 30
    baked: list[tuple[str, float]] = []

    for clip_name, anim_dir, fbx_file in ANIM_CLIPS:
        fbx_path = os.path.join(anim_dir, fbx_file)
        if not os.path.exists(fbx_path):
            print(f"[WARN] Missing animation FBX: {fbx_path}")
            continue

        before_objs = set(bpy.data.objects)
        before_actions = set(bpy.data.actions)
        bpy.ops.import_scene.fbx(filepath=fbx_path)
        new_objs = [o for o in bpy.data.objects if o not in before_objs]
        new_actions = [a for a in bpy.data.actions if a not in before_actions]

        action = None
        for o in new_objs:
            if o.type == "ARMATURE" and o.animation_data and o.animation_data.action:
                action = o.animation_data.action
                break
        if action is None and new_actions:
            action = new_actions[0]

        for o in new_objs:
            bpy.data.objects.remove(o, do_unlink=True)

        if not action:
            print(f"[WARN] No action found in {fbx_file}")
            continue

        action.name = clip_name
        action.use_fake_user = True
        strip_horizontal_root_motion(action)
        if clip_name.startswith("bx_") and (bx_arm_out_deg != 0.0 or bx_forearm_out_deg != 0.0):
            widen_boxing_arm_pose(action, bx_arm_out_deg, bx_forearm_out_deg)

        frame_start, frame_end = action.frame_range
        duration_sec = max(0.05, (frame_end - frame_start) / float(fps))

        track = armature.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(name=clip_name, start=int(round(frame_start)), action=action)
        strip.name = clip_name
        baked.append((clip_name, duration_sec))

    armature.animation_data.action = None
    return baked


def calibrate_materials() -> list[str]:
    """Ensure imported Mixamo materials aren't mirror-plastic or crushed black under sunlit lighting."""
    mat_names = []
    for mat in bpy.data.materials:
        mat_names.append(mat.name)
        if not mat.node_tree:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            # Soften excessive gloss/metallic specular from legacy Mixamo FBX imports
            if not bsdf.inputs["Roughness"].is_linked:
                bsdf.inputs["Roughness"].default_value = max(0.45, bsdf.inputs["Roughness"].default_value)
            if not bsdf.inputs["Metallic"].is_linked:
                bsdf.inputs["Metallic"].default_value = min(0.35, bsdf.inputs["Metallic"].default_value)
    return mat_names


def reset_pose(armature: bpy.types.Object) -> None:
    for b in armature.pose.bones:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        b.location = (0.0, 0.0, 0.0)
        b.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def apply_combat_ready_pose(armature: bpy.types.Object) -> None:
    pb = armature.pose.bones
    if "mixamorig:RightArm" in pb:
        pb["mixamorig:RightArm"].rotation_mode = "XYZ"
        pb["mixamorig:RightArm"].rotation_euler = Euler((math.radians(24), math.radians(10), math.radians(52)), "XYZ")
    if "mixamorig:RightForeArm" in pb:
        pb["mixamorig:RightForeArm"].rotation_mode = "XYZ"
        pb["mixamorig:RightForeArm"].rotation_euler = Euler((math.radians(34), 0.0, math.radians(12)), "XYZ")
    if "mixamorig:LeftArm" in pb:
        pb["mixamorig:LeftArm"].rotation_mode = "XYZ"
        pb["mixamorig:LeftArm"].rotation_euler = Euler((math.radians(26), math.radians(-10), math.radians(-50)), "XYZ")
    if "mixamorig:LeftForeArm" in pb:
        pb["mixamorig:LeftForeArm"].rotation_mode = "XYZ"
        pb["mixamorig:LeftForeArm"].rotation_euler = Euler((math.radians(40), 0.0, math.radians(-18)), "XYZ")
    bpy.context.view_layer.update()


def setup_daylight_studio() -> None:
    scene = bpy.context.scene
    world = bpy.data.worlds.new("ClassCharWorld")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.76, 0.80, 0.86, 1.0)
    bg.inputs["Strength"].default_value = 1.1
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    sun_d = bpy.data.lights.new("Sun_Key", type="SUN")
    sun_d.energy = 3.5
    sun_d.color = (1.0, 0.94, 0.85)
    sun_d.angle = math.radians(3.0)
    sun_o = bpy.data.objects.new("Sun_Key", sun_d)
    sun_o.rotation_euler = Euler((math.radians(48), math.radians(12), math.radians(-40)), "XYZ")
    scene.collection.objects.link(sun_o)

    rim_d = bpy.data.lights.new("Sun_Rim", type="SUN")
    rim_d.energy = 1.4
    rim_d.color = (0.78, 0.88, 1.0)
    rim_o = bpy.data.objects.new("Sun_Rim", rim_d)
    rim_o.rotation_euler = Euler((math.radians(42), math.radians(-18), math.radians(135)), "XYZ")
    scene.collection.objects.link(rim_o)

    mat_fl = bpy.data.materials.new("mat_studio_floor")
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.68, 0.61, 0.50, 1.0)
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.88
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=4.0, radius2=4.0, depth=0.10)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((0.0, 0.0, -0.05))), verts=bm.verts)
    fl_mesh = bpy.data.meshes.new("studio_floor")
    bm.to_mesh(fl_mesh)
    bm.free()
    fl_mesh.materials.append(mat_fl)
    fl_obj = bpy.data.objects.new("studio_floor", fl_mesh)
    scene.collection.objects.link(fl_obj)

    cam_d = bpy.data.cameras.new("Cam_Proof")
    cam_d.lens = 38.0
    cam_o = bpy.data.objects.new("Cam_Proof", cam_d)
    cam_o.location = Vector((3.0, -2.35, 1.25))
    cam_o.rotation_euler = (Vector((0.0, 0.0, 0.92)) - cam_o.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_o)

    scene.camera = cam_o
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"


def build_character(cfg: dict) -> None:
    print(f"\n=== BUILDING {cfg['id'].upper()} FROM {os.path.basename(cfg['fbx'])} ===")
    clear_scene()
    col_fighter = bpy.data.collections.new("Fighter")
    bpy.context.scene.collection.children.link(col_fighter)

    bpy.ops.import_scene.fbx(filepath=cfg["fbx"])

    armature = None
    meshes: list[bpy.types.Object] = []
    removed_props: list[str] = []

    for obj in list(bpy.data.objects):
        if cfg["strip_props"] and obj.type == "MESH":
            low = obj.name.lower()
            if "sword" in low or "prop" in low or "weapon" in low:
                removed_props.append(obj.name)
                bpy.data.objects.remove(obj, do_unlink=True)
                continue
        if obj.name not in col_fighter.objects:
            for c in list(obj.users_collection):
                c.objects.unlink(obj)
            col_fighter.objects.link(obj)
        if obj.type == "ARMATURE":
            armature = obj
        elif obj.type == "MESH":
            meshes.append(obj)

    if not armature:
        raise RuntimeError(f"No Armature found in {cfg['fbx']}")
    if cfg["strip_props"]:
        print(f"[{cfg['id']}] Removed prop meshes: {removed_props}")

    # Normalize to 1.80m standing height, facing +X, soles at Z=0.00
    min_v, max_v = compute_world_bbox(meshes)
    cur_h = max(0.01, max_v.z - min_v.z)
    scale_mult = TARGET_HEIGHT / cur_h
    armature.scale = Vector((armature.scale.x * scale_mult, armature.scale.y * scale_mult, armature.scale.z * scale_mult))
    armature.rotation_euler = Euler((armature.rotation_euler.x, armature.rotation_euler.y, armature.rotation_euler.z + math.pi * 0.5), "XYZ")
    bpy.context.view_layer.update()

    min_v2, max_v2 = compute_world_bbox(meshes)
    cx = (min_v2.x + max_v2.x) * 0.5
    cy = (min_v2.y + max_v2.y) * 0.5
    armature.location = Vector((armature.location.x - cx, armature.location.y - cy, armature.location.z - min_v2.z))
    bpy.context.view_layer.update()

    bpy.ops.file.pack_all()
    mat_names = calibrate_materials()

    create_weapon_sockets(armature, col_fighter)
    baked_clips = load_and_bake_mocap_clips(
        armature,
        bx_arm_out_deg=cfg.get("bx_arm_out_deg", 0.0),
        bx_forearm_out_deg=cfg.get("bx_forearm_out_deg", 0.0),
    )

    # Export clean GLB in rest pose
    reset_pose(armature)
    os.makedirs(MODELS_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in col_fighter.objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=cfg["glb"],
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_animations=True,
        export_nla_strips=True,
        export_lights=False,
        export_cameras=False,
    )

    total_tris = 0
    for obj in col_fighter.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total_tris += len(obj.data.loop_triangles)
    file_bytes = os.path.getsize(cfg["glb"])
    print(f"[{cfg['id']}] GLB: {cfg['glb']} | {file_bytes} bytes | tris={total_tris} | bones={len(armature.data.bones)} | clips={len(baked_clips)} | mats={mat_names}")

    # Render daylight proof still evaluated at bx_idle mid-frame (NOT apply_combat_ready_pose)
    os.makedirs(RENDER_DIR, exist_ok=True)
    setup_daylight_studio()
    bx_idle_action = bpy.data.actions.get("bx_idle")
    if bx_idle_action and armature.animation_data:
        armature.animation_data.use_nla = False
        armature.animation_data.action = bx_idle_action
        fs, fe = bx_idle_action.frame_range
        mid_f = int(round((fs + fe) * 0.5))
        bpy.context.scene.frame_set(mid_f)
        bpy.context.view_layer.update()
        lh = armature.pose.bones.get("mixamorig:LeftHand")
        rh = armature.pose.bones.get("mixamorig:RightHand")
        if lh and rh:
            pl = armature.matrix_world @ lh.head
            pr = armature.matrix_world @ rh.head
            print(f"[{cfg['id']}] bx_idle mid-frame={mid_f} hand_dist={(pl - pr).length:.4f} m")
    bpy.context.scene.render.filepath = cfg["render"]
    bpy.ops.render.render(write_still=True)
    print(f"[{cfg['id']}] Rendered proof: {cfg['render']}")


def main() -> None:
    for cfg in TARGETS:
        build_character(cfg)


if __name__ == "__main__":
    main()
