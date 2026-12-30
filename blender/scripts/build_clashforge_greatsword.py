"""
Clashforge — Oversized Claymore / Greatsword (great_sword.glb)
Builds mesh_great_sword (~1.60m total length) with 1024x1024 packed PBR maps
(brushed forged steel, pebbled dark leather two-hand grip, aged bronze/iron
crossguard & pommel, swappable team_accent slot), exports great_sword.glb,
and renders two 1600x900 proof PNGs:
  - blender/renders/weapons_great_sword_hero.png (next to 1-hand sword for scale)
  - blender/renders/fighter_p2_amber_greatsword.png (mounted on Paladin in hm_idle)

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/clashforge/blender/scripts/build_clashforge_greatsword.py -- --export-glb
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
BLEND_OUT = os.path.join(REPO_ROOT, "blender", "great_sword_master.blend")
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
GREAT_SWORD_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "great_sword.glb")
SWORD_SHIELD_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "sword_shield.glb")
FIGHTER_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "fighter.glb")

EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv


# ---------------------------------------------------------------------------
# Procedural Tileable 1024x1024 PBR Textures
# ---------------------------------------------------------------------------
def _tileable_fbm(size: int, octaves: int, seed: int, freq_x: int = 4, freq_y: int = 4) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    total_amp = 0.0
    for o in range(octaves):
        fx_n = freq_x * (2 ** o)
        fy_n = freq_y * (2 ** o)
        grid = rng.random((fy_n, fx_n), dtype=np.float32)
        cx = np.linspace(0, fx_n, size, endpoint=False, dtype=np.float32)
        cy = np.linspace(0, fy_n, size, endpoint=False, dtype=np.float32)
        x0 = np.floor(cx).astype(np.int32) % fx_n
        x1 = (x0 + 1) % fx_n
        y0 = np.floor(cy).astype(np.int32) % fy_n
        y1 = (y0 + 1) % fy_n
        tx = cx - np.floor(cx)
        ty = cy - np.floor(cy)
        tx = tx * tx * (3.0 - 2.0 * tx)
        ty = ty * ty * (3.0 - 2.0 * ty)

        c00 = grid[y0[:, None], x0[None, :]]
        c10 = grid[y0[:, None], x1[None, :]]
        c01 = grid[y1[:, None], x0[None, :]]
        c11 = grid[y1[:, None], x1[None, :]]
        top = c00 * (1.0 - tx[None, :]) + c10 * tx[None, :]
        bot = c01 * (1.0 - tx[None, :]) + c11 * tx[None, :]
        val = top * (1.0 - ty[:, None]) + bot * ty[:, None]
        acc += val * amp
        total_amp += amp
        amp *= 0.5
    return acc / max(total_amp, 1e-6)


def _height_to_normal(height: np.ndarray, strength: float) -> np.ndarray:
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * strength
    nz = np.ones_like(height, dtype=np.float32)
    nx = -dx
    ny = -dy
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    return np.stack([
        (nx * inv_len) * 0.5 + 0.5,
        (ny * inv_len) * 0.5 + 0.5,
        (nz * inv_len) * 0.5 + 0.5,
        np.ones_like(height, dtype=np.float32),
    ], axis=-1)


def _pack_rgba(name: str, rgba: np.ndarray, colorspace: str = "sRGB") -> bpy.types.Image:
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.pack()
    return img


def make_pbr_material(
    name: str,
    low_rgb: tuple[float, float, float],
    hi_rgb: tuple[float, float, float],
    metallic: float,
    rough_min: float,
    rough_max: float,
    seed: int,
    freq_x: int = 4,
    freq_y: int = 4,
    normal_strength: float = 0.4,
    size: int = 1024,
    scratch_strength: float = 0.0,
) -> bpy.types.Material:
    n_main = _tileable_fbm(size, octaves=5, seed=seed, freq_x=freq_x, freq_y=freq_y)
    n_fine = _tileable_fbm(size, octaves=4, seed=seed + 51, freq_x=freq_x * 2, freq_y=freq_y * 2)
    blend = np.clip(n_main * 0.65 + n_fine * 0.35, 0.0, 1.0)

    if scratch_strength > 0.0:
        sc = _tileable_fbm(size, octaves=3, seed=seed + 131, freq_x=freq_x * 3, freq_y=max(2, freq_y))
        scratch_mask = np.clip((sc - 0.68) * 3.5, 0.0, 1.0) * scratch_strength
        blend = np.clip(blend + scratch_mask * 0.25, 0.0, 1.0)

    ao = np.clip(0.86 + blend * 0.14, 0.82, 1.0)
    r = (low_rgb[0] * (1.0 - blend) + hi_rgb[0] * blend) * ao
    g = (low_rgb[1] * (1.0 - blend) + hi_rgb[1] * blend) * ao
    b = (low_rgb[2] * (1.0 - blend) + hi_rgb[2] * blend) * ao
    alb = np.stack([r, g, b, np.ones_like(r)], axis=-1)

    rough = rough_min + (rough_max - rough_min) * (1.0 - blend * 0.72)
    rgh = np.stack([rough, rough, rough, np.ones_like(rough)], axis=-1)
    nrm = _height_to_normal(blend, strength=3.6)

    img_a = _pack_rgba(f"{name}_albedo", alb, "sRGB")
    img_r = _pack_rgba(f"{name}_roughness", rgh, "Non-Color")
    img_n = _pack_rgba(f"{name}_normal", nrm, "Non-Color")

    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    ta = nt.nodes.new("ShaderNodeTexImage")
    ta.image = img_a
    nt.links.new(ta.outputs["Color"], bsdf.inputs["Base Color"])

    tr = nt.nodes.new("ShaderNodeTexImage")
    tr.image = img_r
    nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = img_n
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = normal_strength
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def build_materials() -> dict[str, bpy.types.Material]:
    mats: dict[str, bpy.types.Material] = {}
    mats["steel"] = make_pbr_material(
        "mat_forged_steel",
        low_rgb=(0.50, 0.53, 0.58),
        hi_rgb=(0.82, 0.85, 0.90),
        metallic=0.90,
        rough_min=0.18,
        rough_max=0.34,
        seed=211,
        freq_x=18,
        freq_y=3,
        normal_strength=0.32,
        scratch_strength=0.82,
    )
    mats["iron"] = make_pbr_material(
        "mat_dark_iron",
        low_rgb=(0.06, 0.065, 0.075),
        hi_rgb=(0.16, 0.17, 0.19),
        metallic=0.84,
        rough_min=0.36,
        rough_max=0.54,
        seed=222,
        freq_x=6,
        freq_y=6,
        normal_strength=0.50,
    )
    mats["bronze"] = make_pbr_material(
        "mat_aged_bronze",
        low_rgb=(0.34, 0.23, 0.09),
        hi_rgb=(0.68, 0.48, 0.20),
        metallic=0.84,
        rough_min=0.26,
        rough_max=0.44,
        seed=233,
        freq_x=5,
        freq_y=5,
        normal_strength=0.35,
    )
    mats["leather"] = make_pbr_material(
        "mat_worn_leather",
        low_rgb=(0.055, 0.032, 0.020),
        hi_rgb=(0.145, 0.090, 0.055),
        metallic=0.02,
        rough_min=0.66,
        rough_max=0.88,
        seed=244,
        freq_x=9,
        freq_y=9,
        normal_strength=0.58,
    )
    mat_team = bpy.data.materials.new("team_accent")
    bsdf = mat_team.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.68, 0.24, 0.02, 1.0)  # Burnt Amber preview
    bsdf.inputs["Metallic"].default_value = 0.28
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["team_accent"] = mat_team
    return mats


# ---------------------------------------------------------------------------
# BMesh Helpers
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def apply_box_uv(bm: bmesh.types.BMesh, scale: float = 1.8) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay and ax >= az:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def _merge(bm: bmesh.types.BMesh, tmp: bmesh.types.BMesh, mat_idx: int) -> None:
    vmap = {v: bm.verts.new(v.co) for v in tmp.verts}
    for f in tmp.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.material_index = mat_idx
    tmp.free()


def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.005,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=Vector(size), verts=tmp.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            tmp, geom=list(tmp.edges), offset=bevel, segments=2, affect="EDGES", clamp_overlap=True
        )
    xform = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
    _merge(bm, tmp, mat_idx)


def add_cylinder(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    r_bot: float,
    r_top: float,
    height: float,
    mat_idx: int,
    segments: int = 16,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale_vec: tuple[float, float, float] = (1.0, 1.0, 1.0),
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cone(
        tmp, cap_ends=True, cap_tris=False, segments=segments, radius1=r_bot, radius2=r_top, depth=height
    )
    bmesh.ops.scale(tmp, vec=Vector(scale_vec), verts=tmp.verts)
    xform = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
    _merge(bm, tmp, mat_idx)


def build_great_sword(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    """
    Oversized Claymore / Greatsword (~1.60m total length):
    - Origin (0,0,0) = upper right-hand grip position on the two-handed leather handle
    - +Z in Blender (+Y in glTF/Three.js after export_yup=True) runs straight up the blade to the tip
    - Total span: Z = -0.34m (pommel cap) to +1.26m (blade tip) => 1.60m
    """
    mat_list = [mats["steel"], mats["iron"], mats["bronze"], mats["leather"], mats["team_accent"]]
    M_STEEL, M_IRON, M_BRONZE, M_LEATHER, M_TEAM = 0, 1, 2, 3, 4

    bm = bmesh.new()

    # 1. Broad double-edged beveled blade with deep central fuller groove (z = +0.10 to +1.26m)
    stations = [
        (0.10, 0.062, 0.0155, 0.0110),  # wide ricasso base
        (0.18, 0.056, 0.0145, 0.0080),
        (0.42, 0.052, 0.0135, 0.0072),
        (0.76, 0.046, 0.0118, 0.0068),
        (1.02, 0.036, 0.0095, 0.0078),
        (1.14, 0.024, 0.0070, 0.0070),
    ]
    rings = []
    for z, hw, ry, fy in stations:
        pts = [
            (hw, 0.0, z),
            (hw * 0.36, ry, z),
            (0.0, fy, z),
            (-hw * 0.36, ry, z),
            (-hw, 0.0, z),
            (-hw * 0.36, -ry, z),
            (0.0, -fy, z),
            (hw * 0.36, -ry, z),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(8):
            kn = (k + 1) % 8
            f = bm.faces.new([r0[k], r0[kn], r1[kn], r1[k]])
            f.material_index = M_STEEL

    # Tapered crisp point tip at z = +1.26m
    tip = bm.verts.new((0.0, 0.0, 1.26))
    last_r = rings[-1]
    for k in range(8):
        kn = (k + 1) % 8
        f = bm.faces.new([last_r[k], last_r[kn], tip])
        f.material_index = M_STEEL
    f_base = bm.faces.new(list(reversed(rings[0])))
    f_base.material_index = M_STEEL

    # Slight ricasso collar wrapping blade base above guard
    add_box(bm, (0.0, 0.0, 0.132), (0.118, 0.036, 0.056), M_IRON, bevel=0.005)
    add_box(bm, (0.0, 0.0, 0.132), (0.072, 0.041, 0.026), M_BRONZE, bevel=0.003)

    # 2. Wide sculpted crossguard quillons (~0.42m tip-to-tip) with team_accent inlay plate
    add_box(bm, (0.0, 0.0, 0.088), (0.115, 0.046, 0.042), M_IRON, bevel=0.006)
    add_box(bm, (0.132, 0.0, 0.098), (0.165, 0.030, 0.028), M_IRON, rot_euler=(0.0, -0.14, 0.0), bevel=0.004)
    add_box(bm, (-0.132, 0.0, 0.098), (0.165, 0.030, 0.028), M_IRON, rot_euler=(0.0, 0.14, 0.0), bevel=0.004)
    # Flared bronze quatrefoil-style quillon caps
    add_box(bm, (0.214, 0.0, 0.115), (0.038, 0.036, 0.042), M_BRONZE, rot_euler=(0.0, -0.22, 0.0), bevel=0.005)
    add_box(bm, (-0.214, 0.0, 0.115), (0.038, 0.036, 0.042), M_BRONZE, rot_euler=(0.0, 0.22, 0.0), bevel=0.005)
    # Central team_accent heraldic inlay plate on both sides of crossguard
    add_box(bm, (0.0, 0.026, 0.088), (0.068, 0.008, 0.024), M_TEAM, bevel=0.002)
    add_box(bm, (0.0, -0.026, 0.088), (0.068, 0.008, 0.024), M_TEAM, bevel=0.002)

    # 3. Long two-handed ribbed leather grip (z = -0.26 to +0.08m => 0.34m handle)
    add_cylinder(bm, (0.0, 0.0, -0.09), 0.021, 0.023, 0.34, M_LEATHER, segments=14, scale_vec=(1.15, 0.90, 1.0))
    for gz in (-0.22, -0.17, -0.12, -0.04, 0.01, 0.05):
        add_cylinder(bm, (0.0, 0.0, gz), 0.0248, 0.0248, 0.011, M_LEATHER, segments=14, scale_vec=(1.15, 0.90, 1.0))
    # Central bronze spacer ring dividing upper (right hand) & lower (left hand) grip zones
    add_cylinder(bm, (0.0, 0.0, -0.082), 0.027, 0.027, 0.024, M_BRONZE, segments=14, scale_vec=(1.15, 0.90, 1.0))
    add_cylinder(bm, (0.0, 0.0, 0.062), 0.026, 0.028, 0.018, M_BRONZE, segments=14, scale_vec=(1.15, 0.90, 1.0))
    add_cylinder(bm, (0.0, 0.0, -0.252), 0.027, 0.024, 0.020, M_BRONZE, segments=14, scale_vec=(1.15, 0.90, 1.0))

    # 4. Heavy faceted steel pommel with bronze cap & team_accent medallion (z = -0.295m)
    add_cylinder(bm, (0.0, 0.0, -0.295), 0.044, 0.044, 0.036, M_STEEL, segments=12, rot_euler=(math.pi * 0.5, 0.0, 0.0))
    add_cylinder(bm, (0.0, 0.0, -0.295), 0.026, 0.026, 0.042, M_TEAM, segments=12, rot_euler=(math.pi * 0.5, 0.0, 0.0))
    add_cylinder(bm, (0.0, 0.0, -0.338), 0.011, 0.019, 0.024, M_BRONZE, segments=10)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=1.8)
    mesh = bpy.data.meshes.new("mesh_great_sword")
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new("mesh_great_sword", mesh)
    col.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Proof Studio & Renders (1600x900 Daylight)
# ---------------------------------------------------------------------------
def setup_daylight_studio(studio_col: bpy.types.Collection) -> bpy.types.Object:
    scene = bpy.context.scene
    world = bpy.data.worlds.new("GreatSwordDaylightWorld")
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
    sun_o.rotation_euler = Euler((math.radians(48), math.radians(15), math.radians(-38)), "XYZ")
    studio_col.objects.link(sun_o)

    rim_d = bpy.data.lights.new("Sun_Rim", type="SUN")
    rim_d.energy = 1.4
    rim_d.color = (0.76, 0.88, 1.0)
    rim_o = bpy.data.objects.new("Sun_Rim", rim_d)
    rim_o.rotation_euler = Euler((math.radians(42), math.radians(-20), math.radians(140)), "XYZ")
    studio_col.objects.link(rim_o)

    mat_fl = bpy.data.materials.new("mat_studio_floor")
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.55, 0.47, 0.36, 1.0)
    mat_fl.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.88
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=5.0, radius2=5.0, depth=0.10)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((0.0, 0.0, -0.05))), verts=bm.verts)
    fl_mesh = bpy.data.meshes.new("studio_floor")
    bm.to_mesh(fl_mesh)
    bm.free()
    fl_mesh.materials.append(mat_fl)
    fl_obj = bpy.data.objects.new("studio_floor", fl_mesh)
    studio_col.objects.link(fl_obj)

    cam_d = bpy.data.cameras.new("Cam_GreatSword")
    cam_d.lens = 38.0
    cam_o = bpy.data.objects.new("Cam_GreatSword", cam_d)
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


def aim_cam(cam: bpy.types.Object, loc: tuple[float, float, float], target: tuple[float, float, float]) -> None:
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def main() -> None:
    clear_scene()
    col_gs = get_or_create_collection("Weapon_GreatSword")
    col_studio = get_or_create_collection("ProofStudio")

    mats = build_materials()
    gs = build_great_sword(mats, col_gs)

    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved master scene: {BLEND_OUT}")

    if EXPORT_GLB:
        os.makedirs(os.path.dirname(GREAT_SWORD_GLB), exist_ok=True)
        gs.location = (0.0, 0.0, 0.0)
        gs.rotation_euler = (0.0, 0.0, 0.0)
        bpy.ops.object.select_all(action="DESELECT")
        gs.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=GREAT_SWORD_GLB,
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_materials="EXPORT",
            export_lights=False,
            export_cameras=False,
        )
        gs.data.calc_loop_triangles()
        tris = len(gs.data.loop_triangles)
        size_b = os.path.getsize(GREAT_SWORD_GLB)
        print("=== GREAT_SWORD GLB METRICS ===")
        print(f"Path: {GREAT_SWORD_GLB}")
        print(f"File size: {size_b} bytes ({size_b / 1024:.1f} KB / {size_b / (1024 * 1024):.2f} MB)")
        print(f"Meshes (1): {[gs.name]}")
        print(f"Triangles: {tris}")
        print(f"Materials ({len(mats)}): {sorted(m.name for m in mats.values())}")

    if not SKIP_RENDERS:
        os.makedirs(RENDER_DIR, exist_ok=True)
        cam = setup_daylight_studio(col_studio)

        # Proof 1: Side-by-side next to 1-hand sword for clear scale contrast
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=SWORD_SHIELD_GLB)
        imported_ss = [o for o in bpy.data.objects if o not in before]
        one_hand = next((o for o in imported_ss if o.name.startswith("mesh_sword")), None)
        for o in imported_ss:
            if o != one_hand:
                o.hide_render = True
        if one_hand:
            one_hand.location = (-0.34, 0.0, 0.16)
            one_hand.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        gs.location = (0.30, 0.0, 0.35)
        gs.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        aim_cam(cam, (0.0, -2.95, 0.95), (0.0, 0.0, 0.78))
        out1 = os.path.join(RENDER_DIR, "weapons_great_sword_hero.png")
        bpy.context.scene.render.filepath = out1
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out1}")

        for o in imported_ss:
            bpy.data.objects.remove(o, do_unlink=True)

        # Proof 2: Mounted two-handed on Paladin in hm_idle pose
        before_f = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=FIGHTER_GLB)
        new_f = [o for o in bpy.data.objects if o not in before_f]
        arm = next((o for o in new_f if o.type == "ARMATURE"), None)
        if arm and arm.animation_data:
            hm_act = bpy.data.actions.get("hm_idle")
            if hm_act:
                arm.animation_data.action = hm_act
                bpy.context.scene.frame_set(12)
                bpy.context.view_layer.update()
            pb = arm.pose.bones
            b_r = pb.get("mixamorig:RightHand")
            b_l = pb.get("mixamorig:LeftHand")
            if b_r and b_l:
                p_r = arm.matrix_world @ b_r.head
                p_l = arm.matrix_world @ b_l.head
                blade_dir = (p_r - p_l).normalized()
                fwd_ref = Vector((1.0, 0.0, 0.0))
                right_v = blade_dir.cross(fwd_ref)
                if right_v.length < 1e-4:
                    right_v = Vector((0.0, 1.0, 0.0))
                right_v.normalize()
                fwd_v = right_v.cross(blade_dir).normalized()
                rot_mat = Matrix((
                    (right_v.x, fwd_v.x, blade_dir.x, 0.0),
                    (right_v.y, fwd_v.y, blade_dir.y, 0.0),
                    (right_v.z, fwd_v.z, blade_dir.z, 0.0),
                    (0.0, 0.0, 0.0, 1.0),
                ))
                gs.matrix_world = Matrix.Translation(p_r) @ rot_mat

        aim_cam(cam, (3.10, -2.55, 1.42), (0.05, 0.0, 0.98))
        out2 = os.path.join(RENDER_DIR, "fighter_p2_amber_greatsword.png")
        bpy.context.scene.render.filepath = out2
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out2}")


if __name__ == "__main__":
    main()
