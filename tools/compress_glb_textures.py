#!/usr/bin/env python3
"""Compress embedded GLB textures cleanly (stdlib + Pillow, glTF 2.0 core).

- Strips unreferenced orphan images (e.g. legacy specular/diffuse PNGs).
- Compresses opaque baseColor/albedo textures to JPEG (quality 88).
- Resizes ORM & normal maps cleanly (1024px) as optimized lossless PNG.
- Keeps ALL geometry, skins, animations, and non-image bufferViews byte-identical.
- Maintains strict 4-byte glTF buffer alignment.
"""
from __future__ import annotations

import io
import json
import pathlib
import struct
import sys
from PIL import Image

CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942


def compress_image(raw: bytes, kind: str, max_size: int) -> tuple[bytes, str]:
    im = Image.open(io.BytesIO(raw))
    has_alpha = im.mode in ("RGBA", "LA") and im.getchannel("A").getextrema()[0] < 250

    if max(im.size) > max_size:
        im = im.copy()
        im.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)

    out = io.BytesIO()
    if kind == "albedo" and not has_alpha:
        im.convert("RGB").save(out, format="JPEG", quality=88, optimize=True, progressive=False)
        return out.getvalue(), "image/jpeg"
    # Keep ORM / normal / alpha maps lossless PNG so channel data never bleeds
    if im.mode not in ("RGB", "RGBA", "L"):
        im = im.convert("RGB")
    im.save(out, format="PNG", optimize=True, compress_level=9)
    return out.getvalue(), "image/png"


def process_glb(src: pathlib.Path, dst: pathlib.Path, albedo_max: int, data_max: int) -> None:
    data = src.read_bytes()
    magic, ver, total_len = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and ver == 2 and total_len == len(data), f"Invalid GLB: {src}"

    json_len, json_type = struct.unpack_from("<II", data, 12)
    assert json_type == CHUNK_JSON
    js = json.loads(data[20 : 20 + json_len].decode("utf-8"))

    bin_hdr_off = 20 + json_len
    bin_len, bin_type = struct.unpack_from("<II", data, bin_hdr_off)
    assert bin_type == CHUNK_BIN
    bin_bytes = data[bin_hdr_off + 8 : bin_hdr_off + 8 + bin_len]

    # Classify texture slots -> image index
    textures = js.get("textures", [])
    used_img_kind: dict[int, str] = {}

    for mat in js.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        if "baseColorTexture" in pbr:
            ti = pbr["baseColorTexture"]["index"]
            src_idx = textures[ti].get("source")
            if src_idx is not None:
                used_img_kind[src_idx] = "albedo"
        if "metallicRoughnessTexture" in pbr:
            ti = pbr["metallicRoughnessTexture"]["index"]
            src_idx = textures[ti].get("source")
            if src_idx is not None:
                used_img_kind[src_idx] = "orm"
        if "normalTexture" in mat:
            ti = mat["normalTexture"]["index"]
            src_idx = textures[ti].get("source")
            if src_idx is not None:
                used_img_kind[src_idx] = "normal"
        if "emissiveTexture" in mat:
            ti = mat["emissiveTexture"]["index"]
            src_idx = textures[ti].get("source")
            if src_idx is not None and src_idx not in used_img_kind:
                used_img_kind[src_idx] = "albedo"
        if "occlusionTexture" in mat:
            ti = mat["occlusionTexture"]["index"]
            src_idx = textures[ti].get("source")
            if src_idx is not None and src_idx not in used_img_kind:
                used_img_kind[src_idx] = "orm"

    # Also keep any image referenced by extensions (defensive)
    for ti, tex in enumerate(textures):
        src_idx = tex.get("source")
        if src_idx is not None and src_idx not in used_img_kind:
            used_img_kind[src_idx] = "data"

    images = js.get("images", [])
    buffer_views = js.get("bufferViews", [])
    img_bvs = {im["bufferView"]: idx for idx, im in enumerate(images) if "bufferView" in im}

    # Rebuild BIN chunk, preserving every non-image bufferView byte-for-byte
    new_bin = bytearray()
    bv_remap: dict[int, tuple[int, int]] = {}
    removed_imgs = 0
    saved_img_bytes = 0

    for bv_idx, bv in enumerate(buffer_views):
        old_off = bv.get("byteOffset", 0)
        old_len = bv["byteLength"]
        payload = bin_bytes[old_off : old_off + old_len]

        if bv_idx in img_bvs:
            img_idx = img_bvs[bv_idx]
            if img_idx not in used_img_kind:
                # Orphan image (e.g. dead legacy PNG) — replace with 0 bytes in bin, drop image entry
                removed_imgs += 1
                saved_img_bytes += old_len
                bv_remap[bv_idx] = (len(new_bin), 0)
                continue
            kind = used_img_kind[img_idx]
            max_sz = albedo_max if kind == "albedo" else data_max
            comp, new_mime = compress_image(payload, kind, max_sz)
            images[img_idx]["mimeType"] = new_mime
            saved_img_bytes += old_len - len(comp)
            payload = comp

        # Align every bufferView to 4 bytes
        pad = (-len(new_bin)) % 4
        if pad:
            new_bin.extend(b"\x00" * pad)
        new_off = len(new_bin)
        new_bin.extend(payload)
        bv_remap[bv_idx] = (new_off, len(payload))

    # Pad final BIN chunk to 4 bytes
    pad = (-len(new_bin)) % 4
    if pad:
        new_bin.extend(b"\x00" * pad)

    # Update bufferViews & buffers[0]
    for bv_idx, (new_off, new_len) in bv_remap.items():
        if new_len == 0 and bv_idx in img_bvs and img_bvs[bv_idx] not in used_img_kind:
            buffer_views[bv_idx]["byteOffset"] = 0
            buffer_views[bv_idx]["byteLength"] = 1  # placeholder before compaction
        else:
            buffer_views[bv_idx]["byteOffset"] = new_off
            buffer_views[bv_idx]["byteLength"] = new_len

    # Compact out dropped orphan images and remap texture.source indices
    old_to_new_img: dict[int, int] = {}
    new_images = []
    for old_idx, im in enumerate(images):
        if old_idx in used_img_kind:
            old_to_new_img[old_idx] = len(new_images)
            new_images.append(im)
    if len(new_images) != len(images):
        js["images"] = new_images
        for tex in textures:
            if "source" in tex and tex["source"] in old_to_new_img:
                tex["source"] = old_to_new_img[tex["source"]]

    js["buffers"][0]["byteLength"] = len(new_bin)

    json_body = json.dumps(js, separators=(",", ":")).encode("utf-8")
    json_pad = (-len(json_body)) % 4
    if json_pad:
        json_body += b" " * json_pad

    total_out = 12 + 8 + len(json_body) + 8 + len(new_bin)
    header = struct.pack("<4sII", b"glTF", 2, total_out)
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_bytes(
        header
        + struct.pack("<II", len(json_body), CHUNK_JSON)
        + json_body
        + struct.pack("<II", len(new_bin), CHUNK_BIN)
        + bytes(new_bin)
    )

    print(
        f"OK {src.name} -> {dst.name}: "
        f"{len(data)/1e6:.2f} MB -> {total_out/1e6:.2f} MB "
        f"(dropped {removed_imgs} unused imgs, saved {saved_img_bytes/1e6:.2f} MB)"
    )


def main() -> int:
    staging = pathlib.Path("tools/phase12_staging")
    out = pathlib.Path("tools/phase12_ready")
    out.mkdir(parents=True, exist_ok=True)

    jobs = [
        ("phase1_fighter_duelist.glb", "fighter_duelist.glb", 2048, 1024),
        ("phase2_fighter.glb", "fighter.glb", 2048, 1024),
        ("phase2_fighter_juggernaut.glb", "fighter_juggernaut.glb", 2048, 1024),
        ("phase1_battle_axe.glb", "battle_axe.glb", 1024, 1024),
        ("phase2_iron_gauntlets.glb", "iron_gauntlets.glb", 1024, 1024),
    ]
    for src_name, dst_name, alb_sz, data_sz in jobs:
        process_glb(staging / src_name, out / dst_name, alb_sz, data_sz)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
