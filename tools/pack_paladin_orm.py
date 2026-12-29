"""Blender 5.3.1: pack Paladin roughness+metallic into one glTF-compatible map.

  blender -b fighter_master.blend -P pack_paladin_orm.py -- out.blend
"""
import bpy, sys
import numpy as np

def pixels(img, size):
    im = img.copy(); im.scale(size, size)
    buf = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(buf)
    bpy.data.images.remove(im)
    return buf.reshape(-1, 4)

rough, metal = bpy.data.images["Paladin_Roughness_HQ"], bpy.data.images["Paladin_Metallic_HQ"]
size = max(rough.size[0], metal.size[0])
orm = np.ones((size * size, 4), np.float32)          # R = occlusion (white)
orm[:, 1] = pixels(rough, size)[:, 0]                # G = roughness
orm[:, 2] = pixels(metal, size)[:, 0]                # B = metallic
img = bpy.data.images.new("Paladin_ORM", size, size, alpha=True, is_data=True)
img.pixels.foreach_set(orm.ravel()); img.pack()

mat = next(m for m in bpy.data.materials if m.name.startswith("Paladin"))
nt = mat.node_tree
bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = img
sep = nt.nodes.new("ShaderNodeSeparateColor")
nt.links.new(tex.outputs["Color"], sep.inputs["Color"])
nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
print(f"PACKED {size}px; metallic mean {orm[:,2].mean():.2f}, roughness mean {orm[:,1].mean():.2f}")
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index("--") + 1], copy=True)
