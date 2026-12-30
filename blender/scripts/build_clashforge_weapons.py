# DEPRECATED: Legacy War Hammer / pre-Phase-1 pipeline. Do not run against shipped 47-clip GLBs.
"""
Clashforge — Part 2: Sunlit Medieval Weapons Generator
Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/clashforge/blender/scripts/build_clashforge_weapons.py

Outputs:
  - /Users/harshitraj/Desktop/clashforge/blender/weapons_master.blend
  - /Users/harshitraj/Desktop/clashforge/blender/renders/weapons_sword_shield_hero.png
  - /Users/harshitraj/Desktop/clashforge/blender/renders/weapons_war_hammer_hero.png
  - /Users/harshitraj/Desktop/clashforge/blender/renders/weapons_scale_compare.png
  - (when --export-glb is passed):
      /Users/harshitraj/Desktop/clashforge/apps/web/public/models/sword_shield.glb
      /Users/harshitraj/Desktop/clashforge/apps/web/public/models/war_hammer.glb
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
BLEND_OUT = os.path.join(REPO_ROOT, "blender", "weapons_master.blend")
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
SWORD_SHIELD_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "sword_shield.glb")
WAR_HAMMER_GLB = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "war_hammer.glb")

EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv


# ---------------------------------------------------------------------------
# Procedural Tileable PBR Texture Synthesis (NumPy -> Packed Blender Images)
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
        # Subtle micro-scratches / anisotropic forged steel wear lines
        sc = _tileable_fbm(size, octaves=3, seed=seed + 131, freq_x=freq_x * 3, freq_y=max(2, freq_y))
        scratch_mask = np.clip((sc - 0.68) * 3.5, 0.0, 1.0) * scratch_strength
        blend = np.clip(blend + scratch_mask * 0.25, 0.0, 1.0)

    # Subtle micro-AO darkening in recessed pores/grooves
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

    # 1. Brushed forged steel (directional brush streaks + subtle micro-scratches)
    mats["steel"] = make_pbr_material(
        "mat_forged_steel",
        low_rgb=(0.50, 0.53, 0.57),
        hi_rgb=(0.79, 0.82, 0.86),
        metallic=0.90,
        rough_min=0.18,
        rough_max=0.35,
        seed=11,
        freq_x=18,
        freq_y=3,
        normal_strength=0.32,
        scratch_strength=0.75,
    )

    # 2. Dark hammered wrought iron
    mats["iron"] = make_pbr_material(
        "mat_dark_iron",
        low_rgb=(0.055, 0.058, 0.065),
        hi_rgb=(0.145, 0.152, 0.165),
        metallic=0.84,
        rough_min=0.36,
        rough_max=0.54,
        seed=22,
        freq_x=6,
        freq_y=6,
        normal_strength=0.52,
    )

    # 3. Aged medieval bronze trim
    mats["bronze"] = make_pbr_material(
        "mat_aged_bronze",
        low_rgb=(0.30, 0.20, 0.08),
        hi_rgb=(0.62, 0.44, 0.18),
        metallic=0.82,
        rough_min=0.28,
        rough_max=0.46,
        seed=33,
        freq_x=5,
        freq_y=5,
        normal_strength=0.35,
    )

    # 4. Worn dark brown/black leather grip & straps
    mats["leather"] = make_pbr_material(
        "mat_worn_leather",
        low_rgb=(0.045, 0.028, 0.018),
        hi_rgb=(0.125, 0.080, 0.052),
        metallic=0.02,
        rough_min=0.66,
        rough_max=0.88,
        seed=44,
        freq_x=8,
        freq_y=8,
        normal_strength=0.55,
    )

    # 5. Aged dark-oak shaft (vertical wood grain)
    mats["oak"] = make_pbr_material(
        "mat_dark_oak",
        low_rgb=(0.085, 0.052, 0.030),
        hi_rgb=(0.205, 0.130, 0.075),
        metallic=0.0,
        rough_min=0.62,
        rough_max=0.82,
        seed=55,
        freq_x=14,
        freq_y=2,
        normal_strength=0.45,
    )

    # 6. Dedicated team_accent slot (Royal Cobalt #0284c7 default; runtime-swappable)
    mat_team = bpy.data.materials.new("team_accent")
    bsdf = mat_team.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)  # Royal Cobalt
    bsdf.inputs["Metallic"].default_value = 0.25
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["team_accent"] = mat_team

    return mats


# ---------------------------------------------------------------------------
# BMesh Multi-Material Helpers
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def apply_box_uv(bm: bmesh.types.BMesh, scale: float = 1.6) -> None:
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


def _merge_tmp(bm: bmesh.types.BMesh, tmp: bmesh.types.BMesh, mat_idx: int) -> None:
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
    bevel: float = 0.004,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=Vector(size), verts=tmp.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            tmp,
            geom=list(tmp.edges),
            offset=bevel,
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
        )
    xform = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
    _merge_tmp(bm, tmp, mat_idx)


def add_cylinder(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    r_bot: float,
    r_top: float,
    height: float,
    mat_idx: int,
    segments: int = 16,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cone(
        tmp,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
    )
    xform = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
    _merge_tmp(bm, tmp, mat_idx)


def add_uv_sphere(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    mat_idx: int,
    scale_vec: tuple[float, float, float] = (1.0, 1.0, 1.0),
    segments: int = 10,
    rings: int = 6,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_uvsphere(tmp, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.scale(tmp, vec=Vector(scale_vec), verts=tmp.verts)
    bmesh.ops.transform(tmp, matrix=Matrix.Translation(Vector(center)), verts=tmp.verts)
    _merge_tmp(bm, tmp, mat_idx)


def finalize_multi_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    materials: list[bpy.types.Material],
    col: bpy.types.Collection,
    uv_scale: float = 1.6,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for m in materials:
        mesh.materials.append(m)

    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# 1. Medieval Knight's Longsword (mesh_sword)
# Origin (0,0,0) = leather grip center, blade along +Z, total length ~1.06m
# ---------------------------------------------------------------------------
def build_sword(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    mat_list = [mats["steel"], mats["iron"], mats["bronze"], mats["leather"], mats["team_accent"]]
    M_STEEL, M_IRON, M_BRONZE, M_LEATHER, M_TEAM = 0, 1, 2, 3, 4

    bm = bmesh.new()

    # Double-edged diamond-section forged steel blade with fuller groove (z = +0.10 to +0.91m)
    # Cross-section stations: (z, half_width_x, ridge_y, fuller_y)
    stations = [
        (0.10, 0.032, 0.0085, 0.0055),
        (0.16, 0.030, 0.0080, 0.0045),
        (0.45, 0.026, 0.0072, 0.0042),
        (0.68, 0.021, 0.0060, 0.0048),
        (0.80, 0.015, 0.0048, 0.0048),
    ]
    rings = []
    for z, hw, ry, fy in stations:
        # 8-vertex diamond profile with recessed fuller on both +Y and -Y faces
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

    # Tapered crisp point tip at z = +0.91m
    tip = bm.verts.new((0.0, 0.0, 0.91))
    last_r = rings[-1]
    for k in range(8):
        kn = (k + 1) % 8
        f = bm.faces.new([last_r[k], last_r[kn], tip])
        f.material_index = M_STEEL

    # Cap blade base inside crossguard
    f_base = bm.faces.new(list(reversed(rings[0])))
    f_base.material_index = M_STEEL

    # Crossguard (dark forged iron, 0.25m wide, flared chamfered quillons)
    add_box(bm, (0.0, 0.0, 0.092), (0.075, 0.032, 0.028), M_IRON, bevel=0.004)
    add_box(bm, (0.082, 0.0, 0.095), (0.10, 0.022, 0.020), M_IRON, rot_euler=(0.0, -0.08, 0.0), bevel=0.003)
    add_box(bm, (-0.082, 0.0, 0.095), (0.10, 0.022, 0.020), M_IRON, rot_euler=(0.0, 0.08, 0.0), bevel=0.003)
    # Quillon tips (flared aged bronze caps)
    add_box(bm, (0.132, 0.0, 0.102), (0.024, 0.026, 0.028), M_BRONZE, rot_euler=(0.0, -0.12, 0.0), bevel=0.004)
    add_box(bm, (-0.132, 0.0, 0.102), (0.024, 0.026, 0.028), M_BRONZE, rot_euler=(0.0, 0.12, 0.0), bevel=0.004)
    # Crossguard collar & team_accent enamel inlay
    add_box(bm, (0.0, 0.0, 0.092), (0.056, 0.036, 0.018), M_BRONZE, bevel=0.002)
    add_box(bm, (0.0, 0.0, 0.092), (0.032, 0.039, 0.012), M_TEAM, bevel=0.0015)

    # Ribbed dark leather wrapped grip (z = -0.08 to +0.08m, centered at origin 0,0,0)
    add_cylinder(bm, (0.0, 0.0, 0.0), 0.0165, 0.0185, 0.165, M_LEATHER, segments=16)
    for gz in (-0.064, -0.044, -0.024, 0.024, 0.044, 0.064):
        add_cylinder(bm, (0.0, 0.0, gz), 0.0200, 0.0200, 0.009, M_LEATHER, segments=16)
    # Center bronze grip ring + pommel/guard ferrules
    add_cylinder(bm, (0.0, 0.0, 0.0), 0.0212, 0.0212, 0.016, M_BRONZE, segments=16)
    add_cylinder(bm, (0.0, 0.0, 0.078), 0.0205, 0.0225, 0.012, M_BRONZE, segments=16)
    add_cylinder(bm, (0.0, 0.0, -0.082), 0.0215, 0.0195, 0.014, M_BRONZE, segments=16)

    # Heavy faceted wheel pommel (z = -0.118m) with team_accent medallion
    add_cylinder(bm, (0.0, 0.0, -0.116), 0.035, 0.035, 0.026, M_BRONZE, segments=14, rot_euler=(math.pi * 0.5, 0.0, 0.0))
    add_cylinder(bm, (0.0, 0.0, -0.116), 0.022, 0.022, 0.031, M_TEAM, segments=14, rot_euler=(math.pi * 0.5, 0.0, 0.0))
    add_cylinder(bm, (0.0, 0.0, -0.150), 0.009, 0.015, 0.016, M_IRON, segments=10)

    return finalize_multi_mesh("mesh_sword", bm, mat_list, col, uv_scale=2.2)


# ---------------------------------------------------------------------------
# 2. Curved Medieval Heater/Kite Shield (mesh_shield)
# Origin (0,0,0) = rear forearm strap center, front face pointing +X
# Dimensions: ~0.60m wide (Y) x ~0.84m tall (Z)
# ---------------------------------------------------------------------------
def build_shield(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    mat_list = [mats["steel"], mats["iron"], mats["bronze"], mats["leather"], mats["team_accent"]]
    M_STEEL, M_IRON, M_BRONZE, M_LEATHER, M_TEAM = 0, 1, 2, 3, 4

    bm = bmesh.new()

    # Build smooth horizontally curved heater/kite shield body
    # Rows from top (z = +0.36) to bottom tip (z = -0.48) => 0.84m tall
    # Max width 0.60m (half_w = 0.30m)
    rows = 14
    cols = 12
    curve_radius = 1.02
    thickness = 0.028
    x_offset = 0.075  # rear straps sit at x = 0.0, shield body sits forward at x ~ 0.075m

    def shield_half_width(v_frac: float) -> float:
        # v_frac = 0 (top) .. 1 (bottom tip)
        if v_frac < 0.28:
            return 0.30 - 0.015 * (v_frac / 0.28)
        t = (v_frac - 0.28) / 0.72
        return max(0.018, 0.285 * (1.0 - t ** 1.65))

    front_grid = []
    back_grid = []
    for r in range(rows + 1):
        vf = r / rows
        z = 0.36 - vf * 0.84
        hw = shield_half_width(vf)
        frow = []
        brow = []
        for c in range(cols + 1):
            uf = (c / cols) * 2.0 - 1.0  # -1..+1
            y = uf * hw
            # Cylindrical horizontal wrap bowing outward toward +X at center
            bend = math.sqrt(max(0.01, curve_radius ** 2 - y ** 2)) - curve_radius
            fx = x_offset + bend + thickness * 0.5
            bx = x_offset + bend - thickness * 0.5
            frow.append(bm.verts.new((fx, y, z)))
            brow.append(bm.verts.new((bx, y, z)))
        front_grid.append(frow)
        back_grid.append(brow)

    for r in range(rows):
        for c in range(cols):
            # Perimeter border = dark forged iron; inner face = brushed steel + team_accent heraldry
            is_border = r == 0 or r == rows - 1 or c == 0 or c == cols - 1
            is_heraldry = (not is_border) and (
                c in (cols // 2 - 1, cols // 2) or r in (2, 3)
            )
            mat_front = M_IRON if is_border else (M_TEAM if is_heraldry else M_STEEL)

            ff = bm.faces.new([
                front_grid[r][c],
                front_grid[r + 1][c],
                front_grid[r + 1][c + 1],
                front_grid[r][c + 1],
            ])
            ff.material_index = mat_front

            fb = bm.faces.new([
                back_grid[r][c + 1],
                back_grid[r + 1][c + 1],
                back_grid[r + 1][c],
                back_grid[r][c],
            ])
            fb.material_index = M_IRON if is_border else M_LEATHER

    # Stitch outer rim thickness
    for c in range(cols):
        ft = bm.faces.new([front_grid[0][c], front_grid[0][c + 1], back_grid[0][c + 1], back_grid[0][c]])
        ft.material_index = M_IRON
        fb = bm.faces.new([back_grid[rows][c], back_grid[rows][c + 1], front_grid[rows][c + 1], front_grid[rows][c]])
        fb.material_index = M_IRON
    for r in range(rows):
        fl = bm.faces.new([back_grid[r][0], back_grid[r + 1][0], front_grid[r + 1][0], front_grid[r][0]])
        fl.material_index = M_IRON
        fr = bm.faces.new([front_grid[r][cols], front_grid[r + 1][cols], back_grid[r + 1][cols], back_grid[r][cols]])
        fr.material_index = M_IRON

    # 16 perimeter forged rivets seated flush on the curved iron border
    rivet_coords = [
        (0.05, -0.25), (0.05, -0.12), (0.05, 0.0), (0.05, 0.12), (0.05, 0.25),
        (0.22, -0.26), (0.22, 0.26),
        (0.42, -0.24), (0.42, 0.24),
        (0.62, -0.19), (0.62, 0.19),
        (0.80, -0.12), (0.80, 0.12),
        (0.94, 0.0),
    ]
    for vf, y in rivet_coords:
        z = 0.36 - vf * 0.84
        bend = math.sqrt(max(0.01, curve_radius ** 2 - y ** 2)) - curve_radius
        rx = x_offset + bend + thickness * 0.5 + 0.004
        add_uv_sphere(bm, (rx, y, z), 0.011, M_BRONZE, scale_vec=(0.55, 1.0, 1.0), segments=8, rings=4)

    # Raised aged bronze central boss/crest at shield center (z = +0.06m)
    add_uv_sphere(bm, (x_offset + thickness * 0.5 + 0.008, 0.0, 0.06), 0.075, M_BRONZE, scale_vec=(0.48, 1.0, 1.15), segments=12, rings=6)
    add_uv_sphere(bm, (x_offset + thickness * 0.5 + 0.036, 0.0, 0.06), 0.028, M_TEAM, scale_vec=(0.55, 1.0, 1.0), segments=10, rings=5)

    # Rear leather forearm & hand grip straps anchored around origin (0,0,0)
    add_box(bm, (0.028, -0.09, 0.04), (0.055, 0.026, 0.16), M_LEATHER, bevel=0.004)
    add_box(bm, (0.028, 0.09, -0.04), (0.055, 0.026, 0.14), M_LEATHER, bevel=0.004)
    add_box(bm, (0.002, 0.0, 0.04), (0.014, 0.19, 0.045), M_LEATHER, bevel=0.003)

    return finalize_multi_mesh("mesh_shield", bm, mat_list, col, uv_scale=1.8)


# ---------------------------------------------------------------------------
# 3. Heavy Two-Handed Medieval War Hammer (mesh_war_hammer)
# Origin (0,0,0) = primary grip point, shaft along +Z, total length ~1.48m
# ---------------------------------------------------------------------------
def build_war_hammer(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    mat_list = [mats["steel"], mats["iron"], mats["bronze"], mats["leather"], mats["oak"], mats["team_accent"]]
    M_STEEL, M_IRON, M_BRONZE, M_LEATHER, M_OAK, M_TEAM = 0, 1, 2, 3, 4, 5

    bm = bmesh.new()

    # Reinforced octagonal aged dark-oak shaft (z = -0.38 to +0.94m => 1.32m)
    add_cylinder(bm, (0.0, 0.0, 0.28), 0.021, 0.024, 1.32, M_OAK, segments=8)

    # Two dark-leather wrapped two-handed grip zones (lower grip around z=0.0, upper grip z=+0.42)
    add_cylinder(bm, (0.0, 0.0, 0.0), 0.0245, 0.025, 0.22, M_LEATHER, segments=10)
    add_cylinder(bm, (0.0, 0.0, 0.44), 0.0255, 0.026, 0.18, M_LEATHER, segments=10)
    for gz in (-0.08, -0.03, 0.03, 0.08, 0.39, 0.44, 0.49):
        add_cylinder(bm, (0.0, 0.0, gz), 0.0268, 0.0268, 0.012, M_LEATHER, segments=10)

    # Hammered iron reinforcing ferrules & langets along the upper shaft
    for fz in (-0.115, 0.115, 0.345, 0.535, 0.72):
        add_cylinder(bm, (0.0, 0.0, fz), 0.0275, 0.0275, 0.024, M_IRON, segments=8)
    # Side iron langet straps with forged rivets reinforcing socket-to-shaft junction
    add_box(bm, (0.0, 0.027, 0.72), (0.024, 0.009, 0.30), M_IRON, bevel=0.002)
    add_box(bm, (0.0, -0.027, 0.72), (0.024, 0.009, 0.30), M_IRON, bevel=0.002)
    for rz in (0.60, 0.68, 0.76):
        add_uv_sphere(bm, (0.0, 0.033, rz), 0.0065, M_BRONZE, scale_vec=(1.0, 0.6, 1.0), segments=8, rings=4)
        add_uv_sphere(bm, (0.0, -0.033, rz), 0.0065, M_BRONZE, scale_vec=(1.0, 0.6, 1.0), segments=8, rings=4)

    # Heavy flared iron butt-cap & bottom spike (z = -0.38 to -0.45m)
    add_cylinder(bm, (0.0, 0.0, -0.395), 0.031, 0.024, 0.045, M_BRONZE, segments=8)
    add_cylinder(bm, (0.0, 0.0, -0.435), 0.004, 0.026, 0.042, M_IRON, segments=8)

    # Heavy forged steel war hammer head centered at z = +0.86m (total width ~0.42m along X)
    hz = 0.86
    # Central steel socket block
    add_box(bm, (0.0, 0.0, hz), (0.115, 0.092, 0.118), M_IRON, bevel=0.008)
    # Aged bronze socket bands & team_accent heraldic cheek plates
    add_box(bm, (0.0, 0.0, hz + 0.046), (0.122, 0.098, 0.018), M_BRONZE, bevel=0.003)
    add_box(bm, (0.0, 0.0, hz - 0.046), (0.122, 0.098, 0.018), M_BRONZE, bevel=0.003)
    add_box(bm, (0.0, 0.050, hz), (0.068, 0.009, 0.062), M_TEAM, bevel=0.002)
    add_box(bm, (0.0, -0.050, hz), (0.068, 0.009, 0.062), M_TEAM, bevel=0.002)

    # Front (+X) heavy octagonal flanged striking face (x = +0.06 to +0.205m)
    add_cylinder(bm, (0.115, 0.0, hz), 0.046, 0.058, 0.11, M_STEEL, segments=8, rot_euler=(0.0, math.pi * 0.5, 0.0))
    add_cylinder(bm, (0.182, 0.0, hz), 0.068, 0.064, 0.042, M_STEEL, segments=8, rot_euler=(0.0, math.pi * 0.5, 0.0))
    # 4 brutal raised impact flanges on striking face
    for ly, lz in ((0.032, 0.032), (-0.032, 0.032), (0.032, -0.032), (-0.032, -0.032)):
        add_box(bm, (0.206, ly, hz + lz), (0.020, 0.022, 0.022), M_STEEL, bevel=0.003)

    # Rear (-X) tapered curved armor-piercing crow's-beak spike (x = -0.06 to -0.215m)
    add_box(bm, (-0.095, 0.0, hz + 0.004), (0.085, 0.042, 0.056), M_STEEL, rot_euler=(0.0, 0.10, 0.0), bevel=0.005)
    add_cylinder(
        bm,
        (-0.170, 0.0, hz - 0.016),
        0.026,
        0.003,
        0.105,
        M_STEEL,
        segments=4,
        rot_euler=(0.0, -math.pi * 0.5 - 0.28, 0.0),
    )

    # Top (+Z) short thrusting spear-tip finial (z = +0.92 to +1.04m => total length 1.49m)
    add_cylinder(bm, (0.0, 0.0, 0.935), 0.024, 0.018, 0.032, M_BRONZE, segments=8)
    add_cylinder(bm, (0.0, 0.0, 0.995), 0.019, 0.002, 0.095, M_STEEL, segments=4)

    return finalize_multi_mesh("mesh_war_hammer", bm, mat_list, col, uv_scale=2.0)


# ---------------------------------------------------------------------------
# Proof Studio & Renders (Sunlit Medieval Daylight)
# ---------------------------------------------------------------------------
def setup_proof_studio(studio_col: bpy.types.Collection) -> dict[str, bpy.types.Object]:
    scene = bpy.context.scene

    # Bright warm afternoon sky studio backdrop
    world = bpy.data.worlds.new("WeaponsDaylightWorld")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.72, 0.68, 0.62, 1.0)
    bg.inputs["Strength"].default_value = 1.0
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    # Warm sunlight key + cool sky rim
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

    # Neutral sunlit sandstone studio plinth floor for grounding shadows
    mat_floor = bpy.data.materials.new("mat_studio_sandstone")
    bsdf = mat_floor.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.52, 0.45, 0.35, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    bm_fl = bmesh.new()
    add_cylinder(bm_fl, (0.0, 0.0, -0.05), 6.0, 6.0, 0.10, 0, segments=48)
    finalize_multi_mesh("studio_floor", bm_fl, [mat_floor], studio_col)

    # 1.80m height reference pillar (with 0.5m, 1.0m, 1.5m, 1.8m marker bands) for scale proof
    mat_ref = bpy.data.materials.new("mat_scale_ref")
    mat_ref.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.35, 0.32, 0.28, 1.0)
    mat_band = bpy.data.materials.new("mat_scale_band")
    mat_band.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.82, 0.55, 0.14, 1.0)
    bm_ref = bmesh.new()
    add_box(bm_ref, (-1.15, 0.0, 0.90), (0.14, 0.14, 1.80), 0, bevel=0.008)
    for hz in (0.50, 1.00, 1.50, 1.79):
        add_box(bm_ref, (-1.15, 0.0, hz), (0.16, 0.16, 0.02), 1, bevel=0.002)
    ref_obj = finalize_multi_mesh("scale_reference_180cm", bm_ref, [mat_ref, mat_band], studio_col)

    def make_cam(name: str, loc: tuple[float, float, float], target: tuple[float, float, float], lens: float):
        cd = bpy.data.cameras.new(name)
        cd.lens = lens
        co = bpy.data.objects.new(name, cd)
        co.location = Vector(loc)
        co.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        studio_col.objects.link(co)
        return co

    cams = {
        "sword_shield": make_cam("Cam_SwordShield", (1.45, -2.10, 0.85), (0.0, 0.0, 0.56), lens=40.0),
        "war_hammer": make_cam("Cam_WarHammer", (0.95, -2.25, 1.28), (0.0, 0.0, 0.96), lens=36.0),
        "scale": make_cam("Cam_ScaleCompare", (0.0, -4.45, 1.05), (-0.10, 0.0, 0.90), lens=40.0),
    }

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

    return {"cams": cams, "ref": ref_obj}


def _report_metrics(label: str, path: str, objs: list[bpy.types.Object]) -> None:
    tris = 0
    mats = set()
    min_co = Vector((1e9, 1e9, 1e9))
    max_co = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        obj.data.calc_loop_triangles()
        tris += len(obj.data.loop_triangles)
        for m in obj.data.materials:
            if m:
                mats.add(m.name)
        for c in obj.bound_box:
            wc = obj.matrix_world @ Vector(c)
            min_co.x, min_co.y, min_co.z = min(min_co.x, wc.x), min(min_co.y, wc.y), min(min_co.z, wc.z)
            max_co.x, max_co.y, max_co.z = max(max_co.x, wc.x), max(max_co.y, wc.y), max(max_co.z, wc.z)
    size_b = os.path.getsize(path)
    print(f"=== {label} METRICS ===")
    print(f"Path: {path}")
    print(f"File size: {size_b} bytes ({size_b / 1024:.1f} KB / {size_b / (1024 * 1024):.2f} MB)")
    print(f"Meshes ({len(objs)}): {[o.name for o in objs]}")
    print(f"Triangles: {tris}")
    print(f"Materials ({len(mats)}): {sorted(mats)}")
    print(f"Blender BBox: X[{min_co.x:.2f}, {max_co.x:.2f}] Y[{min_co.y:.2f}, {max_co.y:.2f}] Z[{min_co.z:.2f}, {max_co.z:.2f}]")


def main() -> None:
    clear_scene()
    col_ss = get_or_create_collection("Weapon_SwordShield")
    col_wh = get_or_create_collection("Weapon_WarHammer")
    col_studio = get_or_create_collection("ProofStudio")

    mats = build_materials()
    sword = build_sword(mats, col_ss)
    shield = build_shield(mats, col_ss)
    hammer = build_war_hammer(mats, col_wh)
    studio = setup_proof_studio(col_studio)
    cams = studio["cams"]
    ref_pillar = studio["ref"]

    # Save master scene with all weapons at exact origin (0,0,0) grip pivots
    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved master scene: {BLEND_OUT}")

    if EXPORT_GLB:
        os.makedirs(os.path.dirname(SWORD_SHIELD_GLB), exist_ok=True)
        # Ensure all objects are at exact (0,0,0) grip origin before export
        for o in (sword, shield, hammer):
            o.location = (0.0, 0.0, 0.0)
            o.rotation_euler = (0.0, 0.0, 0.0)

        # Export sword_shield.glb (Royal Cobalt team_accent)
        mats["team_accent"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)
        bpy.ops.object.select_all(action="DESELECT")
        sword.select_set(True)
        shield.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=SWORD_SHIELD_GLB,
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
        _report_metrics("SWORD_SHIELD GLB", SWORD_SHIELD_GLB, [sword, shield])

        # Export war_hammer.glb (Burnt Amber team_accent)
        mats["team_accent"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.68, 0.24, 0.02, 1.0)
        bpy.ops.object.select_all(action="DESELECT")
        hammer.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=WAR_HAMMER_GLB,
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
        _report_metrics("WAR_HAMMER GLB", WAR_HAMMER_GLB, [hammer])

    if not SKIP_RENDERS:
        os.makedirs(RENDER_DIR, exist_ok=True)
        scene = bpy.context.scene

        # 1. Sword & Shield Hero Still (Royal Cobalt team_accent)
        mats["team_accent"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)
        ref_pillar.hide_render = True
        hammer.hide_render = True
        sword.hide_render = False
        shield.hide_render = False
        sword.location = (-0.28, -0.05, 0.22)
        sword.rotation_euler = Euler((0.0, 0.14, 0.25), "XYZ")
        shield.location = (0.28, 0.08, 0.52)
        shield.rotation_euler = Euler((0.0, 0.0, -1.05), "XYZ")
        scene.camera = cams["sword_shield"]
        out1 = os.path.join(RENDER_DIR, "weapons_sword_shield_hero.png")
        scene.render.filepath = out1
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out1}")

        # 2. War Hammer Hero Still (Burnt Amber team_accent)
        mats["team_accent"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.68, 0.24, 0.02, 1.0)
        sword.hide_render = True
        shield.hide_render = True
        hammer.hide_render = False
        hammer.location = (0.0, 0.0, 0.50)
        hammer.rotation_euler = Euler((0.0, 0.12, -0.45), "XYZ")
        scene.camera = cams["war_hammer"]
        out2 = os.path.join(RENDER_DIR, "weapons_war_hammer_hero.png")
        scene.render.filepath = out2
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out2}")

        # 3. Side-by-Side Scale Comparison vs 1.80m reference pillar
        mats["team_accent"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.012, 0.25, 0.56, 1.0)
        ref_pillar.hide_render = False
        sword.hide_render = False
        shield.hide_render = False
        hammer.hide_render = False
        sword.location = (-0.52, 0.0, 0.16)
        sword.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        shield.location = (0.12, 0.0, 0.48)
        shield.rotation_euler = Euler((0.0, 0.0, -math.pi * 0.5), "XYZ")
        hammer.location = (0.82, 0.0, 0.46)
        hammer.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        scene.camera = cams["scale"]
        out3 = os.path.join(RENDER_DIR, "weapons_scale_compare.png")
        scene.render.filepath = out3
        bpy.ops.render.render(write_still=True)
        print(f"Rendered: {out3}")


if __name__ == "__main__":
    main()
