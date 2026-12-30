# DEPRECATED: Legacy War Hammer / pre-Phase-1 pipeline. Do not run against shipped 47-clip GLBs.
"""
Clashforge — Part 3: Rigged Knight (fighter.glb) Generator
Imports Mixamo Paladin J Nordstrom FBX, normalizes to 1.80m facing +X with feet at Z=0,
adds socket_weapon_r / socket_shield_l bone-parented empties, adds team_accent heraldic trim,
renders 2 daylight proof stills with sword_shield.glb & war_hammer.glb, and exports fighter.glb.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/clashforge/blender/scripts/build_clashforge_fighter.py
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
import numpy as np

from pathlib import Path

REPO_ROOT = str(Path(__file__).resolve().parents[2])
IMPORT_FBX = os.path.join(REPO_ROOT, "blender", "imports", "knight_base.fbx")
ANIMS_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims")
ANIMS_HM_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims_hm")
ANIMS_BX_DIR = os.path.join(REPO_ROOT, "blender", "imports", "anims_boxing")
BLEND_OUT = os.path.join(REPO_ROOT, "blender", "fighter_master.blend")

ANIM_CLIPS = [
    ("idle", ANIMS_DIR, "sword and shield idle.fbx"),
    ("walk", ANIMS_DIR, "sword and shield walk.fbx"),
    ("run", ANIMS_DIR, "sword and shield run.fbx"),
    ("strafe_l", ANIMS_DIR, "sword and shield strafe.fbx"),
    ("strafe_r", ANIMS_DIR, "sword and shield strafe (2).fbx"),
    ("slash_light", ANIMS_DIR, "sword and shield slash (2).fbx"),
    ("slash_heavy", ANIMS_DIR, "sword and shield slash.fbx"),
    ("block_idle", ANIMS_DIR, "sword and shield block idle.fbx"),
    ("parry", ANIMS_DIR, "sword and shield block.fbx"),
    ("impact", ANIMS_DIR, "sword and shield impact.fbx"),
    ("death", ANIMS_DIR, "sword and shield death.fbx"),
    ("victory", ANIMS_DIR, "sword and shield power up.fbx"),
    # Two-handed heavy weapon mocap (Great Sword Pack) for war_hammer
    ("hm_idle", ANIMS_HM_DIR, "great sword idle (3).fbx"),
    ("hm_walk", ANIMS_HM_DIR, "great sword walk (2).fbx"),
    ("hm_run", ANIMS_HM_DIR, "great sword run (2).fbx"),
    ("hm_strafe_l", ANIMS_HM_DIR, "great sword strafe (3).fbx"),
    ("hm_strafe_r", ANIMS_HM_DIR, "great sword strafe (4).fbx"),
    ("hm_slash_light", ANIMS_HM_DIR, "great sword slash.fbx"),
    ("hm_slash_heavy", ANIMS_HM_DIR, "great sword slash (4).fbx"),
    ("hm_block_idle", ANIMS_HM_DIR, "great sword blocking (3).fbx"),
    ("hm_parry", ANIMS_HM_DIR, "great sword blocking (3).fbx"),
    ("hm_impact", ANIMS_HM_DIR, "great sword impact.fbx"),
    ("hm_death", ANIMS_HM_DIR, "two handed sword death (2).fbx"),
    ("hm_victory", ANIMS_HM_DIR, "great sword casting.fbx"),
    # Hand-to-hand boxing mocap for iron_gauntlets
    ("bx_idle", ANIMS_BX_DIR, "fighting_idle.fbx"),
    ("bx_walk", ANIMS_BX_DIR, "boxing_walk_forward.fbx"),
    ("bx_walk_back", ANIMS_BX_DIR, "boxing_walk_backward.fbx"),
    ("bx_strafe_l", ANIMS_BX_DIR, "boxing_strafe_left.fbx"),
    ("bx_strafe_r", ANIMS_BX_DIR, "boxing_strafe_right.fbx"),
    ("bx_run", ANIMS_BX_DIR, "boxing_dodge_advance.fbx"),
    ("bx_slash_light", ANIMS_BX_DIR, "boxing_jab_cross.fbx"),
    ("bx_slash_heavy", ANIMS_BX_DIR, "boxing_cross.fbx"),
    ("bx_block_idle", ANIMS_BX_DIR, "boxing_block_center.fbx"),
    ("bx_parry", ANIMS_BX_DIR, "boxing_block_left.fbx"),
    ("bx_impact", ANIMS_BX_DIR, "boxing_hit_head.fbx"),
    ("bx_death", ANIMS_BX_DIR, "boxing_defeat.fbx"),
    ("bx_victory", ANIMS_BX_DIR, "boxing_victory.fbx"),
]
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
FIGHTER_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "fighter.glb")
SWORD_SHIELD_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "sword_shield.glb")
WAR_HAMMER_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "war_hammer.glb")

TARGET_HEIGHT = 1.80
EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def compute_world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    bpy.context.view_layer.update()
    for obj in objs:
        if obj.type != "MESH":
            continue
        for c in obj.bound_box:
            wc = obj.matrix_world @ Vector(c)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)
    return min_v, max_v


def create_team_accent_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("team_accent")
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)  # Royal Cobalt default
    bsdf.inputs["Metallic"].default_value = 0.22
    bsdf.inputs["Roughness"].default_value = 0.36
    return mat


def add_heraldic_trim(
    armature: bpy.types.Object,
    team_mat: bpy.types.Material,
    col: bpy.types.Collection,
) -> list[bpy.types.Object]:
    """
    Adds crisp medieval heraldic team_accent pieces parented to Spine2 and Head
    so P1 (Royal Cobalt) and P2 (Burnt Amber) read unmistakably in daylight
    while preserving 100% of the Paladin's original PBR armor textures.
    """
    created: list[bpy.types.Object] = []

    def make_bone_mesh(name: str, bone_name: str, builder_fn) -> bpy.types.Object:
        bm = bmesh.new()
        builder_fn(bm)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(team_mat)
        obj = bpy.data.objects.new(name, mesh)
        col.objects.link(obj)
        obj.parent = armature
        obj.parent_type = "BONE"
        obj.parent_bone = bone_name
        # Reset bone-relative transform so local coords are in bone-space (tail at 0,0,0 -> head)
        obj.matrix_parent_inverse = Matrix.Identity(4)
        created.append(obj)
        return obj

    def add_beveled_box(bm, center, size, rot=(0.0, 0.0, 0.0), bevel=0.008):
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        bmesh.ops.scale(tmp, vec=Vector(size), verts=tmp.verts)
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
        xform = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
        vmap = {v: bm.verts.new(v.co) for v in tmp.verts}
        for f in tmp.faces:
            bm.faces.new([vmap[v] for v in f.verts])
        tmp.free()

    # 1. Sleek fitted waist tabard sash (hugs lower torso cleanly, never blocky)
    if "mixamorig:Spine" in armature.data.bones:
        def build_sash(bm):
            add_beveled_box(bm, (0.0, -6.0, 13.5), (10.5, 16.0, 1.2), bevel=0.4)
            add_beveled_box(bm, (0.0, -6.0, -13.5), (10.5, 16.0, 1.2), bevel=0.4)
        make_bone_mesh("knight_heraldry_torso", "mixamorig:Spine", build_sash)

    # 2. Sleek medieval helmet crest ridge seated flush on helmet crown (in Head bone space)
    if "mixamorig:Head" in armature.data.bones:
        def build_crest(bm):
            add_beveled_box(bm, (0.0, 5.5, -0.5), (2.2, 5.5, 16.5), rot=(0.14, 0.0, 0.0), bevel=0.5)
        make_bone_mesh("knight_heraldry_crest", "mixamorig:Head", build_crest)

    return created


def create_weapon_sockets(
    armature: bpy.types.Object,
    col: bpy.types.Collection,
) -> tuple[bpy.types.Object, bpy.types.Object]:
    """
    Creates socket_weapon_r (parented to mixamorig:RightHand) and
    socket_shield_l (parented to mixamorig:LeftForeArm) so Part 2 GLB weapons
    attach cleanly at their (0,0,0) grip pivots.
    """
    # Right hand weapon socket
    sock_r = bpy.data.objects.new("socket_weapon_r", None)
    sock_r.empty_display_type = "ARROWS"
    sock_r.empty_display_size = 0.15
    col.objects.link(sock_r)
    sock_r.parent = armature
    sock_r.parent_type = "BONE"
    sock_r.parent_bone = "mixamorig:RightHand"
    sock_r.matrix_parent_inverse = Matrix.Identity(4)
    # In Mixamo RightHand bone space (cm scale): point weapon +Z blade forward/upward out of the fist.
    sock_r.location = (0.0, 6.0, 2.0)
    sock_r.rotation_euler = Euler((math.radians(-85.0), 0.0, math.radians(-90.0)), "XYZ")

    # Left forearm shield socket
    sock_l = bpy.data.objects.new("socket_shield_l", None)
    sock_l.empty_display_type = "ARROWS"
    sock_l.empty_display_size = 0.15
    col.objects.link(sock_l)
    sock_l.parent = armature
    sock_l.parent_type = "BONE"
    sock_l.parent_bone = "mixamorig:LeftForeArm"
    sock_l.matrix_parent_inverse = Matrix.Identity(4)
    # Stand kite shield upright on outer left forearm with front (+X) facing outward
    sock_l.location = (0.0, 12.0, 6.0)
    sock_l.rotation_euler = Euler((0.0, math.radians(-90.0), math.radians(90.0)), "XYZ")

    return sock_r, sock_l


def setup_daylight_studio(studio_col: bpy.types.Collection) -> bpy.types.Object:
    scene = bpy.context.scene

    world = bpy.data.worlds.new("FighterDaylightWorld")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.72, 0.68, 0.62, 1.0)
    bg.inputs["Strength"].default_value = 1.0
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    sun_d = bpy.data.lights.new("Sun_Key", type="SUN")
    sun_d.energy = 3.8
    sun_d.color = (1.0, 0.94, 0.84)
    sun_d.angle = math.radians(3.0)
    sun_o = bpy.data.objects.new("Sun_Key", sun_d)
    sun_o.rotation_euler = Euler((math.radians(48), math.radians(12), math.radians(-40)), "XYZ")
    studio_col.objects.link(sun_o)

    rim_d = bpy.data.lights.new("Sun_Rim", type="SUN")
    rim_d.energy = 1.3
    rim_d.color = (0.76, 0.88, 1.0)
    rim_o = bpy.data.objects.new("Sun_Rim", rim_d)
    rim_o.rotation_euler = Euler((math.radians(45), math.radians(-18), math.radians(135)), "XYZ")
    studio_col.objects.link(rim_o)

    # Sunlit sandstone plinth floor at Z = 0.0
    mat_fl = bpy.data.materials.new("mat_studio_floor")
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.55, 0.47, 0.36, 1.0)
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.88
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=4.0, radius2=4.0, depth=0.10)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((0.0, 0.0, -0.05))), verts=bm.verts)
    fl_mesh = bpy.data.meshes.new("studio_floor")
    bm.to_mesh(fl_mesh)
    bm.free()
    fl_mesh.materials.append(mat_fl)
    fl_obj = bpy.data.objects.new("studio_floor", fl_mesh)
    studio_col.objects.link(fl_obj)

    # Hero 3/4 camera framing full 1.80m knight from helmet crest to boots on Z = 0
    cam_d = bpy.data.cameras.new("Cam_FighterHero")
    cam_d.lens = 38.0
    cam_o = bpy.data.objects.new("Cam_FighterHero", cam_d)
    cam_o.location = Vector((3.25, -2.55, 1.32))
    cam_o.rotation_euler = (Vector((0.05, 0.0, 0.92)) - cam_o.location).to_track_quat("-Z", "Y").to_euler()
    studio_col.objects.link(cam_o)

    scene.camera = cam_o
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.0

    return cam_o


def apply_combat_ready_pose(armature: bpy.types.Object) -> None:
    """Applies a clean relaxed combat-ready stance for the proof renders (not baked into rest pose)."""
    pb = armature.pose.bones
    # Bring T-pose arms down into a natural medieval guard stance
    if "mixamorig:RightArm" in pb:
        pb["mixamorig:RightArm"].rotation_mode = "XYZ"
        pb["mixamorig:RightArm"].rotation_euler = Euler((math.radians(28), math.radians(10), math.radians(52)), "XYZ")
    if "mixamorig:RightForeArm" in pb:
        pb["mixamorig:RightForeArm"].rotation_mode = "XYZ"
        pb["mixamorig:RightForeArm"].rotation_euler = Euler((math.radians(38), 0.0, math.radians(15)), "XYZ")
    if "mixamorig:LeftArm" in pb:
        pb["mixamorig:LeftArm"].rotation_mode = "XYZ"
        pb["mixamorig:LeftArm"].rotation_euler = Euler((math.radians(32), math.radians(-10), math.radians(-50)), "XYZ")
    if "mixamorig:LeftForeArm" in pb:
        pb["mixamorig:LeftForeArm"].rotation_mode = "XYZ"
        pb["mixamorig:LeftForeArm"].rotation_euler = Euler((math.radians(48), 0.0, math.radians(-22)), "XYZ")
    bpy.context.view_layer.update()


def reset_pose(armature: bpy.types.Object) -> None:
    for b in armature.pose.bones:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        b.location = (0.0, 0.0, 0.0)
        b.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def iter_action_fcurves(action: bpy.types.Action):
    """Yields all FCurves in an Action across both Blender 5.x layered actions and legacy API."""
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
    """Locks horizontal X (0) and Z (2) root motion on mixamorig:Hips while keeping vertical Y (1) bob."""
    for fc in iter_action_fcurves(action):
        if 'pose.bones["mixamorig:Hips"].location' in fc.data_path and fc.array_index in (0, 2):
            for kp in fc.keyframe_points:
                kp.co.y = 0.0
                kp.handle_left.y = 0.0
                kp.handle_right.y = 0.0
            fc.update()


def load_and_bake_mocap_clips(armature: bpy.types.Object) -> list[tuple[str, float]]:
    if not armature.animation_data:
        armature.animation_data_create()
    # Clear any existing NLA tracks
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

        # Remove temporary imported armature/meshes
        for o in new_objs:
            bpy.data.objects.remove(o, do_unlink=True)

        if not action:
            print(f"[WARN] No action found in {fbx_file}")
            continue

        action.name = clip_name
        action.use_fake_user = True
        strip_horizontal_root_motion(action)

        frame_start, frame_end = action.frame_range
        duration_sec = max(0.05, (frame_end - frame_start) / float(fps))

        track = armature.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(name=clip_name, start=int(round(frame_start)), action=action)
        strip.name = clip_name
        baked.append((clip_name, duration_sec))

    # Clear active action so NLA strips export cleanly as individual glTF animations
    armature.animation_data.action = None
    return baked


def enhance_paladin_pbr() -> None:
    """
    Upgrades Paladin_MAT in-place (preserving exact UV layout):
    - Enhances brushed steel grain, edge highlights, and crevice AO in albedo
    - Synthesizes material-differentiated Roughness (steel 0.28-0.38, chainmail 0.48-0.58, leather 0.68-0.82)
      and Metallic maps so armor catches sunlit golden-hour & rim light cleanly from every angle.
    """
    mat = bpy.data.materials.get("Paladin_MAT")
    if not mat or not mat.use_nodes:
        print("[WARN] Paladin_MAT not found; skipping PBR upgrade")
        return

    nt = mat.node_tree
    bsdf = None
    alb_node = None
    for n in nt.nodes:
        if n.type == "BSDF_PRINCIPLED":
            bsdf = n
        elif n.type == "TEX_IMAGE" and n.image and n.image.colorspace_settings.name == "sRGB":
            alb_node = n
    if not bsdf or not alb_node or not alb_node.image:
        print("[WARN] Paladin_MAT albedo image not found; skipping PBR upgrade")
        return

    src_img = alb_node.image
    w, h = src_img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    src_img.pixels.foreach_get(px)
    rgba = px.reshape((h, w, 4))
    rgb = rgba[:, :, :3]

    # Luminance & saturation masks (preserving UV regions)
    lum = rgb[:, :, 0] * 0.299 + rgb[:, :, 1] * 0.587 + rgb[:, :, 2] * 0.114
    cmax = np.max(rgb, axis=-1)
    cmin = np.min(rgb, axis=-1)
    sat = (cmax - cmin) / np.maximum(cmax, 1e-4)

    # Local 5x5 box blur for crevice AO & rivet/edge highlight detection
    blur = (
        lum
        + np.roll(lum, 2, axis=0) + np.roll(lum, -2, axis=0)
        + np.roll(lum, 2, axis=1) + np.roll(lum, -2, axis=1)
        + np.roll(np.roll(lum, 2, axis=0), 2, axis=1)
        + np.roll(np.roll(lum, -2, axis=0), -2, axis=1)
    ) / 7.0
    detail = lum - blur

    # Subtle brushed steel micro-grain
    rng = np.random.default_rng(909)
    grain = rng.normal(0.0, 0.018, size=(h, w)).astype(np.float32)
    grain = (grain + np.roll(grain, 1, axis=1) + np.roll(grain, -1, axis=1)) / 3.0

    # Masks: steel plates vs chainmail vs leather/cloth
    steel_mask = np.clip((lum - 0.18) / 0.16, 0.0, 1.0) * np.clip(1.0 - sat * 0.85, 0.25, 1.0)
    gold_mask = np.clip((sat - 0.28) / 0.22, 0.0, 1.0) * np.clip((lum - 0.15) / 0.18, 0.0, 1.0)
    metal_mask = np.clip(np.maximum(steel_mask, gold_mask), 0.0, 1.0)
    leather_mask = np.clip((0.18 - lum) / 0.12, 0.0, 1.0)
    chain_mask = np.clip(1.0 - metal_mask - leather_mask, 0.0, 1.0)

    # 1. Enhance albedo: lift steel readability slightly, sharpen edge highlights, deepen crevice AO
    crevice_ao = np.clip(1.0 + np.minimum(detail, 0.0) * 2.2, 0.68, 1.0)
    edge_hi = np.clip(np.maximum(detail, 0.0) * 1.35, 0.0, 0.16)
    lift = 1.0 + metal_mask * 0.16
    rgb_out = np.clip(
        rgb * lift[:, :, None] * crevice_ao[:, :, None] + (edge_hi + grain * metal_mask)[:, :, None],
        0.0,
        1.0,
    )
    rgba_out = np.concatenate([rgb_out, rgba[:, :, 3:4]], axis=-1)
    src_img.pixels.foreach_set(rgba_out.ravel())
    src_img.pack()

    # Downsample masks 2x (1024x1024) for compact packed Roughness & Metallic maps
    m_ds = metal_mask[::2, ::2]
    c_ds = chain_mask[::2, ::2]
    l_ds = leather_mask[::2, ::2]
    d_ds = detail[::2, ::2]
    g_ds = grain[::2, ::2]
    dh, dw = m_ds.shape

    # 2. Roughness map: polished/worn steel (0.28-0.38), chainmail (0.48-0.58), leather (0.68-0.82)
    rough = (
        m_ds * (0.33 - d_ds * 0.6 + g_ds * 1.4)
        + c_ds * (0.53 + g_ds * 1.2)
        + l_ds * (0.76 - d_ds * 0.4 + g_ds * 1.5)
    )
    rough = np.clip(rough, 0.26, 0.84)
    rgh_rgba = np.stack([rough, rough, rough, np.ones_like(rough)], axis=-1).astype(np.float32)
    img_rgh = bpy.data.images.new("Paladin_Roughness_HQ", width=dw, height=dh, alpha=True)
    img_rgh.colorspace_settings.name = "Non-Color"
    img_rgh.pixels.foreach_set(rgh_rgba.ravel())
    img_rgh.pack()

    # 3. Metallic map: steel/gold plates (0.80), chainmail (0.52), leather (0.06)
    met = np.clip(m_ds * 0.80 + c_ds * 0.52 + l_ds * 0.06, 0.04, 0.86)
    met_rgba = np.stack([met, met, met, np.ones_like(met)], axis=-1).astype(np.float32)
    img_met = bpy.data.images.new("Paladin_Metallic_HQ", width=dw, height=dh, alpha=True)
    img_met.colorspace_settings.name = "Non-Color"
    img_met.pixels.foreach_set(met_rgba.ravel())
    img_met.pack()

    tex_rgh = nt.nodes.new("ShaderNodeTexImage")
    tex_rgh.image = img_rgh
    nt.links.new(tex_rgh.outputs["Color"], bsdf.inputs["Roughness"])

    tex_met = nt.nodes.new("ShaderNodeTexImage")
    tex_met.image = img_met
    nt.links.new(tex_met.outputs["Color"], bsdf.inputs["Metallic"])
    print(f"Enhanced Paladin_MAT PBR: Albedo {w}x{h} + Roughness/Metallic {dw}x{dh} packed")


def main() -> None:
    clear_scene()
    col_fighter = get_or_create_collection("FighterRig")
    col_studio = get_or_create_collection("ProofStudio")

    bpy.ops.import_scene.fbx(filepath=IMPORT_FBX)

    armature = None
    meshes: list[bpy.types.Object] = []
    for obj in list(bpy.context.scene.objects):
        # Move imported objects into FighterRig collection
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        col_fighter.objects.link(obj)
        if obj.type == "ARMATURE":
            armature = obj
        elif obj.type == "MESH":
            meshes.append(obj)

    if not armature:
        raise RuntimeError("No Armature found in knight_base.fbx")

    # 1. Normalize scale to exact 1.80m standing height, facing +X, soles at Z = 0.00
    min_v, max_v = compute_world_bbox(meshes)
    cur_h = max(0.01, max_v.z - min_v.z)
    scale_mult = TARGET_HEIGHT / cur_h
    armature.scale = Vector((armature.scale.x * scale_mult, armature.scale.y * scale_mult, armature.scale.z * scale_mult))
    # Rotate +90° around Z so Mixamo -Y forward becomes Blender +X forward
    armature.rotation_euler = Euler((armature.rotation_euler.x, armature.rotation_euler.y, armature.rotation_euler.z + math.pi * 0.5), "XYZ")
    bpy.context.view_layer.update()

    # Re-center X/Y and seat feet strictly on Z = 0.00
    min_v2, max_v2 = compute_world_bbox(meshes)
    cx = (min_v2.x + max_v2.x) * 0.5
    cy = (min_v2.y + max_v2.y) * 0.5
    armature.location = Vector((armature.location.x - cx, armature.location.y - cy, armature.location.z - min_v2.z))
    bpy.context.view_layer.update()

    # Pack all imported textures into .blend, then upgrade Paladin_MAT PBR maps in-place
    bpy.ops.file.pack_all()
    enhance_paladin_pbr()

    # 2. Create weapon attachment sockets & bake all 12 in-place Mixamo mocap NLA clips
    sock_r, sock_l = create_weapon_sockets(armature, col_fighter)
    baked_clips = load_and_bake_mocap_clips(armature)

    # Save master scene in clean rest pose
    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved master scene: {BLEND_OUT}")

    if EXPORT_GLB:
        reset_pose(armature)
        os.makedirs(os.path.dirname(FIGHTER_GLB), exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        for obj in col_fighter.objects:
            obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=FIGHTER_GLB,
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_apply=False,  # Preserve Armature skinning!
            export_texcoords=True,
            export_normals=True,
            export_materials="EXPORT",
            export_skins=True,
            export_animations=True,
            export_nla_strips=True,
            export_lights=False,
            export_cameras=False,
        )

        # Print exact metrics
        total_tris = 0
        mat_names = set()
        for obj in col_fighter.objects:
            if obj.type == "MESH":
                obj.data.calc_loop_triangles()
                total_tris += len(obj.data.loop_triangles)
                for m in obj.data.materials:
                    if m:
                        mat_names.add(m.name)
        bmin, bmax = compute_world_bbox(meshes)
        size_b = os.path.getsize(FIGHTER_GLB)
        print("=== FIGHTER GLB METRICS (WITH MOCAP) ===")
        print(f"Path: {FIGHTER_GLB}")
        print(f"File size: {size_b} bytes ({size_b / 1024:.1f} KB / {size_b / (1024 * 1024):.2f} MB)")
        print(f"Triangles: {total_tris}")
        print(f"Bones: {len(armature.data.bones)}")
        print(f"Sockets: {[sock_r.name, sock_l.name]}")
        print(f"Materials ({len(mat_names)}): {sorted(mat_names)}")
        print(f"Animations ({len(baked_clips)}): " + ", ".join(f"{n} ({d:.2f}s)" for n, d in baked_clips))
        print(f"Blender BBox: X[{bmin.x:.2f}, {bmax.x:.2f}] Y[{bmin.y:.2f}, {bmax.y:.2f}] Z[{bmin.z:.2f}, {bmax.z:.2f}] (height={bmax.z - bmin.z:.2f}m)")

    if not SKIP_RENDERS:
        os.makedirs(RENDER_DIR, exist_ok=True)
        setup_daylight_studio(col_studio)
        apply_combat_ready_pose(armature)

        def set_team_color(rgba):
            for m in bpy.data.materials:
                if m.name == "team_accent" or m.name.startswith("team_accent."):
                    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = rgba

        # Proof 1: P1 Royal Cobalt + sword_shield.glb
        before_objs = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=SWORD_SHIELD_GLB)
        ss_objs = [o for o in bpy.data.objects if o not in before_objs]
        for o in ss_objs:
            if o.name.startswith("mesh_sword"):
                o.parent = sock_r
                o.matrix_parent_inverse = Matrix.Identity(4)
                o.location = (0.0, 0.0, 0.0)
                o.rotation_euler = (0.0, 0.0, 0.0)
                o.scale = (100.0, 100.0, 100.0)  # compensate Armature 0.01 scale
            elif o.name.startswith("mesh_shield"):
                o.parent = sock_l
                o.matrix_parent_inverse = Matrix.Identity(4)
                o.location = (0.0, 0.0, 0.0)
                o.rotation_euler = (0.0, 0.0, 0.0)
                o.scale = (100.0, 100.0, 100.0)
        set_team_color((0.012, 0.25, 0.56, 1.0))  # Royal Cobalt #0284c7
        out1 = os.path.join(RENDER_DIR, "fighter_p1_cobalt_weapons.png")
        bpy.context.scene.render.filepath = out1
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out1}")

        for o in ss_objs:
            bpy.data.objects.remove(o, do_unlink=True)

        # Proof 2: P2 Burnt Amber + war_hammer.glb
        before_objs = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=WAR_HAMMER_GLB)
        wh_objs = [o for o in bpy.data.objects if o not in before_objs]
        for o in wh_objs:
            if o.name.startswith("mesh_war_hammer"):
                o.parent = sock_r
                o.matrix_parent_inverse = Matrix.Identity(4)
                o.location = (0.0, 0.0, 0.0)
                o.rotation_euler = (0.0, 0.0, 0.0)
                o.scale = (100.0, 100.0, 100.0)
        set_team_color((0.68, 0.24, 0.02, 1.0))  # Burnt Amber #d97706
        out2 = os.path.join(RENDER_DIR, "fighter_p2_amber_hammer.png")
        bpy.context.scene.render.filepath = out2
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out2}")


if __name__ == "__main__":
    main()
