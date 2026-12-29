#!/usr/bin/env python3
"""ClashForge GLB Safety Validator & Golden Manifest Checker (stdlib only).

Protects shipped character and weapon GLBs against silent regressions after
Blender exports, texture upgrades, or Colab A100 bakes:
  - Exact animation clip count (47) and clip names match the golden manifest
  - Exact skeleton joint counts (Duelist 65, Vanguard 65, Juggernaut 43)
  - All 6 baked weapon sockets present on every fighter GLB
  - Required weapon mesh/node names and `team_accent` material slot preserved
  - Flags missing packed metallicRoughnessTexture (ORM) as a warning

Usage:
  python3 tools/validate_glbs.py                   # validate apps/web/public/models
  python3 tools/validate_glbs.py --write-manifest  # capture golden_manifest.json
  python3 tools/validate_glbs.py /path/to/models   # validate a staging folder
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import struct
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_MODELS_DIR = ROOT / "apps" / "web" / "public" / "models"
MANIFEST_PATH = ROOT / "tools" / "golden_manifest.json"

REQUIRED_SOCKETS = [
    "socket_sword_r",
    "socket_shield_l",
    "socket_greatsword_r",
    "socket_gauntlet_l",
    "socket_gauntlet_r",
    "socket_battleaxe_r",
]

CHARACTER_FILES = [
    "fighter_duelist.glb",
    "fighter.glb",
    "fighter_juggernaut.glb",
]

WEAPON_REQUIREMENTS = {
    "sword_shield.glb": ["mesh_sword", "mesh_shield"],
    "great_sword.glb": ["mesh_great_sword"],
    "iron_gauntlets.glb": ["mesh_gauntlet_l", "mesh_gauntlet_r"],
    "battle_axe.glb": ["mesh_battle_axe"],
}


def read_glb_meta(path: pathlib.Path) -> dict:
    raw = path.read_bytes()
    if len(raw) < 20:
        raise ValueError(f"{path.name}: file too small to be a valid GLB")
    magic, version, total_len = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"{path.name}: invalid glTF header (magic={magic!r}, version={version})")
    chunk_len, chunk_type = struct.unpack_from("<II", raw, 12)
    if chunk_type != 0x4E4F534A:  # 'JSON'
        raise ValueError(f"{path.name}: first chunk is not JSON")
    gltf = json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))

    nodes = gltf.get("nodes", [])
    node_names = sorted({n.get("name") for n in nodes if n.get("name")})
    anims = sorted(a.get("name", "") for a in gltf.get("animations", []))
    skins = gltf.get("skins", [])
    joint_count = len(skins[0].get("joints", [])) if skins else 0

    materials = []
    for m in gltf.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        materials.append(
            {
                "name": m.get("name", ""),
                "hasBaseColorTexture": "baseColorTexture" in pbr,
                "hasMetallicRoughnessTexture": "metallicRoughnessTexture" in pbr,
                "hasNormalTexture": "normalTexture" in m,
            }
        )

    return {
        "file": path.name,
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "clipCount": len(anims),
        "clips": anims,
        "jointCount": joint_count,
        "socketsPresent": [s for s in REQUIRED_SOCKETS if s in node_names],
        "nodeNames": node_names,
        "materials": materials,
    }


def write_manifest(models_dir: pathlib.Path) -> int:
    manifest = {"characters": {}, "weapons": {}}

    for fname in CHARACTER_FILES:
        p = models_dir / fname
        if not p.exists():
            print(f"ERROR missing character GLB: {p}")
            return 1
        meta = read_glb_meta(p)
        manifest["characters"][fname] = {
            "bytes": meta["bytes"],
            "sha256": meta["sha256"],
            "clipCount": meta["clipCount"],
            "clips": meta["clips"],
            "jointCount": meta["jointCount"],
            "requiredSockets": REQUIRED_SOCKETS,
            "materialNames": sorted(m["name"] for m in meta["materials"]),
        }

    for fname, req_nodes in WEAPON_REQUIREMENTS.items():
        p = models_dir / fname
        if not p.exists():
            print(f"ERROR missing weapon GLB: {p}")
            return 1
        meta = read_glb_meta(p)
        manifest["weapons"][fname] = {
            "bytes": meta["bytes"],
            "sha256": meta["sha256"],
            "requiredNodes": req_nodes,
            "requiresTeamAccent": True,
            "materialNames": sorted(m["name"] for m in meta["materials"]),
        }

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"WROTE {MANIFEST_PATH} ({len(manifest['characters'])} characters, {len(manifest['weapons'])} weapons)")
    return 0


def validate(models_dir: pathlib.Path) -> int:
    if not MANIFEST_PATH.exists():
        print(f"ERROR missing {MANIFEST_PATH}. Run with --write-manifest first.")
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    errors = 0
    warnings = 0

    print(f"=== Validating ClashForge GLBs in {models_dir} ===")

    for fname, expected in manifest["characters"].items():
        p = models_dir / fname
        if not p.exists():
            print(f"FAIL {fname}: file missing")
            errors += 1
            continue

        meta = read_glb_meta(p)
        file_errors = []
        file_warns = []

        if meta["clipCount"] != expected["clipCount"]:
            file_errors.append(f"clipCount {meta['clipCount']} != expected {expected['clipCount']}")
        missing_clips = sorted(set(expected["clips"]) - set(meta["clips"]))
        if missing_clips:
            file_errors.append(f"missing clips ({len(missing_clips)}): {missing_clips[:6]}")
        if meta["jointCount"] != expected["jointCount"]:
            file_errors.append(f"jointCount {meta['jointCount']} != expected {expected['jointCount']}")
        missing_sockets = [s for s in expected["requiredSockets"] if s not in meta["socketsPresent"]]
        if missing_sockets:
            file_errors.append(f"missing sockets: {missing_sockets}")
        actual_mats = {m["name"] for m in meta["materials"]}
        missing_mats = [m for m in expected["materialNames"] if m not in actual_mats]
        if missing_mats:
            file_errors.append(f"missing materials: {missing_mats}")

        for m in meta["materials"]:
            if not m["hasMetallicRoughnessTexture"]:
                file_warns.append(f"material '{m['name']}' has no packed metallicRoughnessTexture (ORM)")
        if meta["sha256"] != expected["sha256"]:
            file_warns.append("sha256 changed from golden copy (expected after texture/geometry upgrade)")

        status = "FAIL" if file_errors else "PASS"
        print(f"{status} {fname} (clips={meta['clipCount']}, joints={meta['jointCount']}, sockets={len(meta['socketsPresent'])}/6, {meta['bytes']:,} B)")
        for e in file_errors:
            print(f"   ERROR: {e}")
            errors += 1
        for w in file_warns:
            print(f"   WARN:  {w}")
            warnings += 1

    for fname, expected in manifest["weapons"].items():
        p = models_dir / fname
        if not p.exists():
            print(f"FAIL {fname}: file missing")
            errors += 1
            continue

        meta = read_glb_meta(p)
        file_errors = []
        file_warns = []

        missing_nodes = [n for n in expected["requiredNodes"] if n not in meta["nodeNames"]]
        if missing_nodes:
            file_errors.append(f"missing required nodes: {missing_nodes}")
        mat_names = {m["name"] for m in meta["materials"]}
        if expected["requiresTeamAccent"] and not any(n == "team_accent" or n.startswith("team_accent") for n in mat_names):
            file_errors.append("missing 'team_accent' material slot (breaks heraldry tinting)")
        if meta["sha256"] != expected["sha256"]:
            file_warns.append("sha256 changed from golden copy (expected after texture/geometry upgrade)")

        status = "FAIL" if file_errors else "PASS"
        print(f"{status} {fname} (nodes={expected['requiredNodes']}, mats={len(mat_names)}, {meta['bytes']:,} B)")
        for e in file_errors:
            print(f"   ERROR: {e}")
            errors += 1
        for w in file_warns:
            print(f"   WARN:  {w}")
            warnings += 1

    print(f"=== Result: {errors} error(s), {warnings} warning(s) ===")
    return 1 if errors else 0


def main() -> int:
    args = sys.argv[1:]
    if "--write-manifest" in args:
        rest = [a for a in args if a != "--write-manifest"]
        target = pathlib.Path(rest[0]) if rest else DEFAULT_MODELS_DIR
        return write_manifest(target)
    target = pathlib.Path(args[0]) if args else DEFAULT_MODELS_DIR
    return validate(target)


if __name__ == "__main__":
    raise SystemExit(main())
