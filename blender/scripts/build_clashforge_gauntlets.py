"""
Clashforge — Oversized Medieval Armored Boxing Gauntlets (iron_gauntlets.glb)
Builds two mirrored chunky medieval boxing-mitt gauntlets (mesh_gauntlet_r, mesh_gauntlet_l)
with 1024x1024 packed PBR maps + swappable team_accent slot, exports iron_gauntlets.glb,
and renders two 1600x900 proof PNGs:
  - blender/renders/weapons_iron_gauntlets_hero.png
  - blender/renders/fighter_p1_cobalt_gauntlets.png

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/clashforge/blender/scripts/build_clashforge_gauntlets.py -- --export-glb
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
BLEND_OUT = os.path.join(REPO_ROOT, "blender", "gauntlets_master.blend")
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
GAUNTLETS_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "iron_gauntlets.glb")
FIGHTER_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "fighter.glb")

EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv


# ---------------------------------------------------------------------------
# Procedural Tileable 1024x1024 PBR Textures (Matches sword_shield & war_hammer)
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
        low_rgb=(0.48, 0.51, 0.56),
        hi_rgb=(0.80, 0.83, 0.88),
        metallic=0.88,
        rough_min=0.20,
        rough_max=0.36,
        seed=111,
        freq_x=16,
        freq_y=4,
        normal_strength=0.34,
        scratch_strength=0.80,
    )
    mats["iron"] = make_pbr_material(
        "mat_dark_iron",
        low_rgb=(0.06, 0.065, 0.075),
        hi_rgb=(0.16, 0.17, 0.19),
        metallic=0.84,
        rough_min=0.36,
        rough_max=0.54,
        seed=122,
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
        seed=133,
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
        seed=144,
        freq_x=9,
        freq_y=9,
        normal_strength=0.58,
    )
    mat_team = bpy.data.materials.new("team_accent")
    bsdf = mat_team.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)  # Royal Cobalt default
    bsdf.inputs["Metallic"].default_value = 0.28
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["team_accent"] = mat_team
    return mats


# ---------------------------------------------------------------------------
# BMesh Builders
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def apply_box_uv(bm: bmesh.types.BMesh, scale: float = 2.4) -> None:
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
    bevel: float = 0.008,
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
    segments: int = 14,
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


def add_dome(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    mat_idx: int,
    scale_vec: tuple[float, float, float] = (1.0, 1.0, 1.0),
    segments: int = 12,
    rings: int = 8,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_uvsphere(tmp, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.scale(tmp, vec=Vector(scale_vec), verts=tmp.verts)
    bmesh.ops.transform(tmp, matrix=Matrix.Translation(Vector(center)), verts=tmp.verts)
    _merge(bm, tmp, mat_idx)


def build_gauntlet(
    name: str,
    side: int,  # +1 = right hand (thumb on -X), -1 = left hand (thumb on +X)
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> bpy.types.Object:
    """
    Oversized Medieval Armored Boxing Gauntlet:
    - Origin (0,0,0) = inner fist grip center
    - +Z = punch forward direction (knuckles at +Z, forearm vambrace cuff back toward -Z)
    - +Y = outer back-of-hand armor shell, -Y = inner palm
    - Total width ~0.26m (X), thickness ~0.22m (Y), length ~0.34m (Z: -0.18m to +0.16m)
    """
    mat_list = [mats["steel"], mats["iron"], mats["bronze"], mats["leather"], mats["team_accent"]]
    M_STEEL, M_IRON, M_BRONZE, M_LEATHER, M_TEAM = 0, 1, 2, 3, 4

    bm = bmesh.new()

    # 1. Bulky domed forged-steel boxing-mitt fist shell (~0.25m wide x 0.21m deep x 0.22m long)
    add_dome(bm, (0.0, 0.008, 0.035), 0.125, M_STEEL, scale_vec=(1.02, 0.84, 0.96), segments=14, rings=8)
    # Dark hammered iron inner palm reinforcement
    add_box(bm, (0.0, -0.055, 0.025), (0.19, 0.075, 0.15), M_IRON, bevel=0.016)

    # 2. Heavy articulated knuckle ridge bar + 4 blunt forged steel impact studs across front (+Z)
    add_box(bm, (0.0, 0.015, 0.132), (0.245, 0.115, 0.056), M_IRON, bevel=0.014)
    add_box(bm, (0.0, 0.022, 0.152), (0.225, 0.078, 0.036), M_BRONZE, bevel=0.008)
    for kx in (-0.078, -0.026, 0.026, 0.078):
        add_box(bm, (kx, 0.022, 0.168), (0.036, 0.044, 0.030), M_STEEL, bevel=0.006)
        add_dome(bm, (kx, 0.068, 0.135), 0.012, M_BRONZE, scale_vec=(1.0, 0.55, 1.0), segments=8, rings=4)

    # 3. Bold team_accent heraldic knuckle shield plate on back of hand (+Y)
    add_box(bm, (0.0, 0.106, 0.055), (0.165, 0.024, 0.105), M_TEAM, rot_euler=(-0.10, 0.0, 0.0), bevel=0.006)
    add_box(bm, (0.0, 0.100, 0.055), (0.185, 0.018, 0.122), M_BRONZE, rot_euler=(-0.10, 0.0, 0.0), bevel=0.005)

    # 4. Articulated thumb armor dome (mirrored by side)
    tx = -0.118 * side
    add_dome(bm, (tx, -0.020, 0.055), 0.058, M_STEEL, scale_vec=(0.82, 0.90, 1.18), segments=10, rings=6)
    add_box(bm, (tx - 0.012 * side, -0.015, 0.095), (0.045, 0.048, 0.035), M_BRONZE, bevel=0.006)

    # 5. Layered overlapping steel metacarpal / wrist plate lames (z = -0.03 to -0.18m)
    add_cylinder(bm, (0.0, 0.0, -0.055), 0.096, 0.110, 0.065, M_IRON, segments=14, scale_vec=(1.06, 0.88, 1.0))
    # Flared tapered steel forearm vambrace cuff
    add_cylinder(bm, (0.0, 0.0, -0.125), 0.118, 0.094, 0.115, M_STEEL, segments=14, scale_vec=(1.08, 0.92, 1.0))
    # Bold team_accent wrist cuff band + aged bronze cuff rim
    add_cylinder(bm, (0.0, 0.0, -0.108), 0.108, 0.102, 0.036, M_TEAM, segments=14, scale_vec=(1.10, 0.94, 1.0))
    add_cylinder(bm, (0.0, 0.0, -0.178), 0.124, 0.120, 0.022, M_BRONZE, segments=14, scale_vec=(1.10, 0.94, 1.0))

    # 6. Pebbled dark leather cuff straps + brass rivets around vambrace
    for sz in (-0.078, -0.146):
        add_cylinder(bm, (0.0, 0.0, sz), 0.116, 0.116, 0.022, M_LEATHER, segments=14, scale_vec=(1.08, 0.93, 1.0))
        add_box(bm, (0.0, -0.105, sz), (0.044, 0.018, 0.028), M_BRONZE, bevel=0.003)
    for ang_deg in (-55, -20, 20, 55, 130, -130):
        a = math.radians(ang_deg)
        rx = 0.128 * math.sin(a)
        ry = 0.108 * math.cos(a)
        add_dome(bm, (rx, ry, -0.175), 0.010, M_BRONZE, scale_vec=(1.0, 1.0, 0.65), segments=8, rings=4)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=2.4)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mat_list:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Proof Studio & Renders (1600x900 Daylight)
# ---------------------------------------------------------------------------
def setup_daylight_studio(studio_col: bpy.types.Collection) -> bpy.types.Object:
    scene = bpy.context.scene
    world = bpy.data.worlds.new("GauntletsDaylightWorld")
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

    cam_d = bpy.data.cameras.new("Cam_Gauntlets")
    cam_d.lens = 42.0
    cam_o = bpy.data.objects.new("Cam_Gauntlets", cam_d)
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
    col_g = get_or_create_collection("Weapon_IronGauntlets")
    col_studio = get_or_create_collection("ProofStudio")

    mats = build_materials()
    g_r = build_gauntlet("mesh_gauntlet_r", +1, mats, col_g)
    g_l = build_gauntlet("mesh_gauntlet_l", -1, mats, col_g)

    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved master scene: {BLEND_OUT}")

    if EXPORT_GLB:
        os.makedirs(os.path.dirname(GAUNTLETS_GLB), exist_ok=True)
        for o in (g_r, g_l):
            o.location = (0.0, 0.0, 0.0)
            o.rotation_euler = (0.0, 0.0, 0.0)
        bpy.ops.object.select_all(action="DESELECT")
        g_r.select_set(True)
        g_l.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=GAUNTLETS_GLB,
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
        tris = 0
        for o in (g_r, g_l):
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
        size_b = os.path.getsize(GAUNTLETS_GLB)
        print("=== IRON_GAUNTLETS GLB METRICS ===")
        print(f"Path: {GAUNTLETS_GLB}")
        print(f"File size: {size_b} bytes ({size_b / 1024:.1f} KB / {size_b / (1024 * 1024):.2f} MB)")
        print(f"Meshes (2): {[g_r.name, g_l.name]}")
        print(f"Triangles: {tris}")
        print(f"Materials ({len(mats)}): {sorted(m.name for m in mats.values())}")

    if not SKIP_RENDERS:
        os.makedirs(RENDER_DIR, exist_ok=True)
        cam = setup_daylight_studio(col_studio)

        # Proof 1: Hero side-by-side close-up of Left & Right gauntlets
        g_l.location = (-0.24, 0.0, 0.24)
        g_l.rotation_euler = Euler((math.radians(-35), 0.0, math.radians(-22)), "XYZ")
        g_r.location = (0.24, 0.0, 0.24)
        g_r.rotation_euler = Euler((math.radians(-35), 0.0, math.radians(22)), "XYZ")
        aim_cam(cam, (0.0, -1.18, 0.56), (0.0, 0.0, 0.22))
        out1 = os.path.join(RENDER_DIR, "weapons_iron_gauntlets_hero.png")
        bpy.context.scene.render.filepath = out1
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out1}")

        # Proof 2: Mounted on Paladin knight in boxing guard pose (Royal Cobalt)
        before_objs = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=FIGHTER_GLB)
        new_objs = [o for o in bpy.data.objects if o not in before_objs]
        arm = next((o for o in new_objs if o.type == "ARMATURE"), None)
        if arm and arm.animation_data:
            bx_act = bpy.data.actions.get("bx_idle")
            if bx_act:
                arm.animation_data.action = bx_act
                bpy.context.scene.frame_set(15)
                bpy.context.view_layer.update()

            def mount_on_hand(gauntlet_obj, fore_name, hand_name):
                pb = arm.pose.bones
                b_fore = pb.get(fore_name)
                b_hand = pb.get(hand_name)
                if not b_fore or not b_hand:
                    return
                p_fore = arm.matrix_world @ b_fore.head
                p_hand = arm.matrix_world @ b_hand.head
                punch_dir = (p_hand - p_fore).normalized()
                up_ref = Vector((0.0, 0.0, 1.0))
                side_v = punch_dir.cross(up_ref)
                if side_v.length < 1e-4:
                    side_v = Vector((0.0, 1.0, 0.0))
                side_v.normalize()
                out_v = side_v.cross(punch_dir).normalized()
                rot_mat = Matrix((
                    (side_v.x, out_v.x, punch_dir.x, 0.0),
                    (side_v.y, out_v.y, punch_dir.y, 0.0),
                    (side_v.z, out_v.z, punch_dir.z, 0.0),
                    (0.0, 0.0, 0.0, 1.0),
                ))
                gauntlet_obj.matrix_world = Matrix.Translation(p_hand) @ rot_mat

            mount_on_hand(g_r, "mixamorig:RightForeArm", "mixamorig:RightHand")
            mount_on_hand(g_l, "mixamorig:LeftForeArm", "mixamorig:LeftHand")

        aim_cam(cam, (2.65, -2.15, 1.38), (0.05, 0.0, 0.96))
        out2 = os.path.join(RENDER_DIR, "fighter_p1_cobalt_gauntlets.png")
        bpy.context.scene.render.filepath = out2
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out2}")


if __name__ == "__main__":
    main()
