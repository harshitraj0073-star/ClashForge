"""
ClashForge — Arena 02: Frostfall Citadel (2K PBR Upgrade, T4-Ready)
Reproducible Blender 5.3.1 headless generator using repo-relative paths.

Generates:
  - blender/frostfall/textures/*.png (4x 2K PBR sets: albedo, roughness, normal)
  - blender/frostfall/FROSTFALL_CITADEL_MASTER.blend (all textures packed for Colab T4)
  - blender/frostfall/FROSTFALL_CITADEL_EXPORT.blend (runtime-safe Principled BSDF)
  - apps/web/public/models/frostfall_citadel.glb (target 4.5-7.0 MB, <= 8.0 MB)
  - blender/frostfall/renders/*.png (6 Eevee proof renders)

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python \
    blender/scripts/build_frostfall_citadel.py -- --export-glb
"""

import math
import random
import sys
from pathlib import Path
import bmesh
import bpy
import numpy as np
from mathutils import Vector

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = REPO_ROOT / "blender" / "frostfall"
TEX_DIR = OUT_DIR / "textures"
RENDER_DIR = OUT_DIR / "renders"
MASTER_BLEND = OUT_DIR / "FROSTFALL_CITADEL_MASTER.blend"
EXPORT_BLEND = OUT_DIR / "FROSTFALL_CITADEL_EXPORT.blend"
GLB_OUT = REPO_ROOT / "apps" / "web" / "public" / "models" / "frostfall_citadel.glb"
FIGHTER_GLB = REPO_ROOT / "apps" / "web" / "public" / "models" / "fighter.glb"

for d in (OUT_DIR, TEX_DIR, RENDER_DIR, GLB_OUT.parent):
    d.mkdir(parents=True, exist_ok=True)

EXPORT_GLB = "--export-glb" in sys.argv
SKIP_RENDERS = "--skip-renders" in sys.argv
TEX_RES = 2048

ARENA_RADIUS = 8.0
SPAWN_DISTANCE = 3.2


def hex_to_srgb(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def hex_to_lin(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    def conv(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = hex_to_srgb(hex_str)
    return (conv(r), conv(g), conv(b), alpha)


# ---------------------------------------------------------------------------
# Fast Seamless 2K Procedural PBR Texture Synthesizer (numpy + Blender Image)
# ---------------------------------------------------------------------------
def _tileable_fbm(res: int, octaves: int = 4, base_freq: int = 8, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((res, res), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    for o in range(octaves):
        freq = base_freq * (2 ** o)
        grid = rng.random((freq, freq), dtype=np.float32)
        # Upsample bilinearly with wrap
        ys = (np.arange(res, dtype=np.float32) * freq / res)
        xs = (np.arange(res, dtype=np.float32) * freq / res)
        y0 = np.floor(ys).astype(np.int32) % freq
        x0 = np.floor(xs).astype(np.int32) % freq
        y1 = (y0 + 1) % freq
        x1 = (x0 + 1) % freq
        fy = (ys - np.floor(ys))[:, None]
        fx = (xs - np.floor(xs))[None, :]
        # Smoothstep
        fy = fy * fy * (3.0 - 2.0 * fy)
        fx = fx * fx * (3.0 - 2.0 * fx)
        v00 = grid[y0[:, None], x0[None, :]]
        v10 = grid[y0[:, None], x1[None, :]]
        v01 = grid[y1[:, None], x0[None, :]]
        v11 = grid[y1[:, None], x1[None, :]]
        layer = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy
        acc += layer * amp
        norm += amp
        amp *= 0.5
    return acc / max(norm, 1e-6)


def _height_to_normal(height: np.ndarray, strength: float = 3.0) -> np.ndarray:
    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * strength
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * strength
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(gx * gx + gy * gy + nz * nz)
    nx = (-gx * inv_len) * 0.5 + 0.5
    ny = (gy * inv_len) * 0.5 + 0.5
    nz = (nz * inv_len) * 0.5 + 0.5
    return np.stack([nx, ny, nz], axis=-1)


def _save_png(arr_rgb: np.ndarray, path: Path, is_non_color: bool = False) -> bpy.types.Image:
    h, w, _ = arr_rgb.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(arr_rgb, 0.0, 1.0)
    img = bpy.data.images.new(name=path.stem, width=w, height=h, alpha=False)
    img.colorspace_settings.name = "Non-Color" if is_non_color else "sRGB"
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    return img


def _save_gray_png(arr: np.ndarray, path: Path) -> bpy.types.Image:
    rgb = np.stack([arr, arr, arr], axis=-1)
    return _save_png(rgb, path, is_non_color=True)


def generate_pbr_sets(res: int = TEX_RES) -> dict[str, dict[str, bpy.types.Image]]:
    print(f"Generating 4x {res}x{res} PBR texture sets...")
    sets: dict[str, dict[str, bpy.types.Image]] = {}

    u = np.linspace(0.0, 1.0, res, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, res, endpoint=False, dtype=np.float32)[:, None]

    # 1. Nordic Flagstone Floor (cracked dark stone + subtle frost seams)
    fbm1 = _tileable_fbm(res, octaves=4, base_freq=8, seed=11)
    rows, cols = 8, 8
    row_id = np.floor(v * rows)
    u_shift = (u + 0.5 * (row_id % 2) / cols) % 1.0
    cell_u = (u_shift * cols) % 1.0
    cell_v = (v * rows) % 1.0
    seam_u = np.minimum(cell_u, 1.0 - cell_u)
    seam_v = np.minimum(cell_v, 1.0 - cell_v)
    seam = np.clip(np.minimum(seam_u, seam_v) / 0.045, 0.0, 1.0)
    height = np.clip(seam * (0.65 + 0.35 * fbm1), 0.0, 1.0)
    # Frost accumulates slightly inside mortar seams
    frost = np.clip((1.0 - seam) * 0.8 + (fbm1 - 0.62) * 1.4, 0.0, 1.0) * 0.45
    c_dark = np.array(hex_to_srgb("#11253B"), dtype=np.float32)
    c_mid = np.array(hex_to_srgb("#274766"), dtype=np.float32)
    c_snow = np.array(hex_to_srgb("#D8ECFF"), dtype=np.float32)
    albedo = c_dark * (1.0 - fbm1[..., None]) + c_mid * fbm1[..., None]
    albedo = albedo * (1.0 - frost[..., None]) + c_snow * frost[..., None]
    rough = np.clip(0.55 + 0.32 * (1.0 - fbm1) + 0.15 * frost, 0.35, 0.96)
    sets["floor"] = {
        "albedo": _save_png(albedo, TEX_DIR / "nordic_floor_albedo.png"),
        "rough": _save_gray_png(rough, TEX_DIR / "nordic_floor_rough.png"),
        "normal": _save_png(_height_to_normal(height, 4.5), TEX_DIR / "nordic_floor_normal.png", True),
    }

    # 2. Weathered Silver-Grey Ashlar Masonry
    fbm2 = _tileable_fbm(res, octaves=4, base_freq=10, seed=23)
    ar, ac = 12, 6
    a_row = np.floor(v * ar)
    au = ((u + 0.5 * (a_row % 2) / ac) % 1.0) * ac
    av = v * ar
    su = np.minimum(au % 1.0, 1.0 - (au % 1.0))
    sv = np.minimum(av % 1.0, 1.0 - (av % 1.0))
    m_seam = np.clip(np.minimum(su, sv) / 0.04, 0.0, 1.0)
    m_height = np.clip(m_seam * (0.6 + 0.4 * fbm2), 0.0, 1.0)
    c_s0 = np.array(hex_to_srgb("#55687A"), dtype=np.float32)
    c_s1 = np.array(hex_to_srgb("#9EB0C0"), dtype=np.float32)
    m_alb = c_s0 * (1.0 - fbm2[..., None]) + c_s1 * fbm2[..., None]
    m_alb *= (0.72 + 0.28 * m_seam[..., None])
    m_rough = np.clip(0.68 + 0.25 * (1.0 - fbm2), 0.45, 0.95)
    sets["masonry"] = {
        "albedo": _save_png(m_alb, TEX_DIR / "ashlar_masonry_albedo.png"),
        "rough": _save_gray_png(m_rough, TEX_DIR / "ashlar_masonry_rough.png"),
        "normal": _save_png(_height_to_normal(m_height, 5.0), TEX_DIR / "ashlar_masonry_normal.png", True),
    }

    # 3. Striated Glacier Ice
    fbm3 = _tileable_fbm(res, octaves=4, base_freq=6, seed=37)
    stripes = 0.5 + 0.5 * np.sin((u * 18.0 + fbm3 * 2.2) * math.tau)
    i_height = np.clip(0.55 * stripes + 0.45 * fbm3, 0.0, 1.0)
    c_i0 = np.array(hex_to_srgb("#1E5D8C"), dtype=np.float32)
    c_i1 = np.array(hex_to_srgb("#B9E8FF"), dtype=np.float32)
    i_alb = c_i0 * (1.0 - i_height[..., None]) + c_i1 * i_height[..., None]
    i_rough = np.clip(0.12 + 0.26 * (1.0 - stripes), 0.08, 0.48)
    sets["ice"] = {
        "albedo": _save_png(i_alb, TEX_DIR / "glacier_ice_albedo.png"),
        "rough": _save_gray_png(i_rough, TEX_DIR / "glacier_ice_rough.png"),
        "normal": _save_png(_height_to_normal(i_height, 3.8), TEX_DIR / "glacier_ice_normal.png", True),
    }

    # 4. Compacted Snow
    fbm4 = _tileable_fbm(res, octaves=4, base_freq=12, seed=53)
    c_n0 = np.array(hex_to_srgb("#C9E0F2"), dtype=np.float32)
    c_n1 = np.array(hex_to_srgb("#F5FAFF"), dtype=np.float32)
    n_alb = c_n0 * (1.0 - fbm4[..., None]) + c_n1 * fbm4[..., None]
    n_rough = np.clip(0.76 + 0.2 * (1.0 - fbm4), 0.62, 0.98)
    sets["snow"] = {
        "albedo": _save_png(n_alb, TEX_DIR / "compacted_snow_albedo.png"),
        "rough": _save_gray_png(n_rough, TEX_DIR / "compacted_snow_rough.png"),
        "normal": _save_png(_height_to_normal(fbm4, 2.2), TEX_DIR / "compacted_snow_normal.png", True),
    }

    return sets


def make_textured_mat(
    name: str,
    tex_set: dict[str, bpy.types.Image],
    metallic: float = 0.06,
    normal_strength: float = 1.0,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        return mat

    tex_alb = nt.nodes.new("ShaderNodeTexImage")
    tex_alb.image = tex_set["albedo"]
    tex_alb.location = (-450, 260)
    nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = tex_set["rough"]
    tex_r.location = (-450, -20)
    nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = tex_set["normal"]
    tex_n.location = (-450, -300)
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.location = (-180, -300)
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_solid_mat(
    name: str,
    hex_color: str,
    roughness: float = 0.72,
    metallic: float = 0.08,
    emission_hex: str | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = hex_to_lin(hex_color)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission_hex and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = hex_to_lin(emission_hex)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Geometry Helpers (with clean Box UVs for crisp 2K texture tiling)
# ---------------------------------------------------------------------------
def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_collection(name: str) -> bpy.types.Collection:
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_obj(obj: bpy.types.Object, col: bpy.types.Collection) -> bpy.types.Object:
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def apply_box_uv(bm: bmesh.types.BMesh, scale: float = 0.25) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv_layer].uv = (co.x * scale, co.z * scale)


def finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    loc: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    uv_scale: float = 0.25,
    bevel: float = 0.0,
) -> bpy.types.Object:
    if bevel > 0.0 and len(bm.edges) > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    return link_obj(obj, col)


def add_box(
    name: str,
    size: tuple[float, float, float],
    loc: tuple[float, float, float],
    rot: tuple[float, float, float],
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    bevel: float = 0.03,
    uv_scale: float = 0.24,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return finalize_mesh(name, bm, mat, col, loc, rot, uv_scale=uv_scale, bevel=bevel)


def add_cone(
    name: str,
    r_top: float,
    r_bot: float,
    depth: float,
    loc: tuple[float, float, float],
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    segs: int = 32,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    uv_scale: float = 0.22,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=depth,
    )
    return finalize_mesh(name, bm, mat, col, loc, rot, uv_scale=uv_scale, bevel=bevel)


def add_ring(
    name: str,
    inner_r: float,
    outer_r: float,
    height: float,
    z_bot: float,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    segs: int = 64,
    bevel: float = 0.012,
    uv_scale: float = 0.28,
) -> bpy.types.Object:
    bm = bmesh.new()
    for i in range(segs):
        a0 = (i / segs) * math.tau
        a1 = ((i + 1) / segs) * math.tau
        c0, s0 = math.cos(a0), math.sin(a0)
        c1, s1 = math.cos(a1), math.sin(a1)
        v0 = bm.verts.new((c0 * inner_r, s0 * inner_r, z_bot))
        v1 = bm.verts.new((c0 * outer_r, s0 * outer_r, z_bot))
        v2 = bm.verts.new((c1 * outer_r, s1 * outer_r, z_bot))
        v3 = bm.verts.new((c1 * inner_r, s1 * inner_r, z_bot))
        v4 = bm.verts.new((c0 * inner_r, s0 * inner_r, z_bot + height))
        v5 = bm.verts.new((c0 * outer_r, s0 * outer_r, z_bot + height))
        v6 = bm.verts.new((c1 * outer_r, s1 * outer_r, z_bot + height))
        v7 = bm.verts.new((c1 * inner_r, s1 * inner_r, z_bot + height))
        bm.faces.new((v4, v5, v6, v7))
        bm.faces.new((v1, v2, v6, v5))
        bm.faces.new((v3, v0, v4, v7))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    return finalize_mesh(name, bm, mat, col, uv_scale=uv_scale, bevel=bevel)


# ---------------------------------------------------------------------------
# Environment Builders
# ---------------------------------------------------------------------------
def build_combat_floor(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    add_cone("ff_combat_deck", ARENA_RADIUS + 0.05, ARENA_RADIUS + 0.9, 1.2, (0, 0, -0.6), mats["floor"], col, segs=64, uv_scale=0.18)
    # Beveled concentric rune rings & central cyan glyph
    add_ring("ff_rune_outer", 4.38, 4.66, 0.018, 0.0, mats["masonry"], col, 64, bevel=0.006)
    add_ring("ff_rune_mid", 3.10, 3.24, 0.014, 0.0, mats["rune_glow"], col, 64, bevel=0.004)
    add_ring("ff_rune_inner", 1.80, 1.98, 0.02, 0.0, mats["rune_glow"], col, 48, bevel=0.005)
    add_ring("ff_center_glyph", 0.52, 0.72, 0.022, 0.0, mats["rune_glow"], col, 32, bevel=0.005)
    # Subtle frosted edge ring strictly outside r = 6.2 m
    add_ring("ff_frost_edge", 6.55, 8.02, 0.012, 0.0, mats["snow"], col, 64, bevel=0.0)
    # Radial stone spokes
    for i in range(8):
        ang = (i / 8) * math.tau
        r = 6.1
        add_box(f"ff_floor_spoke_{i}", (2.6, 0.18, 0.018), (math.cos(ang) * r, math.sin(ang) * r, 0.009), (0, 0, ang), mats["masonry"], col, bevel=0.005)
    # Outer curb strictly >= 8.2 m
    add_ring("ff_outer_curb", 8.2, 9.5, 0.38, -0.05, mats["masonry"], col, 64, bevel=0.04)
    add_ring("ff_outer_curb_snow", 8.38, 9.42, 0.10, 0.32, mats["snow"], col, 64, bevel=0.03)


def build_outer_architecture(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    rng = random.Random(2026)
    add_ring("ff_outer_terrace", 9.3, 14.5, 1.0, -1.15, mats["stone_navy"], col, 48, bevel=0.06)
    add_ring("ff_outer_snow_bank", 9.45, 14.1, 0.16, -0.18, mats["snow"], col, 48, bevel=0.04)

    wall_angles = [18, 42, 66, 90, 114, 138, 162, 198, 222, 318, 342]
    for idx, deg in enumerate(wall_angles):
        rad = math.radians(deg)
        r = 12.6
        h = 4.9 + (1.7 if 40 <= deg <= 140 else 0.0)
        x, y = math.cos(rad) * r, math.sin(rad) * r
        add_box(f"ff_wall_{idx}", (1.35, 4.4, h), (x, y, h * 0.5 - 0.3), (0, 0, rad), mats["masonry"], col, bevel=0.05)
        add_box(f"ff_wall_snow_{idx}", (1.52, 4.58, 0.30), (x, y, h - 0.14), (0, 0, rad), mats["snow"], col, bevel=0.06)
        # Crenellations / battlements
        for m in (-1.4, 0.0, 1.4):
            mx = x - math.sin(rad) * m
            my = y + math.cos(rad) * m
            add_box(f"ff_merlon_{idx}_{m:+.0f}", (0.72, 0.72, 0.95), (mx, my, h + 0.35), (0, 0, rad), mats["masonry"], col, bevel=0.04)
            add_box(f"ff_merlon_snow_{idx}_{m:+.0f}", (0.78, 0.78, 0.18), (mx, my, h + 0.86), (0, 0, rad), mats["snow"], col, bevel=0.04)
        # Stepped buttress
        bx, by = math.cos(rad) * (r - 0.92), math.sin(rad) * (r - 0.92)
        add_box(f"ff_buttress_base_{idx}", (1.1, 1.05, h * 0.45), (bx, by, h * 0.22 - 0.3), (0, 0, rad), mats["stone_navy"], col, bevel=0.04)
        add_box(f"ff_buttress_top_{idx}", (0.72, 0.86, h * 0.42), (bx, by, h * 0.62 - 0.3), (0, 0, rad), mats["masonry"], col, bevel=0.04)

    # Jagged multi-ridge snow-capped mountains behind the fortress
    for i in range(11):
        ang = math.radians(15 + i * 15.0)
        dist = 25.0 + rng.uniform(-2.0, 5.0)
        h = 14.0 + rng.uniform(0.0, 12.0)
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=7, radius1=rng.uniform(5.2, 8.2), radius2=0.45, depth=h)
        for v in bm.verts:
            if v.co.z < h * 0.42:
                v.co.x += rng.uniform(-0.85, 0.85)
                v.co.y += rng.uniform(-0.85, 0.85)
        finalize_mesh(f"ff_mountain_{i}", bm, mats["stone_navy"], col, (math.cos(ang) * dist, math.sin(ang) * dist, h * 0.5 - 2.2), uv_scale=0.08)
        add_cone(f"ff_mountain_snow_{i}", 0.35, rng.uniform(2.2, 3.4), h * 0.38, (math.cos(ang) * dist, math.sin(ang) * dist, h * 0.81 - 2.2), mats["snow"], col, segs=7, uv_scale=0.14)


def build_towers(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    specs = [(52, 13.8, 9.6, 1.55), (128, 13.8, 11.0, 1.7), (212, 14.2, 7.8, 1.35), (328, 14.2, 8.5, 1.42)]
    for i, (deg, r, h, rad_w) in enumerate(specs):
        ang = math.radians(deg)
        x, y = math.cos(ang) * r, math.sin(ang) * r
        add_cone(f"ff_tower_body_{i}", rad_w, rad_w * 1.12, h, (x, y, h * 0.5 - 0.5), mats["masonry"], col, segs=8, bevel=0.04)
        # Timber bracket band under eaves
        add_cone(f"ff_tower_band_{i}", rad_w * 1.16, rad_w * 1.08, 0.42, (x, y, h - 0.35), mats["wood"], col, segs=8, bevel=0.02)
        # Pitched shingled roof + snow cap
        add_cone(f"ff_tower_roof_{i}", 0.12, rad_w * 1.42, 3.1, (x, y, h + 1.05), mats["stone_navy"], col, segs=8, bevel=0.03)
        add_cone(f"ff_tower_roof_snow_{i}", 0.14, rad_w * 1.24, 1.3, (x, y, h + 1.72), mats["snow"], col, segs=8, bevel=0.03)
        # Icicle eaves
        for k in range(6):
            ka = (k / 6) * math.tau
            ix = x + math.cos(ka) * rad_w * 1.32
            iy = y + math.sin(ka) * rad_w * 1.32
            add_cone(f"ff_tower_icicle_{i}_{k}", 0.12, 0.02, 0.65, (ix, iy, h - 0.65), mats["ice"], col, segs=5)
        # Recessed stone-framed amber lancet window facing arena center
        wx = math.cos(ang) * (r - rad_w * 0.96)
        wy = math.sin(ang) * (r - rad_w * 0.96)
        add_box(f"ff_tower_win_frame_{i}", (0.28, 0.86, 1.5), (wx, wy, h * 0.62), (0, 0, ang), mats["stone_navy"], col, bevel=0.03)
        add_box(f"ff_tower_window_{i}", (0.18, 0.48, 1.12), (wx - math.cos(ang) * 0.08, wy - math.sin(ang) * 0.08, h * 0.62), (0, 0, ang), mats["tower_window"], col, bevel=0.01)


def build_frozen_waterfalls(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    for i, deg in enumerate([78, 102]):
        ang = math.radians(deg)
        r = 11.75
        x, y = math.cos(ang) * r, math.sin(ang) * r
        # Multi-layered curved glacier sheets
        for layer, (w, h, offset) in enumerate([(2.4, 6.4, 0.0), (1.6, 5.2, -0.22), (0.95, 4.0, -0.38)]):
            lx = x + math.cos(ang) * offset
            ly = y + math.sin(ang) * offset
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(0.24, w, h), verts=bm.verts)
            bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=2, use_grid_fill=True)
            for v in bm.verts:
                v.co.x += math.sin(v.co.z * 0.9 + layer) * 0.14
            finalize_mesh(f"ff_waterfall_{i}_{layer}", bm, mats["ice"], col, (lx, ly, h * 0.46), (0, 0, ang), uv_scale=0.35)
        for s in (-0.95, -0.35, 0.35, 0.95):
            tx, ty = x - math.sin(ang) * s, y + math.cos(ang) * s
            add_cone(f"ff_icicle_{i}_{s:+.2f}", 0.24, 0.03, 2.4 + abs(s) * 0.8, (tx, ty, 4.5), mats["ice"], col, segs=6)


def build_warrior_statues(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    for i, deg in enumerate([64, 116]):
        ang = math.radians(deg)
        r = 9.95
        x, y = math.cos(ang) * r, math.sin(ang) * r
        inward = ang + math.pi
        # Beveled stepped plinth
        add_box(f"ff_statue_plinth_b_{i}", (1.35, 1.35, 0.48), (x, y, 0.24), (0, 0, inward), mats["stone_navy"], col, bevel=0.04)
        add_box(f"ff_statue_plinth_t_{i}", (1.05, 1.05, 0.44), (x, y, 0.70), (0, 0, inward), mats["masonry"], col, bevel=0.04)
        # Cloaked armored guardian silhouette
        add_cone(f"ff_statue_skirt_{i}", 0.34, 0.56, 1.05, (x, y, 1.42), mats["stone_navy"], col, segs=8, bevel=0.02)
        add_box(f"ff_statue_cuirass_{i}", (0.56, 0.72, 0.92), (x, y, 2.18), (0, 0, inward), mats["masonry"], col, bevel=0.05)
        add_box(f"ff_statue_cape_{i}", (0.20, 0.90, 1.65), (x - math.cos(inward) * 0.36, y - math.sin(inward) * 0.36, 1.82), (0, 0, inward), mats["stone_navy"], col, bevel=0.04)
        for s in (-0.48, 0.48):
            px, py = x - math.sin(inward) * s, y + math.cos(inward) * s
            add_cone(f"ff_statue_pauldron_{i}_{'l' if s < 0 else 'r'}", 0.16, 0.28, 0.34, (px, py, 2.52), mats["masonry"], col, segs=8, bevel=0.02)
        add_cone(f"ff_statue_helm_{i}", 0.18, 0.25, 0.52, (x, y, 2.94), mats["masonry"], col, segs=8, bevel=0.02)
        # Grounded stone greatsword
        sx, sy = x + math.cos(inward) * 0.52, y + math.sin(inward) * 0.52
        add_box(f"ff_statue_sword_blade_{i}", (0.09, 0.20, 1.85), (sx, sy, 1.82), (0, 0, inward), mats["stone_navy"], col, bevel=0.02)
        add_box(f"ff_statue_sword_guard_{i}", (0.14, 0.68, 0.12), (sx, sy, 2.25), (0, 0, inward), mats["masonry"], col, bevel=0.02)


def build_ice_crystals(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    rng = random.Random(77)
    for c_idx, deg in enumerate([28, 72, 108, 152, 204, 336]):
        ang = math.radians(deg)
        cx, cy = math.cos(ang) * 9.5, math.sin(ang) * 9.5
        for k in range(4):
            ox, oy = rng.uniform(-0.48, 0.48), rng.uniform(-0.48, 0.48)
            h = 1.15 + rng.uniform(0.0, 1.45)
            add_cone(
                f"ff_crystal_{c_idx}_{k}",
                0.04,
                0.20 + rng.uniform(0.0, 0.13),
                h,
                (cx + ox, cy + oy, h * 0.44),
                mats["ice_crystal"],
                col,
                segs=6,
                rot=(rng.uniform(-0.28, 0.28), rng.uniform(-0.28, 0.28), rng.uniform(0, math.tau)),
                bevel=0.02,
            )


def build_environmental_details(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> None:
    for i, deg in enumerate([44, 136]):
        ang = math.radians(deg)
        x, y = math.cos(ang) * 9.8, math.sin(ang) * 9.8
        add_cone(f"ff_banner_pole_{i}", 0.045, 0.055, 3.8, (x, y, 1.9), mats["wood"], col, segs=8)
        add_box(f"ff_banner_bar_{i}", (0.08, 1.12, 0.08), (x, y, 3.38), (0, 0, ang), mats["stone_navy"], col, bevel=0.01)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(0.04, 0.92, 1.95), verts=bm.verts)
        bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=3, use_grid_fill=True)
        for v in bm.verts:
            v.co.x += math.sin(v.co.z * 3.0) * 0.06
        finalize_mesh(f"ff_banner_cloth_{i}", bm, mats["banner"], col, (x, y, 2.38), (0, 0, ang))
        add_box(f"ff_banner_snow_{i}", (0.12, 1.14, 0.14), (x, y, 3.46), (0, 0, ang), mats["snow"], col, bevel=0.03)

    for i, deg in enumerate([22, 158]):
        ang = math.radians(deg)
        x, y = math.cos(ang) * 9.15, math.sin(ang) * 9.15
        add_cone(f"ff_shield_{i}", 0.38, 0.38, 0.08, (x, y, 0.34), mats["masonry"], col, segs=12, rot=(1.08, 0.2, ang), bevel=0.02)
        add_box(f"ff_abandoned_sword_{i}", (0.05, 0.11, 1.25), (x + 0.32, y, 0.55), (0.3, -0.22, ang), mats["stone_navy"], col, bevel=0.01)


def setup_lighting_and_cameras(col: bpy.types.Collection) -> dict[str, bpy.types.Object]:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("FrostfallWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = hex_to_lin("#1A2D45")
        bg.inputs["Strength"].default_value = 0.85

    sun_data = bpy.data.lights.new("FrostSun", type="SUN")
    sun_data.energy = 2.8
    sun_data.color = (0.86, 0.93, 1.0)
    sun = bpy.data.objects.new("FrostSun", sun_data)
    sun.rotation_euler = (math.radians(48), math.radians(-18), math.radians(28))
    link_obj(sun, col)

    fill_data = bpy.data.lights.new("FrostRim", type="AREA")
    fill_data.energy = 450.0
    fill_data.size = 10.0
    fill_data.color = (0.55, 0.80, 1.0)
    fill = bpy.data.objects.new("FrostRim", fill_data)
    fill.location = (-8.0, 10.0, 7.5)
    link_obj(fill, col)

    def make_cam(name: str, loc: tuple[float, float, float], target: tuple[float, float, float], lens: float = 30.0) -> bpy.types.Object:
        cam_data = bpy.data.cameras.new(name)
        cam_data.lens = lens
        cam = bpy.data.objects.new(name, cam_data)
        cam.location = loc
        cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return link_obj(cam, col)

    return {
        "hero": make_cam("Cam_Hero", (0.0, -14.2, 7.8), (0.0, 1.5, 1.8), 28.0),
        "overhead": make_cam("Cam_Overhead", (0.0, -1.2, 24.0), (0.0, 0.0, 0.0), 28.0),
        "fighter_eye": make_cam("Cam_FighterEye", (-3.2, -5.2, 1.75), (3.2, 0.0, 1.4), 30.0),
        "architecture_closeup": make_cam("Cam_ArchCloseup", (5.5, -1.5, 4.0), (11.5, 8.2, 4.2), 34.0),
        "crystal_ice_closeup": make_cam("Cam_CrystalCloseup", (5.2, -4.2, 1.9), (9.4, 3.0, 1.1), 40.0),
        "fighter_scale": make_cam("Cam_FighterScale", (0.0, -8.8, 2.2), (0.0, 0.0, 1.0), 35.0),
    }


def main() -> None:
    reset_scene()
    tex_sets = generate_pbr_sets(TEX_RES)
    mats = {
        "floor": make_textured_mat("mat_nordic_floor", tex_sets["floor"], metallic=0.06, normal_strength=1.15),
        "masonry": make_textured_mat("mat_silver_stone", tex_sets["masonry"], metallic=0.05, normal_strength=1.25),
        "stone_navy": make_solid_mat("mat_dark_navy_stone", "#0E1F33", roughness=0.84, metallic=0.05),
        "snow": make_textured_mat("mat_frost_snow", tex_sets["snow"], metallic=0.0, normal_strength=0.75),
        "ice": make_textured_mat("mat_frozen_waterfall", tex_sets["ice"], metallic=0.14, normal_strength=1.1, emission=hex_to_lin("#65DFFF"), emission_strength=0.18),
        "ice_crystal": make_solid_mat("mat_ice_crystal", "#A9DDF5", roughness=0.14, metallic=0.16, emission_hex="#65DFFF", emission_strength=1.4),
        "rune_glow": make_solid_mat("mat_central_rune", "#65DFFF", roughness=0.25, metallic=0.2, emission_hex="#65DFFF", emission_strength=1.25),
        "tower_window": make_solid_mat("mat_tower_window_amber", "#F5A623", roughness=0.35, metallic=0.0, emission_hex="#F5A623", emission_strength=3.2),
        "wood": make_solid_mat("mat_nordic_wood", "#2B2420", roughness=0.88, metallic=0.04),
        "banner": make_solid_mat("mat_frost_banner", "#1D4E89", roughness=0.82, metallic=0.02),
    }

    cols = {
        name: make_collection(name)
        for name in (
            "CombatFloor", "OuterArchitecture", "Towers", "FrozenWaterfalls",
            "WarriorStatues", "IceCrystals", "EnvironmentalDetails", "Lighting", "ExportAssets",
        )
    }

    build_combat_floor(mats, cols["CombatFloor"])
    build_outer_architecture(mats, cols["OuterArchitecture"])
    build_towers(mats, cols["Towers"])
    build_frozen_waterfalls(mats, cols["FrozenWaterfalls"])
    build_warrior_statues(mats, cols["WarriorStatues"])
    build_ice_crystals(mats, cols["IceCrystals"])
    build_environmental_details(mats, cols["EnvironmentalDetails"])
    cams = setup_lighting_and_cameras(cols["Lighting"])

    # Pack all 2K textures so FROSTFALL_CITADEL_MASTER.blend is 100% self-contained for Colab T4
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(MASTER_BLEND))

    bpy.ops.object.select_all(action="DESELECT")
    export_objs = []
    for k in ("CombatFloor", "OuterArchitecture", "Towers", "FrozenWaterfalls", "WarriorStatues", "IceCrystals", "EnvironmentalDetails"):
        for o in cols[k].objects:
            if o.type == "MESH":
                o.select_set(True)
                export_objs.append(o)

    bpy.ops.wm.save_as_mainfile(filepath=str(EXPORT_BLEND))
    tri_count = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in export_objs)
    print(f"FROSTFALL 2K PBR STATS: objects={len(export_objs)} tris={tri_count}")

    if EXPORT_GLB:
        bpy.ops.export_scene.gltf(
            filepath=str(GLB_OUT),
            use_selection=True,
            export_format="GLB",
            export_yup=True,
            export_materials="EXPORT",
            export_apply=True,
        )
        size_b = GLB_OUT.stat().st_size
        print(f"EXPORTED GLB: {GLB_OUT} ({size_b:,} B / {size_b / (1024*1024):.2f} MB)")

    if not SKIP_RENDERS:
        scene = bpy.context.scene
        for key, cam in cams.items():
            if key == "fighter_scale" and FIGHTER_GLB.exists():
                bpy.ops.import_scene.gltf(filepath=str(FIGHTER_GLB))
                for o in bpy.context.selected_objects:
                    if o.parent is None:
                        o.location = (-SPAWN_DISTANCE, 0.0, 0.0)
            scene.camera = cam
            out_png = RENDER_DIR / f"{key}.png"
            scene.render.filepath = str(out_png)
            bpy.ops.render.render(write_still=True)
            print(f"RENDERED: {out_png.name}")


if __name__ == "__main__":
    main()
