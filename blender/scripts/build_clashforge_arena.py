"""
Clashforge — Part 1 (Re-Themed): Sunlit Medieval Sandstone Colosseum Generator
Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    /Users/harshitraj/Desktop/clashforge/blender/scripts/build_clashforge_arena.py

Outputs:
  - /Users/harshitraj/Desktop/clashforge/blender/arena_master.blend
  - /Users/harshitraj/Desktop/clashforge/blender/renders/arena_hero_3quarter.png
  - /Users/harshitraj/Desktop/clashforge/blender/renders/arena_overhead_layout.png
  - /Users/harshitraj/Desktop/clashforge/blender/renders/arena_closeup_brazier_floor.png
  - (when --export-glb is passed) /Users/harshitraj/Desktop/clashforge/apps/web/public/models/arena.glb
"""

import math
import os
import random
import sys
import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
import numpy as np

# ---------------------------------------------------------------------------
# Paths & Gameplay Constants (single source of truth from arena.ts)
# ---------------------------------------------------------------------------
from pathlib import Path

REPO_ROOT = str(Path(__file__).resolve().parents[2])
BLEND_OUT = os.path.join(REPO_ROOT, "blender", "arena_master.blend")
RENDER_DIR = os.path.join(REPO_ROOT, "blender", "renders")
GLB_OUT = os.path.join(REPO_ROOT, "apps", "web", "public", "models", "arena.glb")

ARENA_RADIUS = 8.0
SPAWN_DISTANCE = 3.2
RNG = random.Random(4207)

EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv


# ---------------------------------------------------------------------------
# Procedural Tileable PBR Texture Synthesis (NumPy -> Packed Blender Images)
# Ensures real albedo/roughness/normal maps export intact into glTF (.glb).
# ---------------------------------------------------------------------------
def _tileable_fbm(size: int, octaves: int, seed: int, base_freq: int = 4) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    total_amp = 0.0
    for o in range(octaves):
        freq = base_freq * (2 ** o)
        grid = rng.random((freq, freq), dtype=np.float32)
        coords = np.linspace(0, freq, size, endpoint=False, dtype=np.float32)
        x0 = np.floor(coords).astype(np.int32) % freq
        x1 = (x0 + 1) % freq
        fx = coords - np.floor(coords)
        fx = fx * fx * (3.0 - 2.0 * fx)

        y0 = x0[:, None]
        y1 = x1[:, None]
        fy = fx[:, None]
        c00 = grid[y0, x0[None, :]]
        c10 = grid[y0, x1[None, :]]
        c01 = grid[y1, x0[None, :]]
        c11 = grid[y1, x1[None, :]]
        top = c00 * (1.0 - fx[None, :]) + c10 * fx[None, :]
        bot = c01 * (1.0 - fx[None, :]) + c11 * fx[None, :]
        val = top * (1.0 - fy) + bot * fy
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
    r = (nx * inv_len) * 0.5 + 0.5
    g = (ny * inv_len) * 0.5 + 0.5
    b = (nz * inv_len) * 0.5 + 0.5
    a = np.ones_like(height, dtype=np.float32)
    return np.stack([r, g, b, a], axis=-1)


def _pack_rgba_image(name: str, rgba: np.ndarray, colorspace: str = "sRGB") -> bpy.types.Image:
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.pack()
    return img


def generate_weathered_stone_textures(
    prefix: str,
    base_rgb: tuple[float, float, float],
    hi_rgb: tuple[float, float, float],
    mortar_rgb: tuple[float, float, float],
    rough_min: float,
    rough_max: float,
    tile_cells: int,
    seed: int,
    size: int = 1024,
    blotch_strength: float = 0.35,
):
    # Multi-scale weathering: macro blotches + medium grain + fine micro-pitting + subtle cracks
    macro = _tileable_fbm(size, octaves=3, seed=seed + 31, base_freq=2)
    fbm = _tileable_fbm(size, octaves=5, seed=seed, base_freq=4)
    pits = _tileable_fbm(size, octaves=3, seed=seed + 99, base_freq=16)
    pit_mask = np.clip((0.36 - pits) * 3.0, 0.0, 1.0)
    crack_noise = _tileable_fbm(size, octaves=4, seed=seed + 147, base_freq=6)
    crack_mask = np.clip((0.028 - np.abs(crack_noise - 0.5)) / 0.022, 0.0, 1.0) * 0.75

    # Subtle weathered masonry block mortar grid
    u = np.linspace(0.0, tile_cells, size, endpoint=False, dtype=np.float32)
    v = np.linspace(0.0, tile_cells, size, endpoint=False, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)
    row = np.floor(vv).astype(np.int32)
    uu_stagger = (uu + (row % 2) * 0.5) % tile_cells
    fu = uu_stagger - np.floor(uu_stagger)
    fv = vv - np.floor(vv)
    edge = np.minimum(np.minimum(fu, 1.0 - fu), np.minimum(fv, 1.0 - fv))
    mortar_mask = np.clip((0.026 - edge) / 0.018, 0.0, 1.0)
    # Soft AO crevice darkening around mortar seams
    ao_seam = np.clip((0.065 - edge) / 0.055, 0.0, 1.0) * 0.22

    # Per-block natural color & weathering variation
    rng = np.random.default_rng(seed + 7)
    block_shades = rng.uniform(-0.14, 0.14, size=(tile_cells + 1, tile_cells + 1)).astype(np.float32)
    bi = np.floor(uu_stagger).astype(np.int32) % tile_cells
    bj = row % tile_cells
    shade = block_shades[bj, bi]

    blend = np.clip(
        fbm * 0.45 + macro * blotch_strength + (0.5 - blotch_strength * 0.5) + shade - pit_mask * 0.16,
        0.0,
        1.0,
    )
    ao_factor = np.clip(1.0 - ao_seam - pit_mask * 0.14 - crack_mask * 0.28, 0.52, 1.0)
    r = (base_rgb[0] * (1.0 - blend) + hi_rgb[0] * blend) * ao_factor
    g = (base_rgb[1] * (1.0 - blend) + hi_rgb[1] * blend) * ao_factor
    b = (base_rgb[2] * (1.0 - blend) + hi_rgb[2] * blend) * ao_factor

    # Dusty warm mortar seams
    r = r * (1.0 - mortar_mask * 0.85) + mortar_rgb[0] * (mortar_mask * 0.85)
    g = g * (1.0 - mortar_mask * 0.85) + mortar_rgb[1] * (mortar_mask * 0.85)
    b = b * (1.0 - mortar_mask * 0.85) + mortar_rgb[2] * (mortar_mask * 0.85)
    albedo = np.stack([r, g, b, np.ones_like(r)], axis=-1)

    rough = rough_min + (rough_max - rough_min) * np.clip(
        0.55 + (1.0 - macro) * 0.30 + pit_mask * 0.25 + mortar_mask * 0.15 + crack_mask * 0.12 - fbm * 0.25,
        0.0,
        1.0,
    )
    rough_rgba = np.stack([rough, rough, rough, np.ones_like(rough)], axis=-1)

    height = np.clip(
        fbm * 0.44 + macro * 0.24 + 0.28 - pit_mask * 0.22 - mortar_mask * 0.42 - crack_mask * 0.28,
        0.0,
        1.0,
    )
    normal = _height_to_normal(height, strength=4.6)

    img_alb = _pack_rgba_image(f"{prefix}_albedo", albedo, "sRGB")
    img_rgh = _pack_rgba_image(f"{prefix}_roughness", rough_rgba, "Non-Color")
    img_nrm = _pack_rgba_image(f"{prefix}_normal", normal, "Non-Color")
    return img_alb, img_rgh, img_nrm


def generate_ember_textures(size: int = 512):
    # Dark charred charcoal chunks with sharper glowing ember veins (never clips white)
    cracks = _tileable_fbm(size, octaves=5, seed=707, base_freq=5)
    glow_mask = np.clip((0.43 - cracks) * 4.4, 0.0, 1.0) ** 1.5

    # Base charcoal (#1c1917) -> deep ember orange (#c2410c)
    r = 0.030 * (1.0 - glow_mask) + 0.82 * glow_mask
    g = 0.026 * (1.0 - glow_mask) + 0.26 * glow_mask
    b = 0.024 * (1.0 - glow_mask) + 0.035 * glow_mask
    albedo = np.stack([r, g, b, np.ones_like(r)], axis=-1)

    # Emission map strictly in ember veins
    er = 0.96 * glow_mask
    eg = 0.30 * glow_mask
    eb = 0.03 * glow_mask
    emissive = np.stack([er, eg, eb, np.ones_like(er)], axis=-1)

    img_alb = _pack_rgba_image("mat_brazier_ember_albedo", albedo, "sRGB")
    img_emi = _pack_rgba_image("mat_brazier_ember_emissive", emissive, "sRGB")
    return img_alb, img_emi


def build_materials() -> dict[str, bpy.types.Material]:
    mats: dict[str, bpy.types.Material] = {}

    def make_textured_pbr(
        name: str,
        base_rgb,
        hi_rgb,
        mortar_rgb,
        rough_min: float,
        rough_max: float,
        tile_cells: int,
        seed: int,
        normal_strength: float = 0.65,
        metallic: float = 0.0,
        blotch_strength: float = 0.35,
    ) -> bpy.types.Material:
        alb, rgh, nrm = generate_weathered_stone_textures(
            name,
            base_rgb,
            hi_rgb,
            mortar_rgb,
            rough_min,
            rough_max,
            tile_cells,
            seed,
            blotch_strength=blotch_strength,
        )
        mat = bpy.data.materials.new(name=name)
        nt = mat.node_tree
        nt.nodes.clear()

        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Metallic"].default_value = metallic
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        tex_alb = nt.nodes.new("ShaderNodeTexImage")
        tex_alb.image = alb
        nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

        tex_rgh = nt.nodes.new("ShaderNodeTexImage")
        tex_rgh.image = rgh
        nt.links.new(tex_rgh.outputs["Color"], bsdf.inputs["Roughness"])

        tex_nrm = nt.nodes.new("ShaderNodeTexImage")
        tex_nrm.image = nrm
        nrm_map = nt.nodes.new("ShaderNodeNormalMap")
        nrm_map.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_nrm.outputs["Color"], nrm_map.inputs["Color"])
        nt.links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    # 1. Warm dusty weathered sandstone / travertine combat floor (#a8977c .. #c7b79c)
    mats["stone_main"] = make_textured_pbr(
        "mat_arena_stone_main",
        base_rgb=(0.38, 0.31, 0.22),
        hi_rgb=(0.64, 0.55, 0.41),
        mortar_rgb=(0.24, 0.19, 0.14),
        rough_min=0.78,
        rough_max=0.94,
        tile_cells=4,
        seed=101,
        normal_strength=0.60,
        blotch_strength=0.42,
    )

    # 2. Sun-bleached limestone trim for curbs, fluted pillars, arches, plinths (#bfb096 .. #d8cbb4)
    mats["stone_trim"] = make_textured_pbr(
        "mat_arena_stone_trim",
        base_rgb=(0.48, 0.41, 0.31),
        hi_rgb=(0.74, 0.66, 0.53),
        mortar_rgb=(0.30, 0.25, 0.18),
        rough_min=0.70,
        rough_max=0.90,
        tile_cells=3,
        seed=202,
        normal_strength=0.75,
        blotch_strength=0.38,
    )

    # 3. Aged weathered bronze / dark iron concentric floor inlay (#5c4a38)
    mats["center_inlay"] = make_textured_pbr(
        "mat_arena_center_inlay",
        base_rgb=(0.14, 0.10, 0.065),
        hi_rgb=(0.30, 0.22, 0.14),
        mortar_rgb=(0.08, 0.06, 0.04),
        rough_min=0.44,
        rough_max=0.62,
        tile_cells=2,
        seed=303,
        normal_strength=0.35,
        metallic=0.65,
    )

    # 4. Medieval forged bronze & subtle royal-gold boundary border at r = 8.0m (NO sci-fi cyan)
    mat_rim = bpy.data.materials.new("mat_rim_bronze")
    bsdf = mat_rim.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.64, 0.36, 0.07, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.72
    bsdf.inputs["Roughness"].default_value = 0.36
    mats["rim_glow"] = mat_rim

    # 5. Aged dark wrought iron for braziers & banner crossbars (#292524)
    mats["forged_iron"] = make_textured_pbr(
        "mat_forged_iron",
        base_rgb=(0.045, 0.042, 0.040),
        hi_rgb=(0.115, 0.108, 0.102),
        mortar_rgb=(0.03, 0.028, 0.026),
        rough_min=0.40,
        rough_max=0.58,
        tile_cells=2,
        seed=404,
        normal_strength=0.45,
        metallic=0.80,
    )

    # 6. Charred coal & glowing ember bed (emission <= 1.35 so AgX NEVER clips white)
    img_e_alb, img_e_emi = generate_ember_textures(512)
    mat_ember = bpy.data.materials.new("mat_brazier_ember")
    nt_e = mat_ember.node_tree
    nt_e.nodes.clear()
    out_e = nt_e.nodes.new("ShaderNodeOutputMaterial")
    bsdf_e = nt_e.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_e.inputs["Roughness"].default_value = 0.88
    bsdf_e.inputs["Emission Strength"].default_value = 1.35
    nt_e.links.new(bsdf_e.outputs["BSDF"], out_e.inputs["Surface"])

    tex_ea = nt_e.nodes.new("ShaderNodeTexImage")
    tex_ea.image = img_e_alb
    nt_e.links.new(tex_ea.outputs["Color"], bsdf_e.inputs["Base Color"])

    tex_ee = nt_e.nodes.new("ShaderNodeTexImage")
    tex_ee.image = img_e_emi
    nt_e.links.new(tex_ee.outputs["Color"], bsdf_e.inputs["Emission Color"])
    mats["brazier_ember"] = mat_ember

    # 7. Deep weathered crimson/burgundy medieval war banner cloth (#7f1d1d)
    mats["banner_cloth"] = make_textured_pbr(
        "mat_banner_cloth",
        base_rgb=(0.16, 0.022, 0.022),
        hi_rgb=(0.34, 0.048, 0.045),
        mortar_rgb=(0.10, 0.015, 0.015),
        rough_min=0.86,
        rough_max=0.96,
        tile_cells=2,
        seed=505,
        normal_strength=0.30,
        metallic=0.0,
        blotch_strength=0.35,
    )

    return mats


# ---------------------------------------------------------------------------
# Geometry Helpers (Clean UVs, Bevels, Collection Organization)
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def apply_box_uv(bm: bmesh.types.BMesh, scale: float = 0.28) -> None:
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


def finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    uv_scale: float = 0.28,
    smooth: bool = False,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)

    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def add_beveled_ring_wedges(
    bm: bmesh.types.BMesh,
    r_inner: float,
    r_outer: float,
    z_top: float,
    thickness: float,
    segments: int,
    gap_rad: float = 0.008,
    bevel_w: float = 0.014,
    z_jitter: float = 0.004,
) -> None:
    step = (2.0 * math.pi) / segments
    for i in range(segments):
        a0 = i * step + gap_rad * 0.5
        a1 = (i + 1) * step - gap_rad * 0.5
        zt = z_top + RNG.uniform(-z_jitter, z_jitter)
        zb = zt - thickness
        ri_b = r_inner + bevel_w
        ro_b = r_outer - bevel_w

        verts_bot = [
            bm.verts.new((r_inner * math.cos(a0), r_inner * math.sin(a0), zb)),
            bm.verts.new((r_outer * math.cos(a0), r_outer * math.sin(a0), zb)),
            bm.verts.new((r_outer * math.cos(a1), r_outer * math.sin(a1), zb)),
            bm.verts.new((r_inner * math.cos(a1), r_inner * math.sin(a1), zb)),
        ]
        verts_mid = [
            bm.verts.new((r_inner * math.cos(a0), r_inner * math.sin(a0), zt - bevel_w)),
            bm.verts.new((r_outer * math.cos(a0), r_outer * math.sin(a0), zt - bevel_w)),
            bm.verts.new((r_outer * math.cos(a1), r_outer * math.sin(a1), zt - bevel_w)),
            bm.verts.new((r_inner * math.cos(a1), r_inner * math.sin(a1), zt - bevel_w)),
        ]
        verts_top = [
            bm.verts.new((ri_b * math.cos(a0 + 0.004), ri_b * math.sin(a0 + 0.004), zt)),
            bm.verts.new((ro_b * math.cos(a0 + 0.004), ro_b * math.sin(a0 + 0.004), zt)),
            bm.verts.new((ro_b * math.cos(a1 - 0.004), ro_b * math.sin(a1 - 0.004), zt)),
            bm.verts.new((ri_b * math.cos(a1 - 0.004), ri_b * math.sin(a1 - 0.004), zt)),
        ]
        bm.faces.new(verts_top)
        bm.faces.new(list(reversed(verts_bot)))
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new([verts_bot[k], verts_bot[kn], verts_mid[kn], verts_mid[k]])
            bm.faces.new([verts_mid[k], verts_mid[kn], verts_top[kn], verts_top[k]])


def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    rot_z: float = 0.0,
    rot_x: float = 0.0,
    rot_y: float = 0.0,
    bevel: float = 0.03,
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
    rot_m = Euler((rot_x, rot_y, rot_z), "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center))
    bmesh.ops.transform(tmp, matrix=trans_m @ rot_m, verts=tmp.verts)

    vert_map = {v: bm.verts.new(v.co) for v in tmp.verts}
    for f in tmp.faces:
        bm.faces.new([vert_map[v] for v in f.verts])
    tmp.free()


def add_cylinder(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    r_bot: float,
    r_top: float,
    height: float,
    segments: int = 24,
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
    rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center))
    bmesh.ops.transform(tmp, matrix=trans_m @ rot_m, verts=tmp.verts)
    vert_map = {v: bm.verts.new(v.co) for v in tmp.verts}
    for f in tmp.faces:
        bm.faces.new([vert_map[v] for v in f.verts])
    tmp.free()


def add_ring_band(
    bm: bmesh.types.BMesh,
    r_inner: float,
    r_outer: float,
    z_bot: float,
    z_top: float,
    segments: int = 64,
    cx: float = 0.0,
    cy: float = 0.0,
) -> None:
    step = (2.0 * math.pi) / segments
    ring_bi, ring_bo, ring_ti, ring_to = [], [], [], []
    for i in range(segments):
        a = i * step
        ca, sa = math.cos(a), math.sin(a)
        ring_bi.append(bm.verts.new((cx + r_inner * ca, cy + r_inner * sa, z_bot)))
        ring_bo.append(bm.verts.new((cx + r_outer * ca, cy + r_outer * sa, z_bot)))
        ring_ti.append(bm.verts.new((cx + r_inner * ca, cy + r_inner * sa, z_top)))
        ring_to.append(bm.verts.new((cx + r_outer * ca, cy + r_outer * sa, z_top)))
    for i in range(segments):
        j = (i + 1) % segments
        bm.faces.new([ring_ti[i], ring_to[i], ring_to[j], ring_ti[j]])
        bm.faces.new([ring_bo[i], ring_bi[i], ring_bi[j], ring_bo[j]])
        bm.faces.new([ring_bo[i], ring_bo[j], ring_to[j], ring_to[i]])
        bm.faces.new([ring_bi[j], ring_bi[i], ring_ti[i], ring_ti[j]])


def add_fluted_shaft(
    bm: bmesh.types.BMesh,
    cx: float,
    cy: float,
    z_bot: float,
    z_top: float,
    r_bot: float,
    r_top: float,
    flutes: int = 12,
    flute_depth: float = 0.026,
    tilt_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    """Builds a classical fluted limestone column drum with alternating carved concave grooves."""
    segs = flutes * 2
    step = (2.0 * math.pi) / segs
    mid_z = (z_bot + z_top) * 0.5
    half_h = (z_top - z_bot) * 0.5
    rot_m = Euler(tilt_euler, "XYZ").to_matrix().to_4x4()
    xform = Matrix.Translation(Vector((cx, cy, mid_z))) @ rot_m

    ring_b = []
    ring_t = []
    for i in range(segs):
        a = i * step
        dr = -flute_depth if (i % 2 == 1) else 0.0
        ca, sa = math.cos(a), math.sin(a)
        ring_b.append(bm.verts.new(xform @ Vector(((r_bot + dr) * ca, (r_bot + dr) * sa, -half_h))))
        ring_t.append(bm.verts.new(xform @ Vector(((r_top + dr) * ca, (r_top + dr) * sa, half_h))))

    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new([ring_b[i], ring_b[j], ring_t[j], ring_t[i]])
    bm.faces.new(list(reversed(ring_b)))
    bm.faces.new(ring_t)


def add_folded_swallowtail_banner(
    bm: bmesh.types.BMesh,
    center_top: tuple[float, float, float],
    width: float,
    length: float,
    yaw: float,
    bm_trim: bmesh.types.BMesh | None = None,
) -> None:
    """Builds a deeply rippled crimson cloth banner with vertical folds, swallowtail notch, and gold border trim."""
    cols = 10
    rows = 10
    thickness = 0.026
    rot_m = Euler((0.0, 0.0, yaw), "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center_top))
    xform = trans_m @ rot_m

    front_grid = []
    back_grid = []
    for r in range(rows + 1):
        v_frac = r / rows
        f_row = []
        b_row = []
        for c in range(cols + 1):
            u_frac = c / cols
            lx = (u_frac - 0.5) * width
            # Swallowtail V-notch on the bottom edge (center rises up, outer tips hang down)
            notch = (1.0 - abs(u_frac - 0.5) * 2.0) * 0.44 * (v_frac ** 2)
            lz = -(v_frac * length) + notch
            # Deeper multi-harmonic vertical cloth ripples increasing toward the bottom hem
            fold = (
                math.sin(u_frac * math.pi * 3.0) * 0.048
                + math.sin(u_frac * math.pi * 6.0) * 0.012
            ) * (0.20 + 0.80 * v_frac)
            p_front = xform @ Vector((lx, fold - thickness * 0.5, lz))
            p_back = xform @ Vector((lx, fold + thickness * 0.5, lz))
            f_row.append(bm.verts.new(p_front))
            b_row.append(bm.verts.new(p_back))
        front_grid.append(f_row)
        back_grid.append(b_row)

    for r in range(rows):
        for c in range(cols):
            bm.faces.new([
                front_grid[r][c],
                front_grid[r + 1][c],
                front_grid[r + 1][c + 1],
                front_grid[r][c + 1],
            ])
            bm.faces.new([
                back_grid[r][c + 1],
                back_grid[r + 1][c + 1],
                back_grid[r + 1][c],
                back_grid[r][c],
            ])
    # Side edges
    for r in range(rows):
        bm.faces.new([back_grid[r][0], back_grid[r + 1][0], front_grid[r + 1][0], front_grid[r][0]])
        bm.faces.new([front_grid[r][cols], front_grid[r + 1][cols], back_grid[r + 1][cols], back_grid[r][cols]])
    # Bottom hem
    for c in range(cols):
        bm.faces.new([front_grid[rows][c], back_grid[rows][c], back_grid[rows][c + 1], front_grid[rows][c + 1]])

    # Subtle stitched gold border trim along left/right edges
    if bm_trim is not None:
        for side in (-1.0, 1.0):
            u_trim = 0.08 if side < 0 else 0.92
            lx = (u_trim - 0.5) * width
            for r in range(rows):
                vf0 = r / rows
                vf1 = (r + 1) / rows
                notch0 = (1.0 - abs(u_trim - 0.5) * 2.0) * 0.44 * (vf0 ** 2)
                notch1 = (1.0 - abs(u_trim - 0.5) * 2.0) * 0.44 * (vf1 ** 2)
                lz0 = -(vf0 * length) + notch0
                lz1 = -(vf1 * length) + notch1
                fold_mid = (
                    math.sin(u_trim * math.pi * 3.0) * 0.048
                    + math.sin(u_trim * math.pi * 6.0) * 0.012
                ) * (0.20 + 0.80 * ((vf0 + vf1) * 0.5))
                p_mid = xform @ Vector((lx, fold_mid, (lz0 + lz1) * 0.5))
                add_box(bm_trim, (p_mid.x, p_mid.y, p_mid.z), (0.032, thickness + 0.012, abs(lz1 - lz0) + 0.01), rot_z=yaw, bevel=0.004)


# ---------------------------------------------------------------------------
# Arena Builders
# ---------------------------------------------------------------------------
def build_combat_deck(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    bm_floor = bmesh.new()
    add_cylinder(bm_floor, (0.0, 0.0, -0.62), ARENA_RADIUS + 0.16, ARENA_RADIUS + 0.08, 1.20, segments=64)
    add_cylinder(bm_floor, (0.0, 0.0, -0.025), 1.50, 1.48, 0.05, segments=32)
    add_beveled_ring_wedges(bm_floor, 1.66, 4.50, z_top=0.0, thickness=0.08, segments=16, gap_rad=0.012, bevel_w=0.014, z_jitter=0.003)
    add_beveled_ring_wedges(bm_floor, 4.66, 7.86, z_top=0.0, thickness=0.08, segments=24, gap_rad=0.009, bevel_w=0.014, z_jitter=0.003)
    finalize_mesh("arena_floor_deck", bm_floor, mats["stone_main"], col, uv_scale=0.18)

    bm_inlay = bmesh.new()
    add_ring_band(bm_inlay, 1.50, 1.65, -0.015, 0.004, segments=48)
    add_ring_band(bm_inlay, 4.51, 4.65, -0.015, 0.004, segments=64)
    for sx in (-SPAWN_DISTANCE, SPAWN_DISTANCE):
        add_box(bm_inlay, (sx, 0.0, -0.004), (0.65, 0.14, 0.014), bevel=0.006)
        add_box(bm_inlay, (sx, 0.0, -0.004), (0.14, 0.65, 0.014), bevel=0.006)
    add_box(bm_inlay, (0.0, 0.0, -0.005), (2.95, 0.07, 0.014), bevel=0.004)
    finalize_mesh("arena_center_inlay", bm_inlay, mats["center_inlay"], col, uv_scale=0.5)

    # Forged bronze & royal-gold boundary border at exact r = 8.0m
    bm_rim = bmesh.new()
    add_ring_band(bm_rim, 7.87, 8.03, -0.01, 0.014, segments=72)
    finalize_mesh("arena_boundary_rim", bm_rim, mats["rim_glow"], col, uv_scale=0.5)


def build_perimeter_and_apron(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    bm_curb = bmesh.new()
    add_ring_band(bm_curb, 8.45, 10.65, -1.25, -0.18, segments=64)
    add_ring_band(bm_curb, 10.55, 12.60, -1.65, -0.58, segments=64)

    curb_count = 36
    step = (2.0 * math.pi) / curb_count
    for i in range(curb_count):
        angle = i * step
        deg = math.degrees(angle)
        is_front = 215.0 <= deg <= 325.0
        h = RNG.uniform(0.15, 0.23) if is_front else RNG.uniform(0.24, 0.34)
        w = 1.38
        d = 0.56
        r = 8.34
        cx = r * math.cos(angle)
        cy = r * math.sin(angle)
        add_box(
            bm_curb,
            (cx, cy, h * 0.5 - 0.04),
            (d, w, h),
            rot_z=angle + RNG.uniform(-0.02, 0.02),
            rot_x=RNG.uniform(-0.015, 0.015),
            bevel=0.035,
        )

    finalize_mesh("arena_perimeter_curb", bm_curb, mats["stone_trim"], col, uv_scale=0.28)


def build_ruined_colosseum(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    bm_stone = bmesh.new()
    bm_banners = bmesh.new()
    bm_rods = bmesh.new()
    bm_trim = bmesh.new()

    pillar_specs = [
        (-16.0, 9.35, 2.35, False),
        (14.0, 9.30, 3.25, False),
        (42.0, 9.35, 5.10, True),
        (66.0, 9.40, 5.35, True),
        (90.0, 9.45, 5.45, True),
        (114.0, 9.40, 5.35, True),
        (138.0, 9.35, 5.05, True),
        (166.0, 9.30, 3.10, False),
        (196.0, 9.35, 2.20, False),
    ]

    pillar_tops: list[tuple[float, float, float, float, bool]] = []

    for deg, r, height, intact in pillar_specs:
        ang = math.radians(deg)
        px = r * math.cos(ang)
        py = r * math.sin(ang)

        # Stepped plinth + torus base molding
        add_box(bm_stone, (px, py, 0.02), (1.38, 1.38, 0.44), rot_z=ang, bevel=0.045)
        add_box(bm_stone, (px, py, 0.34), (1.10, 1.10, 0.24), rot_z=ang, bevel=0.035)
        add_cylinder(bm_stone, (px, py, 0.50), 0.49, 0.44, 0.12, segments=16)

        shaft_h = height - 0.56
        drum1_h = shaft_h * 0.52
        drum2_h = shaft_h - drum1_h
        add_fluted_shaft(bm_stone, px, py, 0.56, 0.56 + drum1_h, 0.43, 0.40, flutes=12, flute_depth=0.026)
        add_cylinder(bm_stone, (px, py, 0.56 + drum1_h), 0.44, 0.44, 0.09, segments=16)
        if intact:
            add_fluted_shaft(bm_stone, px, py, 0.56 + drum1_h, 0.56 + shaft_h, 0.40, 0.37, flutes=12, flute_depth=0.024)
            cap_z = 0.56 + shaft_h
            # Carved necking ring + echinus + stepped abacus capital
            add_cylinder(bm_stone, (px, py, cap_z + 0.06), 0.38, 0.48, 0.14, segments=16)
            add_box(bm_stone, (px, py, cap_z + 0.19), (1.02, 1.02, 0.18), rot_z=ang, bevel=0.032)
            add_box(bm_stone, (px, py, cap_z + 0.35), (1.28, 1.28, 0.18), rot_z=ang, bevel=0.035)
            pillar_tops.append((px, py, cap_z + 0.44, ang, True))
        else:
            add_fluted_shaft(
                bm_stone,
                px,
                py,
                0.56 + drum1_h,
                0.56 + drum1_h + drum2_h * 0.88,
                0.40,
                0.33,
                flutes=10,
                flute_depth=0.022,
                tilt_euler=(RNG.uniform(-0.07, 0.07), RNG.uniform(-0.07, 0.07), ang),
            )
            pillar_tops.append((px, py, 0.56 + shaft_h, ang, False))

        for _ in range(2):
            off_a = ang + RNG.uniform(-0.14, 0.14)
            off_r = max(8.75, r + RNG.uniform(-0.45, 0.55))
            rx = off_r * math.cos(off_a)
            ry = off_r * math.sin(off_a)
            sx = RNG.uniform(0.28, 0.62)
            sy = RNG.uniform(0.24, 0.52)
            sz = RNG.uniform(0.18, 0.36)
            add_box(
                bm_stone,
                (rx, ry, sz * 0.5 - 0.16),
                (sx, sy, sz),
                rot_z=RNG.uniform(0, math.pi),
                rot_x=RNG.uniform(-0.18, 0.18),
                rot_y=RNG.uniform(-0.18, 0.18),
                bevel=0.03,
            )

    # Outer stepped parapet & ruined colosseum buttress silhouettes strictly outside r = 10.6m (rear/sides only)
    for deg in range(24, 160, 12):
        ang = math.radians(deg)
        pr = 11.45
        px = pr * math.cos(ang)
        py = pr * math.sin(ang)
        wall_h = 1.45 + 0.65 * math.sin(math.radians(deg)) + RNG.uniform(-0.22, 0.25)
        add_box(bm_stone, (px, py, wall_h * 0.5 - 0.55), (0.82, 2.25, wall_h), rot_z=ang, bevel=0.05)
        # Occasional stepped outer merlon / ruined pier silhouette
        if deg % 24 == 0:
            pier_h = wall_h + RNG.uniform(0.75, 1.45)
            add_box(bm_stone, (px, py, pier_h * 0.5 - 0.55), (0.98, 0.92, pier_h), rot_z=ang, bevel=0.045)

    lintel_pairs = [(2, 3), (3, 4), (4, 5), (5, 6)]
    for i0, i1 in lintel_pairs:
        p0 = pillar_tops[i0]
        p1 = pillar_tops[i1]
        mid_x = (p0[0] + p1[0]) * 0.5
        mid_y = (p0[1] + p1[1]) * 0.5
        mid_z = min(p0[2], p1[2]) + 0.24
        span = math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + 0.85
        yaw = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        add_box(bm_stone, (mid_x, mid_y, mid_z), (span, 0.78, 0.48), rot_z=yaw, bevel=0.04)
        add_box(bm_stone, (mid_x, mid_y, mid_z + 0.30), (span + 0.15, 0.94, 0.16), rot_z=yaw, bevel=0.025)

        # Hang 2 crimson folded swallowtail war banners on wrought-iron crossbars with finials
        if (i0, i1) in ((3, 4), (4, 5)):
            b_r = math.hypot(mid_x, mid_y) + 0.08
            b_ang = math.atan2(mid_y, mid_x)
            bx = b_r * math.cos(b_ang)
            by = b_r * math.sin(b_ang)
            rod_z = mid_z - 0.34
            add_box(bm_rods, (bx, by, rod_z), (1.36, 0.06, 0.06), rot_z=yaw, bevel=0.012)
            # Forged spear-cap finials on both ends of crossbar
            for end_s in (-0.70, 0.70):
                fx = bx + end_s * math.cos(yaw)
                fy = by + end_s * math.sin(yaw)
                add_cylinder(
                    bm_rods,
                    (fx, fy, rod_z),
                    0.048,
                    0.010,
                    0.14,
                    segments=8,
                    rot_euler=(0.0, math.pi * 0.5 if end_s > 0 else -math.pi * 0.5, yaw),
                )
            add_box(bm_rods, (bx - 0.42 * math.cos(yaw), by - 0.42 * math.sin(yaw), rod_z + 0.14), (0.05, 0.05, 0.24), rot_z=yaw, bevel=0.008)
            add_box(bm_rods, (bx + 0.42 * math.cos(yaw), by + 0.42 * math.sin(yaw), rod_z + 0.14), (0.05, 0.05, 0.24), rot_z=yaw, bevel=0.008)
            # Rippled crimson swallowtail cloth panel with stitched gold border trim
            add_folded_swallowtail_banner(bm_banners, (bx, by, rod_z - 0.02), width=1.06, length=2.45, yaw=yaw, bm_trim=bm_trim)

    finalize_mesh("arena_colosseum_ruins", bm_stone, mats["stone_trim"], col, uv_scale=0.22)
    finalize_mesh("arena_banner_rods", bm_rods, mats["forged_iron"], col, uv_scale=0.6)
    finalize_mesh("arena_banner_trim", bm_trim, mats["rim_glow"], col, uv_scale=0.8)
    finalize_mesh("arena_war_banners", bm_banners, mats["banner_cloth"], col, uv_scale=0.45, smooth=True)


def build_fire_braziers(
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[float, float, float]]:
    bm_ped = bmesh.new()
    bm_iron = bmesh.new()
    bm_embers = bmesh.new()

    brazier_angles_deg = [-26.0, 26.0, 74.0, 106.0, 154.0, 206.0]
    ember_world_positions: list[tuple[float, float, float]] = []

    for deg in brazier_angles_deg:
        ang = math.radians(deg)
        r = 8.72
        bx = r * math.cos(ang)
        by = r * math.sin(ang)

        # Octagonal limestone pedestal
        add_cylinder(bm_ped, (bx, by, 0.24), 0.52, 0.44, 0.56, segments=8)
        add_cylinder(bm_ped, (bx, by, 0.56), 0.48, 0.48, 0.10, segments=8)

        # 3 angled wrought-iron tripod legs
        for k in range(3):
            la = ang + k * (2.0 * math.pi / 3.0)
            lx = bx + 0.26 * math.cos(la)
            ly = by + 0.26 * math.sin(la)
            add_box(bm_iron, (lx, ly, 0.86), (0.08, 0.08, 0.58), rot_z=la, rot_y=0.22, bevel=0.012)

        # Wrought-iron fire bowl with beveled outer rim + riveted reinforcing band
        add_cylinder(bm_iron, (bx, by, 1.18), 0.22, 0.52, 0.34, segments=16)
        add_ring_band(bm_iron, 0.44, 0.57, 1.32, 1.40, segments=16, cx=bx, cy=by)
        add_ring_band(bm_iron, 0.36, 0.46, 1.15, 1.21, segments=16, cx=bx, cy=by)
        for r_idx in range(8):
            ra = ang + r_idx * (2.0 * math.pi / 8.0)
            add_box(
                bm_iron,
                (bx + 0.57 * math.cos(ra), by + 0.57 * math.sin(ra), 1.36),
                (0.035, 0.035, 0.035),
                rot_z=ra,
                bevel=0.008,
            )

        # Sculpted charred coal & glowing ember bed (ZERO white plastic cones!)
        add_cylinder(bm_embers, (bx, by, 1.31), 0.42, 0.34, 0.12, segments=12)
        for c_idx in range(11):
            ca = ang + c_idx * (2.0 * math.pi / 11.0) + RNG.uniform(-0.25, 0.25)
            cr = 0.0 if c_idx == 0 else RNG.uniform(0.08, 0.30)
            cz = 1.40 if c_idx == 0 else RNG.uniform(1.34, 1.41)
            sx = RNG.uniform(0.11, 0.18)
            sy = RNG.uniform(0.10, 0.16)
            sz = RNG.uniform(0.08, 0.14)
            add_box(
                bm_embers,
                (bx + cr * math.cos(ca), by + cr * math.sin(ca), cz),
                (sx, sy, sz),
                rot_z=RNG.uniform(0, math.pi),
                rot_x=RNG.uniform(-0.5, 0.5),
                rot_y=RNG.uniform(-0.5, 0.5),
                bevel=0.025,
            )

        ember_world_positions.append((bx, by, 1.55))

    finalize_mesh("arena_brazier_pedestals", bm_ped, mats["stone_trim"], col, uv_scale=0.45)
    finalize_mesh("arena_brazier_iron", bm_iron, mats["forged_iron"], col, uv_scale=0.6)
    finalize_mesh("arena_brazier_embers", bm_embers, mats["brazier_ember"], col, uv_scale=1.8)
    return ember_world_positions


# ---------------------------------------------------------------------------
# Golden-Hour Daylight Studio (excluded from GLB)
# ---------------------------------------------------------------------------
def setup_proof_studio(
    ember_positions: list[tuple[float, float, float]],
    studio_col: bpy.types.Collection,
) -> dict[str, bpy.types.Object]:
    scene = bpy.context.scene

    # Bright warm afternoon sky gradient (#7da8cc zenith -> #dfd2be sunlit horizon haze)
    world = bpy.data.worlds.new("ClashforgeDaylightWorld")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.05
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.76, 0.68, 0.55, 1.0)  # warm sunlit horizon
    ramp.color_ramp.elements[1].position = 0.55
    ramp.color_ramp.elements[1].color = (0.24, 0.42, 0.64, 1.0)  # soft cerulean zenith
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    # Primary golden-hour afternoon Sun lamp (elevation ~34°, warm #fff1d6, crisp pillar shadows)
    sun_data = bpy.data.lights.new("Sun_GoldenHour", type="SUN")
    sun_data.energy = 4.2
    sun_data.color = (1.0, 0.93, 0.80)
    sun_data.angle = math.radians(2.2)
    sun_obj = bpy.data.objects.new("Sun_GoldenHour", sun_data)
    sun_obj.rotation_euler = Euler((math.radians(56), math.radians(10), math.radians(-42)), "XYZ")
    studio_col.objects.link(sun_obj)

    # Gentle cool sky bounce fill so shaded stone stays rich warm-cool grey-tan
    fill_data = bpy.data.lights.new("Sky_BounceFill", type="SUN")
    fill_data.energy = 0.65
    fill_data.color = (0.78, 0.88, 0.98)
    fill_obj = bpy.data.objects.new("Sky_BounceFill", fill_data)
    fill_obj.rotation_euler = Euler((math.radians(48), math.radians(-15), math.radians(135)), "XYZ")
    studio_col.objects.link(fill_obj)

    # Subtle localized warm glow over ember beds
    for idx, (fx, fy, fz) in enumerate(ember_positions):
        pt = bpy.data.lights.new(f"EmberGlow_{idx}", type="POINT")
        pt.energy = 45.0
        pt.color = (1.0, 0.42, 0.10)
        pt.shadow_soft_size = 0.35
        pt_obj = bpy.data.objects.new(f"EmberGlow_{idx}", pt)
        pt_obj.location = (fx, fy, fz)
        studio_col.objects.link(pt_obj)

    def make_camera(name: str, loc: tuple[float, float, float], target: tuple[float, float, float], lens: float):
        cam_data = bpy.data.cameras.new(name)
        cam_data.lens = lens
        cam_data.clip_start = 0.1
        cam_data.clip_end = 120.0
        cam_obj = bpy.data.objects.new(name, cam_data)
        cam_obj.location = Vector(loc)
        direction = Vector(target) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        studio_col.objects.link(cam_obj)
        return cam_obj

    cameras = {
        "hero": make_camera("Cam_Hero_3Quarter", (0.0, -13.2, 8.6), (0.0, 1.2, 1.0), lens=28.0),
        "overhead": make_camera("Cam_Overhead_Layout", (0.0, -1.5, 24.5), (0.0, 0.5, 0.0), lens=32.0),
        "closeup": make_camera("Cam_Closeup_Brazier", (4.8, -5.8, 2.35), (8.2, -3.5, 0.95), lens=44.0),
    }

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.0

    return cameras


def export_arena_glb(arena_col: bpy.types.Collection) -> None:
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in arena_col.objects:
        obj.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_lights=False,
        export_cameras=False,
        export_draco_mesh_compression_enable=False,
    )

    total_tris = 0
    mesh_count = 0
    mat_names = set()
    min_co = Vector((1e9, 1e9, 1e9))
    max_co = Vector((-1e9, -1e9, -1e9))

    for obj in arena_col.objects:
        if obj.type != "MESH":
            continue
        mesh_count += 1
        mesh = obj.data
        mesh.calc_loop_triangles()
        total_tris += len(mesh.loop_triangles)
        for m in mesh.materials:
            if m:
                mat_names.add(m.name)
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_co.x = min(min_co.x, wc.x)
            min_co.y = min(min_co.y, wc.y)
            min_co.z = min(min_co.z, wc.z)
            max_co.x = max(max_co.x, wc.x)
            max_co.y = max(max_co.y, wc.y)
            max_co.z = max(max_co.z, wc.z)

    size_bytes = os.path.getsize(GLB_OUT)
    print("=== ARENA GLB METRICS (SUNLIT MEDIEVAL) ===")
    print(f"Path: {GLB_OUT}")
    print(f"File size: {size_bytes} bytes ({size_bytes / 1024:.1f} KB / {size_bytes / (1024 * 1024):.2f} MB)")
    print(f"Meshes: {mesh_count}")
    print(f"Triangles: {total_tris}")
    print(f"Materials ({len(mat_names)}): {sorted(mat_names)}")
    print(
        f"Blender BBox: X[{min_co.x:.2f}, {max_co.x:.2f}] Y[{min_co.y:.2f}, {max_co.y:.2f}] Z[{min_co.z:.2f}, {max_co.z:.2f}]"
    )
    print("Playable deck top surface: Z = 0.00 m (Three.js Y = 0.00 m), radius = 8.00 m")


def main() -> None:
    clear_scene()
    arena_col = get_or_create_collection("ArenaGeometry")
    studio_col = get_or_create_collection("ProofStudio")

    mats = build_materials()
    build_combat_deck(mats, arena_col)
    build_perimeter_and_apron(mats, arena_col)
    build_ruined_colosseum(mats, arena_col)
    ember_positions = build_fire_braziers(mats, arena_col)
    cameras = setup_proof_studio(ember_positions, studio_col)

    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved master scene: {BLEND_OUT}")

    if not SKIP_RENDERS:
        os.makedirs(RENDER_DIR, exist_ok=True)
        render_jobs = [
            ("hero", os.path.join(RENDER_DIR, "arena_hero_3quarter.png")),
            ("overhead", os.path.join(RENDER_DIR, "arena_overhead_layout.png")),
            ("closeup", os.path.join(RENDER_DIR, "arena_closeup_brazier_floor.png")),
        ]
        scene = bpy.context.scene
        for key, out_path in render_jobs:
            scene.camera = cameras[key]
            scene.render.filepath = out_path
            bpy.ops.render.render(write_still=True)
            print(f"Rendered: {out_path}")

    if EXPORT_GLB:
        export_arena_glb(arena_col)


if __name__ == "__main__":
    main()
