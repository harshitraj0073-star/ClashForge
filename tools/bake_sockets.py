#!/usr/bin/env python3
"""Bake weapon socket nodes into the ClashForge fighter GLBs (numpy only).

Only the GLB JSON chunk changes. The binary chunk (mesh, skin, all 47 clips,
textures) is copied byte for byte, and the script asserts that.

Every socket is defined in glTF joint space, in metres at class scale 1.0.
Mixamo hand joint axes (measured from the GLBs): +Y = fingers, +Z = palm,
thumb = +X on the right hand and -X on the left.
LeftForeArm in the sword-and-shield guard: +Y = toward wrist, -X = world up,
-Z = toward the opponent.
Weapon mesh axes (glTF): sword/greatsword +Y = blade, +X = crossguard;
shield +X = front face, +Y = top; gauntlet +Y = knuckles, +Z = palm.

usage: python bake_sockets.py apps/web/public/models
"""
import json, struct, sys, pathlib
import numpy as np

CLASSES = {  # file, palm (x,y,z) m, great-sword blade direction (from hm_* left->right palm)
    "duelist":    ("fighter_duelist.glb",    (0, .092, .028), (.79, .61, .03)),
    "vanguard":   ("fighter.glb",            (0, .082, .030), (.85, .45, -.25)),
    "juggernaut": ("fighter_juggernaut.glb", (0, .135, .038), (.84, .45, -.25)),
}
SCALE = {  # visual sizes carried over from the old weapon_mounts_verified.json
    "duelist":    dict(sword=.809, great=.794, shield=.686, gaunt=.726, axe=.716),
    "vanguard":   dict(sword=.899, great=.882, shield=.762, gaunt=.806, axe=.795),
    "juggernaut": dict(sword=.989, great=.970, shield=.838, gaunt=1.08, axe=.875),
}

def unit(v):
    v = np.asarray(v, float); return v / np.linalg.norm(v)

def quat_from_matrix(m):
    w = np.sqrt(max(0, 1 + np.trace(m))) / 2
    x = np.sqrt(max(0, 1 + m[0,0] - m[1,1] - m[2,2])) / 2
    y = np.sqrt(max(0, 1 - m[0,0] + m[1,1] - m[2,2])) / 2
    z = np.sqrt(max(0, 1 - m[0,0] - m[1,1] + m[2,2])) / 2
    x = np.copysign(x, m[2,1] - m[1,2]); y = np.copysign(y, m[0,2] - m[2,0])
    z = np.copysign(z, m[1,0] - m[0,1])
    return unit([x, y, z, w])

def blade_basis(blade):
    y = unit(blade)                         # blade
    x = np.array([0., 1., 0.]); x = unit(x - y * (x @ y))  # edge leads with knuckles
    return np.column_stack([x, y, np.cross(x, y)])

def read_glb(path):
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20:20+n]), data[20+n:]   # JSON, untouched BIN chunk

def write_glb(path, js, rest):
    body = json.dumps(js, separators=(",", ":")).encode()
    body += b" " * (-len(body) % 4)
    head = struct.pack("<4sII", b"glTF", 2, 20 + len(body) + len(rest))
    path.write_bytes(head + struct.pack("<I4s", len(body), b"JSON") + body + rest)

class Rig:
    def __init__(self, js, rest):
        self.js, self.bin = js, rest[8:]
        self.nodes = js["nodes"]
        self.idx = {n.get("name"): i for i, n in enumerate(self.nodes)}
    def acc(self, i):
        a = self.js["accessors"][i]; v = self.js["bufferViews"][a["bufferView"]]
        c = {"SCALAR":1,"VEC3":3,"VEC4":4,"MAT4":16}[a["type"]]
        t = np.dtype({5126:"<f4",5123:"<u2",5121:"u1"}[a["componentType"]])
        off = v.get("byteOffset",0) + a.get("byteOffset",0)
        stride = v.get("byteStride", c * t.itemsize)
        raw = np.frombuffer(self.bin, np.uint8, (a["count"]-1)*stride + c*t.itemsize, off)
        rows = np.lib.stride_tricks.sliding_window_view(raw, c*t.itemsize)[::stride]
        out = np.frombuffer(rows.tobytes(), t).reshape(a["count"], c).astype(float)
        return out / np.iinfo(t).max if a.get("normalized") else out
    def part_vertices(self, joint):
        """Bind-pose vertices mostly weighted to a joint (and its fingers), in joint space."""
        skin = self.js["skins"][0]; joints = skin["joints"]
        ibm = self.acc(skin["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1)
        ids = [k for k, n in enumerate(joints) if self.nodes[n]["name"].startswith("mixamorig:" + joint)]
        base = joints.index(self.idx["mixamorig:" + joint])
        out = []
        for node in self.nodes:
            if "skin" not in node: continue
            for p in self.js["meshes"][node["mesh"]]["primitives"]:
                a = p["attributes"]
                w = (np.isin(self.acc(a["JOINTS_0"]).astype(int), ids) * self.acc(a["WEIGHTS_0"])).sum(1)
                out.append(self.acc(a["POSITION"])[w > .5])
        v = np.vstack(out)
        return (np.c_[v, np.ones(len(v))] @ ibm[base].T)[:, :3]

def bake(models, cls, fname, palm, great_dir):
    path = models / fname
    js, rest = read_glb(path)
    rig = Rig(js, rest)
    unit_scale = rig.nodes[rig.idx["Armature"]]["scale"][0]   # joint units -> metres
    s = SCALE[cls]

    def socket(name, joint, pos_m, basis, scale):
        node = {"name": name,
                "translation": (np.asarray(pos_m) / unit_scale).tolist(),
                "rotation": quat_from_matrix(basis).tolist(),
                "scale": [scale / unit_scale] * 3}
        if name in rig.idx:                      # idempotent re-run
            rig.nodes[rig.idx[name]] = node; return
        rig.idx[name] = len(rig.nodes); rig.nodes.append(node)
        rig.nodes[rig.idx["mixamorig:" + joint]].setdefault("children", []).append(rig.idx[name])

    socket("socket_sword_r", "RightHand", palm, blade_basis((1, .35, 0)), s["sword"])
    socket("socket_greatsword_r", "RightHand", palm, blade_basis(great_dir), s["great"])
    socket("socket_battleaxe_r", "RightHand", palm, blade_basis((1, .35, 0)), s["axe"])   # ax_* clips are one-handed

    arm = rig.part_vertices("LeftForeArm") * unit_scale
    length = np.linalg.norm(rig.nodes[rig.idx["mixamorig:LeftHand"]]["translation"]) * unit_scale
    mid = arm[(arm[:,1] > .35*length) & (arm[:,1] < .9*length)]
    surface = np.percentile(-mid[:,2], 92)       # outer armour face of the forearm
    shield_basis = np.column_stack([(0,0,-1), (-1,0,0), (0,1,0)]).astype(float)
    socket("socket_shield_l", "LeftForeArm", (0, .65*length, -(surface + .012)),
           shield_basis, s["shield"])

    for side, joint in (("r", "RightHand"), ("l", "LeftHand")):
        hand = rig.part_vertices(joint) * unit_scale
        centre = (hand.min(0) + hand.max(0)) / 2
        socket(f"socket_gauntlet_{side}", joint, centre, np.eye(3), s["gaunt"])

    write_glb(path, js, rest)
    js2, rest2 = read_glb(path)
    assert rest2 == rest, "binary chunk changed"
    assert len(js2["animations"]) == 47, "clip count changed"
    print(f"OK {fname}: 47 clips, binary chunk identical, sockets baked")

if __name__ == "__main__":
    for cls, cfg in CLASSES.items():
        bake(pathlib.Path(sys.argv[1]), cls, *cfg)
