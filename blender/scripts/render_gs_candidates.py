import math
import os
import shutil
import bpy
import numpy as np
from mathutils import Vector, Euler

FONT_5X7 = {
    "A": ["01110","10001","10001","11111","10001","10001","10001"],
    "B": ["11110","10001","10001","11110","10001","10001","11110"],
    "C": ["01110","10001","10000","10000","10000","10001","01110"],
    "D": ["11110","10001","10001","10001","10001","10001","11110"],
    "E": ["11111","10000","10000","11110","10000","10000","11111"],
    "F": ["11111","10000","10000","11110","10000","10000","10000"],
    "G": ["01110","10001","10000","10111","10001","10001","01110"],
    "H": ["10001","10001","10001","11111","10001","10001","10001"],
    "I": ["01110","00100","00100","00100","00100","00100","01110"],
    "J": ["00111","00010","00010","00010","10010","10010","01100"],
    "K": ["10001","10010","10100","11000","10100","10010","10001"],
    "L": ["10000","10000","10000","10000","10000","10000","11111"],
    "M": ["10001","11011","10101","10101","10001","10001","10001"],
    "N": ["10001","11001","10101","10011","10001","10001","10001"],
    "O": ["01110","10001","10001","10001","10001","10001","01110"],
    "P": ["11110","10001","10001","11110","10000","10000","10000"],
    "Q": ["01110","10001","10001","10001","10101","10010","01101"],
    "R": ["11110","10001","10001","11110","10100","10010","10001"],
    "S": ["01111","10000","10000","01110","00001","00001","11110"],
    "T": ["11111","00100","00100","00100","00100","00100","00100"],
    "U": ["10001","10001","10001","10001","10001","10001","01110"],
    "V": ["10001","10001","10001","10001","10001","01010","00100"],
    "W": ["10001","10001","10001","10101","10101","11011","10001"],
    "X": ["10001","10001","01010","00100","01010","10001","10001"],
    "Y": ["10001","10001","01010","00100","00100","00100","00100"],
    "Z": ["11111","00001","00010","00100","01000","10000","11111"],
    "0": ["01110","10001","10011","10101","11001","10001","01110"],
    "1": ["00100","01100","00100","00100","00100","00100","01110"],
    "2": ["01110","10001","00001","00110","01000","10000","11111"],
    "3": ["11110","00001","00001","01110","00001","00001","11110"],
    "4": ["00010","00110","01010","10010","11111","00010","00010"],
    "5": ["11111","10000","11110","00001","00001","10001","01110"],
    "6": ["01110","10000","11110","10001","10001","10001","01110"],
    "7": ["11111","00001","00010","00100","01000","01000","01000"],
    "8": ["01110","10001","10001","01110","10001","10001","01110"],
    "9": ["01110","10001","10001","01111","00001","00001","01110"],
    " ": ["00000","00000","00000","00000","00000","00000","00000"],
    ".": ["00000","00000","00000","00000","00000","01100","01100"],
    "|": ["00100","00100","00100","00100","00100","00100","00100"],
    "/": ["00001","00010","00010","00100","01000","01000","10000"],
    "(": ["00010","00100","01000","01000","01000","00100","00010"],
    ")": ["01000","00100","00010","00010","00010","00100","01000"],
    "-": ["00000","00000","00000","11111","00000","00000","00000"],
    "_": ["00000","00000","00000","00000","00000","00000","11111"],
}

from pathlib import Path

REPO = str(Path(__file__).resolve().parents[2])
MASTER_BLEND = os.path.join(REPO, "blender/fighter_master.blend")
GS_GLB = os.path.join(REPO, "apps/web/public/models/great_sword.glb")
ANIMS_DIR = os.path.join(REPO, "blender/imports/anims_hm")
RENDERS_DIR = os.path.join(REPO, "blender/renders")
TMP_DIR = os.path.join(RENDERS_DIR, "_tmp_gs_tiles")

TILE_SIZE = 640
FPS = 30.0

GROUPS = {
    "gs_candidates_idles.png": [
        ("great sword idle.fbx", [0.50]),
        ("great sword idle (2).fbx", [0.50]),
        ("great sword idle (3).fbx", [0.50]),
        ("great sword idle (4).fbx", [0.50]),
        ("great sword idle (5).fbx", [0.50]),
    ],
    "gs_candidates_blocks.png": [
        ("great sword blocking.fbx", [0.50]),
        ("great sword blocking (2).fbx", [0.50]),
        ("great sword blocking (3).fbx", [0.50]),
    ],
    "gs_candidates_attacks.png": [
        ("great sword slash.fbx", [0.45]),
        ("great sword slash (2).fbx", [0.45]),
        ("great sword slash (3).fbx", [0.45]),
        ("great sword slash (4).fbx", [0.45]),
        ("great sword slash (5).fbx", [0.45]),
        ("great sword attack.fbx", [0.45]),
        ("great sword high spin attack.fbx", [0.45]),
    ],
    "gs_candidates_walk.png": [
        ("great sword walk.fbx", [0.25, 0.75]),
        ("great sword walk (2).fbx", [0.25, 0.75]),
    ],
}


def setup_scene_lighting_and_camera():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 10
    scene.cycles.use_denoising = True
    scene.render.resolution_x = TILE_SIZE
    scene.render.resolution_y = TILE_SIZE
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"

    # Clean daylight world
    world = bpy.data.worlds.new("GS_Candidate_World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.78, 0.85, 0.91, 1.0)
        bg.inputs[1].default_value = 1.2

    # Remove existing cameras/lights
    for obj in list(bpy.data.objects):
        if obj.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(obj, do_unlink=True)

    # Ground plane
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.name = "_temp_ground"
    mat_g = bpy.data.materials.new("GS_Ground")
    mat_g.use_nodes = True
    bsdf = mat_g.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.76, 0.70, 0.60, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    ground.data.materials.append(mat_g)

    # Sun key light
    bpy.ops.object.light_add(type="SUN", location=(4.0, -4.0, 6.0))
    sun = bpy.context.active_object
    sun.data.energy = 3.2
    sun.rotation_euler = (math.radians(48), math.radians(12), math.radians(38))

    # Soft fill light
    bpy.ops.object.light_add(type="AREA", location=(-3.5, -2.5, 3.0))
    fill = bpy.context.active_object
    fill.data.energy = 90.0
    fill.data.size = 3.0
    direction = Vector((0.0, 0.0, 1.0)) - fill.location
    fill.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # 3/4 front-right camera at knight waist/chest height (knight faces Blender +X)
    bpy.ops.object.camera_add(location=(2.85, -2.35, 1.25))
    cam = bpy.context.active_object
    cam.name = "_temp_cam"
    cam.data.lens = 38.0
    target = Vector((0.0, 0.0, 1.02))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam


def find_main_armature():
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            return obj
    raise RuntimeError("No armature found in fighter_master.blend")


def attach_great_sword(armature):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=GS_GLB)
    new_objs = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new_objs if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("No mesh found in great_sword.glb")

    sword = None
    for m in meshes:
        if "great_sword" in m.name.lower():
            sword = m
            break
    if sword is None:
        sword = meshes[0]

    # Attach directly to socket_weapon_r if present, else mixamorig:RightHand
    socket = bpy.data.objects.get("socket_weapon_r")
    if socket is not None:
        sword.parent = socket
        sword.matrix_parent_inverse.identity()
        sword.location = (0.0, 0.0, 0.0)
        sword.rotation_euler = Euler((0.0, 0.0, -math.pi * 0.5), "XYZ")
    else:
        sword.parent = armature
        sword.parent_type = "BONE"
        sword.parent_bone = "mixamorig:RightHand"
        sword.matrix_parent_inverse.identity()
        sword.location = (0.0, 0.0, 0.0)
        sword.rotation_euler = Euler((0.0, 0.0, -math.pi * 0.5), "XYZ")

    # Compensate bone/armature scale so sword stays ~1.0 world meter scale
    world_scale = sword.parent.matrix_world.to_scale() if sword.parent else Vector((1, 1, 1))
    sword.scale = (
        1.0 / world_scale.x if abs(world_scale.x) > 1e-6 else 1.0,
        1.0 / world_scale.y if abs(world_scale.y) > 1e-6 else 1.0,
        1.0 / world_scale.z if abs(world_scale.z) > 1e-6 else 1.0,
    )
    return sword


def import_action_for_fbx(fbx_path, armature):
    before_objs = set(bpy.data.objects)
    before_actions = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=fbx_path, automatic_bone_orientation=False)
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    new_actions = [a for a in bpy.data.actions if a not in before_actions]

    action = None
    if new_actions:
        action = new_actions[0]
    else:
        for o in new_objs:
            if o.type == "ARMATURE" and o.animation_data and o.animation_data.action:
                action = o.animation_data.action
                break

    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)

    if action is None:
        raise RuntimeError(f"No action imported from {fbx_path}")
    return action


def get_hip_world_z(armature):
    pb = armature.pose.bones.get("mixamorig:Hips")
    if pb is None:
        return 0.0
    return (armature.matrix_world @ pb.head).z


def draw_label_rgba(arr, text):
    # arr is (H, W, 4) float32 with row 0 at bottom (Blender image convention)
    h, w, _ = arr.shape
    bar_h = 34
    arr[h - bar_h : h, :, 0] = 0.08
    arr[h - bar_h : h, :, 1] = 0.09
    arr[h - bar_h : h, :, 2] = 0.11
    arr[h - bar_h : h, :, 3] = 1.0

    scale = 2
    x = 10
    top_y = h - 10
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        if x + 5 * scale >= w - 6:
            break
        for gy, row_str in enumerate(glyph):
            for gx, bit in enumerate(row_str):
                if bit == "1":
                    y0 = top_y - (gy + 1) * scale
                    y1 = top_y - gy * scale
                    x0 = x + gx * scale
                    x1 = x0 + scale
                    arr[y0:y1, x0:x1, 0] = 0.96
                    arr[y0:y1, x0:x1, 1] = 0.94
                    arr[y0:y1, x0:x1, 2] = 0.89
        x += 6 * scale
    return arr


def stitch_sheet(tile_infos, out_path):
    n = len(tile_infos)
    cols = min(n, 4 if n >= 4 else n)
    rows = math.ceil(n / cols)
    sw = cols * TILE_SIZE
    sh = rows * TILE_SIZE
    canvas = np.zeros((sh, sw, 4), dtype=np.float32)
    canvas[:, :, 0] = 0.07
    canvas[:, :, 1] = 0.08
    canvas[:, :, 2] = 0.09
    canvas[:, :, 3] = 1.0

    for idx, (tile_path, label) in enumerate(tile_infos):
        img = bpy.data.images.load(tile_path)
        px = np.array(img.pixels[:], dtype=np.float32).reshape((TILE_SIZE, TILE_SIZE, 4))
        bpy.data.images.remove(img)
        px = draw_label_rgba(px, label)

        r = idx // cols
        c = idx % cols
        y_top = sh - r * TILE_SIZE
        y_bot = y_top - TILE_SIZE
        x_l = c * TILE_SIZE
        x_r = x_l + TILE_SIZE
        canvas[y_bot:y_top, x_l:x_r, :] = px

    out_img = bpy.data.images.new(os.path.basename(out_path), width=sw, height=sh, alpha=True)
    out_img.pixels.foreach_set(canvas.ravel())
    out_img.filepath_raw = out_path
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)
    print(f"[SAVED] {out_path} ({os.path.getsize(out_path)} bytes)")


def main():
    os.makedirs(RENDERS_DIR, exist_ok=True)
    if os.path.exists(TMP_DIR):
        shutil.rmtree(TMP_DIR)
    os.makedirs(TMP_DIR, exist_ok=True)

    bpy.ops.wm.open_mainfile(filepath=MASTER_BLEND)
    setup_scene_lighting_and_camera()
    armature = find_main_armature()
    if armature.animation_data is None:
        armature.animation_data_create()
    # Clear active NLA so action drives pose directly
    armature.animation_data.use_nla = False
    attach_great_sword(armature)

    bpy.context.view_layer.update()
    rest_hip_z = get_hip_world_z(armature)
    print(f"[INFO] Rest mixamorig:Hips world Z = {rest_hip_z:.4f} m")

    summary_rows = []
    sheet_paths = []

    for sheet_name, entries in GROUPS.items():
        tile_infos = []
        for filename, fracs in entries:
            fbx_path = os.path.join(ANIMS_DIR, filename)
            if not os.path.exists(fbx_path):
                raise FileNotFoundError(f"Missing FBX: {fbx_path}")
            action = import_action_for_fbx(fbx_path, armature)
            armature.animation_data.action = action
            f_start, f_end = action.frame_range
            f_start_i = int(round(f_start))
            f_end_i = int(round(f_end))
            frame_count = max(1, f_end_i - f_start_i + 1)
            duration_s = (frame_count - 1) / FPS if frame_count > 1 else 0.0

            hip_deltas = []
            for frac in fracs:
                frame = int(round(f_start_i + (f_end_i - f_start_i) * frac))
                bpy.context.scene.frame_set(frame)
                bpy.context.view_layer.update()
                hip_z = get_hip_world_z(armature)
                delta = hip_z - rest_hip_z
                hip_deltas.append(delta)

                safe_name = filename.replace(" ", "_").replace("(", "").replace(")", "").replace(".fbx", "")
                tile_path = os.path.join(TMP_DIR, f"{sheet_name}_{safe_name}_f{frame}.png")
                bpy.context.scene.render.filepath = tile_path
                bpy.ops.render.render(write_still=True)

                label = f"{filename} | {frame}/{f_end_i} | {duration_s:.2f}s"
                tile_infos.append((tile_path, label))

            min_delta = min(hip_deltas)
            stance = "crouched" if min_delta < -0.10 else "upright"
            summary_rows.append((filename, frame_count, duration_s, min_delta, stance))

            armature.animation_data.action = None
            bpy.data.actions.remove(action, do_unlink=True)

        out_path = os.path.join(RENDERS_DIR, sheet_name)
        stitch_sheet(tile_infos, out_path)
        sheet_paths.append(out_path)

    # Confirm all 4 contact sheets exist and are non-empty before removing temp tiles
    all_ok = all(os.path.exists(p) and os.path.getsize(p) > 0 for p in sheet_paths)
    if all_ok:
        shutil.rmtree(TMP_DIR, ignore_errors=True)
        print("[CLEANUP] Deleted temporary tile directory.")

    print("\n=== SUMMARY TABLE ===")
    print("| Filename | Frames | Duration (s) | Min Hip ΔZ (m) | Stance |")
    print("| --- | ---: | ---: | ---: | --- |")
    for filename, frame_count, duration_s, min_delta, stance in summary_rows:
        print(f"| `{filename}` | {frame_count} | {duration_s:.2f} | {min_delta:+.3f} | {stance} |")


if __name__ == "__main__":
    main()
