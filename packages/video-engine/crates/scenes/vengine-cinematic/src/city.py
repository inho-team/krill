"""Blender background entry point. Only numeric geometry and JSON enter the render."""

import json
import math
import sys
from collections import defaultdict
from math import cos, pi, radians, sin
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector


work = Path(__file__).parent
job = json.loads((work / "job.json").read_text())
draft = job["quality"] == "draft"
day = job["time"] == "day"
moving = []
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"

scene.render.resolution_x, scene.render.resolution_y = job["size"]
scene.render.resolution_percentage = 100
scene.render.use_persistent_data = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.filepath = str(work / "render.png")
scene.cycles.samples = 4 if draft else 24
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 3
scene.cycles.sample_clamp_indirect = 5
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.04
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
prefs = bpy.context.preferences.addons["cycles"].preferences
scene.cycles.device = "CPU"
for backend in ("METAL", "OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = backend
        prefs.refresh_devices()
        if not any(d.type == backend for d in prefs.devices):
            continue
        for device in prefs.devices:
            device.use = device.type == backend
        if backend == "METAL" and draft and hasattr(prefs, "kernel_optimization_level"):
            prefs.kernel_optimization_level = "OFF"
        scene.cycles.device = "GPU"
        break
    except (TypeError, RuntimeError):
        continue

# Creates an object from name and the source data, and links it to the scene.
def link(name, data):
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


# Converts the color code hexcode to RGB components.
def rgb(hexcode):
    return tuple((x / 255) ** 2.2 for x in bytes.fromhex(hexcode)) + (1,)


mats = {}


# Makes a material from name, the color hexcode, metalness metal, roughness rough and grain.
def material(name, hexcode, metal=0, rough=0.62, grain=0):
    if name in mats:
        return name
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    mats[name] = m
    tree = m.node_tree
    bs = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Base Color"].default_value = rgb(hexcode)
    if grain:
        tc = tree.nodes.new("ShaderNodeTexCoord")
        noise = tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = grain
        noise.inputs["Detail"].default_value = 5
        noise.inputs["Roughness"].default_value = 0.72
        tree.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        for e, factor, position in zip(
            ramp.color_ramp.elements, (0.42, 1.32), (0.25, 0.78)
        ):
            e.position = position
            e.color = tuple(v * factor for v in rgb(hexcode)[:3]) + (1,)
        if name.startswith("Masonry"):
            streak = tree.nodes.new("ShaderNodeTexNoise")
            streak.inputs["Scale"].default_value = 2.7
            streak.inputs["Detail"].default_value = 5
            scale = tree.nodes.new("ShaderNodeVectorMath")
            scale.operation = "MULTIPLY"
            scale.inputs[1].default_value = (1, 1, 0.07)
            tree.links.new(tc.outputs["Object"], scale.inputs[0])
            tree.links.new(scale.outputs[0], streak.inputs["Vector"])
            mul = tree.nodes.new("ShaderNodeMath")
            mul.operation = "MULTIPLY_ADD"
            mul.inputs[1].default_value = 0.72
            mul.inputs[2].default_value = 0.11
            tree.links.new(streak.outputs["Fac"], mul.inputs[0])
            tree.links.new(mul.outputs[0], ramp.inputs[0])
        else:
            tree.links.new(noise.outputs["Fac"], ramp.inputs[0])
        tree.links.new(ramp.outputs["Color"], bs.inputs["Base Color"])
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.28
        bump.inputs["Distance"].default_value = 0.037
        tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    return name


# Applies the name prefix and the material options args to the list colors.
def palette(prefix, colors, *args):
    return [material(prefix + str(i), v, *args) for i, v in enumerate(colors.split())]


# Makes a mesh from name, vertices verts, faces and material mat.
def mesh(name, verts, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.materials.append(mats[mat])

    return link(name, data)


batch = defaultdict(lambda: ([], []))


# Emits the collected faces as a batch named label.
def flush(label, motion=None):
    for mat, (verts, faces) in batch.items():
        if faces:
            obj = mesh(label + " · " + mat, verts, faces, mat)
            if motion:
                moving.append((obj, motion))
    batch.clear()


# Adds a quad of material mat with the points a, b, c, d.
def quad(mat, a, b, c, d):
    vs, fs = batch[mat]
    i = len(vs)
    vs.extend((a, b, c, d))
    fs.append((i, i + 1, i + 2, i + 3))


# Makes a box at x, y, z with width w, depth d, height h and material m.
def box(m, x, y, z, w, d, h):
    vs, fs = batch[m]
    i = len(vs)
    a, b = x - w / 2, x + w / 2
    c, e = y - d / 2, y + d / 2
    t = z + h
    vs.extend(
        [
            (a, c, z),
            (b, c, z),
            (b, e, z),
            (a, e, z),
            (a, c, t),
            (b, c, t),
            (b, e, t),
            (a, e, t),
        ]
    )
    fs.extend(
        [
            (i, i + 3, i + 2, i + 1),
            (i + 4, i + 5, i + 6, i + 7),
            (i, i + 1, i + 5, i + 4),
            (i + 1, i + 2, i + 6, i + 5),
            (i + 2, i + 3, i + 7, i + 6),
            (i + 3, i, i + 4, i + 7),
        ]
    )


# Makes a column at x, y, z with radius r, height h, n segments and material m.
def tube(m, x, y, z, r, h, n=12):
    vs, fs = batch[m]
    i = len(vs)
    for k in range(n):
        dx, dy = r * cos(2 * pi * k / n), r * sin(2 * pi * k / n)
        vs.extend([(x + dx, y + dy, z), (x + dx, y + dy, z + h)])
        s = i + 2 * k
        t = i + 2 * ((k + 1) % n)
        fs.append((s, t, t + 1, s + 1))
    fs.append(tuple(range(i + 1, i + 2 * n, 2)))



# Generates the basic layout of the downtown scene.
def layout():
    rng = Random(12731)
    lots = []
    heights = [
        [43, 86, 111, 76, 99, 47, 138, 83, 106, 54, 125, 65],
        [36, 54, 92, 72, 107, 130, 49, 93, 59, 121, 64, 109],
    ]
    for side, sign in enumerate((-1, 1)):
        for row in range(-1, 9):
            start = -146 + 184 * row
            for k in range(4):
                i = row * 4 + k
                w, d = rng.randint(27, 39), rng.randint(27, 36)
                h = (
                    heights[side][i]
                    if 0 <= i < 12
                    else rng.choice([28, 38, 56, 69, 96, 118, 147])
                )
                if row < 0:
                    h = 24
                lots.append(
                    [
                        sign * (28 + w / 2 + rng.randint(0, 4)),
                        start + 20 + k * 41,
                        w,
                        d,
                        h,
                        "tower",
                    ]
                )
            for col in range(17):
                for k in range(6):
                    x = sign * (87 + col * 24 + (col // 3) * 5 + rng.uniform(-1, 1))
                    y = start + 13 + k * 27 + rng.uniform(-1, 1)
                    if row > 3 or col > 8:
                        height = rng.choice([13, 16, 19, 23, 25, 32, 37, 44, 68, 85])
                    else:
                        height = rng.choice([10, 13, 13, 16, 16, 19, 22, 25])
                    if col in (0, 1) and row == 0 and k < 3:
                        height = [13, 16, 13][k]
                    w, depth = rng.randint(16, 22), rng.randint(18, 24)
                    if col == 2 and row == 0:
                        height = [10, 13, 16, 13, 19, 19][k]
                    if col == 1 and row == 0 and k == 1:
                        height = 19
                    lots.append([x, y, w, depth, height, "low"])
    return {"lots": lots, "seed": 311, "crossings": [-156 + i * 184 for i in range(10)]}


# Places the scene lights for the viewpoint eye.
def light(eye):
    scene.world = bpy.data.worlds.new("Evening")
    world = scene.world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    bg = next(n for n in nodes if n.type == "BACKGROUND")
    sky = nodes.new("ShaderNodeTexSky")
    sky.sun_elevation = radians(8.6)
    sky.sun_rotation = radians(-3.2)
    sky.sun_size = radians(0.74)
    sky.sun_intensity = 1.65
    sky.aerosol_density = 3.1
    world.node_tree.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 0.27

    scene.view_settings.exposure = -1.5 if day else 0.15
    if day:
        sky.sun_elevation = radians(41)
        sky.sun_rotation = radians(-48)
        sky.aerosol_density = 1.5
    tex = nodes.new("ShaderNodeTexCoord")
    direction = nodes.new("ShaderNodeVectorMath")
    direction.operation = "DOT_PRODUCT"
    az = sky.sun_rotation
    el = sky.sun_elevation
    direction.inputs[1].default_value = (sin(az) * cos(el), cos(az) * cos(el), sin(el))
    world.node_tree.links.new(tex.outputs["Generated"], direction.inputs[0])
    halo = nodes.new("ShaderNodeMath")
    halo.operation = "POWER"
    halo.inputs[1].default_value = 117
    world.node_tree.links.new(direction.outputs["Value"], halo.inputs[0])
    tint = nodes.new("ShaderNodeMixRGB")
    tint.blend_type = "ADD"
    tint.inputs[2].default_value = (88, 23, 1, 1)
    rays = nodes.new("ShaderNodeLightPath")
    mask = nodes.new("ShaderNodeMath")
    mask.operation = "MULTIPLY"
    world.node_tree.links.new(rays.outputs["Is Camera Ray"], mask.inputs[0])
    world.node_tree.links.new(halo.outputs[0], mask.inputs[1])
    world.node_tree.links.new(mask.outputs[0], tint.inputs[0])
    world.node_tree.links.new(sky.outputs[0], tint.inputs[1])
    world.node_tree.links.new(tint.outputs[0], bg.inputs[0])
    exposure = nodes.new("ShaderNodeMath")
    exposure.operation = "MULTIPLY_ADD"
    exposure.inputs[1].default_value = -0.208
    exposure.inputs[2].default_value = 0.27
    world.node_tree.links.new(rays.outputs["Is Camera Ray"], exposure.inputs[0])
    world.node_tree.links.new(exposure.outputs[0], bg.inputs[1])
    scene.view_layers[0].use_pass_mist = True
    world.mist_settings.start = 225 if eye.z > 90 else 27
    world.mist_settings.depth = 10000
    world.mist_settings.falloff = "LINEAR"
    graph = bpy.data.node_groups.new("Atmosphere", "CompositorNodeTree")
    scene.compositing_node_group = graph
    graph.interface.new_socket(
        name="Image", in_out="OUTPUT", socket_type="NodeSocketColor"
    )
    layers = graph.nodes.new("CompositorNodeRLayers")
    mix = graph.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs[7].default_value = (1.16, 0.97, 0.84, 1)
    mask = graph.nodes.new("ShaderNodeMath")
    mask.operation = "LESS_THAN"
    mask.inputs[1].default_value = 0.99999
    graph.links.new(layers.outputs["Mist"], mask.inputs[0])
    factor = graph.nodes.new("ShaderNodeMath")
    factor.operation = "MULTIPLY"
    graph.links.new(mask.outputs[0], factor.inputs[0])
    graph.links.new(layers.outputs["Mist"], factor.inputs[1])
    den = graph.nodes.new("ShaderNodeMath")
    den.operation = "MULTIPLY_ADD"
    den.inputs[1].default_value = 1.02

    power = graph.nodes.new("ShaderNodeMath")
    power.operation = "POWER"
    power.inputs[1].default_value = 1.58
    graph.links.new(factor.outputs[0], power.inputs[0])
    den.inputs[2].default_value = 0.034
    graph.links.new(power.outputs[0], den.inputs[0])
    haze = graph.nodes.new("ShaderNodeMath")
    haze.operation = "DIVIDE"
    graph.links.new(power.outputs[0], haze.inputs[0])
    graph.links.new(den.outputs[0], haze.inputs[1])
    graph.links.new(haze.outputs[0], mix.inputs[0])
    graph.links.new(layers.outputs[0], mix.inputs[6])
    glow = graph.nodes.new("CompositorNodeGlare")
    glow.inputs["Type"].default_value = "Fog Glow"
    glow.inputs["Strength"].default_value = 0.25
    glow.inputs["Size"].default_value = 0.93
    glow.inputs["Threshold"].default_value = 2.3
    glow.inputs["Clamp"].default_value = True
    glow.inputs["Maximum"].default_value = 75
    graph.links.new(mix.outputs[2], glow.inputs["Image"])
    graph.links.new(glow.outputs["Image"], graph.nodes.new("NodeGroupOutput").inputs[0])


# Builds the downtown buildings and roads from the city data.
def downtown(data):
    r = Random(data["seed"])
    pick = r.choice
    uniform = r.uniform
    walls = palette(
        "Masonry",
        "a89989 c0b8af e3dbce 988a7f bca291 b1a99e 9e7259 bfb9ab d9cabe 784f43",
        0,
        0.76,
        0.68,
    )
    glazing = palette(
        "Curtain wall",
        "284154 39657e 536f7d 38566a 578195 486775 314556 627481 3f505c 394650 1c354b 304358",
        0.77,
        0.124,
    )
    windows = palette(
        "Window",
        "253b43 485056 3b4852 262d33 37434c 64767d 36302c 606262 867968",
        0.68,
        0.18,
    )
    roofs = palette(
        "Membrane",
        "427c68 54967c 337960 65988b 467969 627e6b 6c827b 878277 a39d91 b7b0a6",
        0,
        0.75,
        1.7,
    )
    aluminum = palette("Frame", "cfd2ca 919da2 495055 595c5b 9b9da0 c8c7be", 0.61, 0.29)
    dark = material("Vents", "293239", 0.35, 0.53)
    steel = material("Sheet steel", "a8aaa6", 0.32, 0.55)
    flashing = material("Coping", "aca99f", 0.14, 0.71, 1.8)
    rock = material("Ridge", "36464c", 0, 0.98, 0.1)
    for key in (flashing, rock, steel):
        next(
            n for n in mats[key].node_tree.nodes if n.type == "BSDF_PRINCIPLED"
        ).inputs["Specular IOR Level"].default_value = 0.06
    stone = material("Limestone", "c8c1af", 0, 0.68, 1.4)
    white = material("Paint", "ede8d4", 0, 0.5)
    gold = material("Taxi", "e29e2b", 0.23, 0.36)
    cobalt = material("Water blue", "2374ad", 0.11, 0.34)
    tank_yellow = material("Water ochre", "e5af34", 0.13, 0.34)
    red = material("Brake", "b62611", 0.4, 0.25)
    road = material("Asphalt", "464447", 0, 0.79, 2.5)
    sidewalk = material("Paving", "a0988b", 0, 0.84, 2)
    curb = material("Kerb", "c3bfac")
    next(n for n in mats[road].node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs[
        "Specular IOR Level"
    ].default_value = 0.105
    box(road, 0, 1700, -1, 11000, 4500, 0.84)
    for s in (-1, 1):
        for y in data["crossings"]:
            box(sidewalk, s * 265, y + 92, -0.16, 492, 163, 0.16)
            box(curb, s * 19.05, y + 92, -0.16, 0.36, 163, 0.18)
    for x in [-0.5, 0.5]:
        box(gold, x, 565, -0.155, 0.15, 1700, 0.01)
    for y in range(-320, 950, 8):
        if min(abs(y - v) for v in data["crossings"]) < 19:
            continue
        for s in (-1, 1):
            for lane in range(1, 5):
                box(white, s * (0.5 + lane * 3.65), y, -0.155, 0.13, 3.75, 0.012)
    for y in data["crossings"]:
        for s in [-1, 1]:
            for k in range(32):
                box(white, k * 1.16 - 18, y + s * 14, -0.158, 0.53, 5.4, 0.018)
            box(white, s * 9.6, y - s * 19, -0.158, 18, 0.5, 0.018)
            for k in range(17):
                box(white, s * 23, y - 9.3 + k * 1.15, -0.158, 5, 0.55, 0.018)
            tube(steel, s * 20, y - 11, 0, 0.13, 7)
            box(dark, s * 14, y - 11, 6.6, 12, 0.14, 0.19)
            for a in [10, 15]:
                box(dark, s * a, y - 11, 6.05, 1.4, 0.27, 0.47)
                box(red, s * a, y - 11.15, 6.14, 0.3, 0.05, 0.27)
    flush("Boulevard")
    signs = palette("Sign", "17426a 943125 173a3c b24725 226777 272a3b", 0.18, 0.37)
    font_path = next(
        (
            path
            for path in [
                "/System/Library/Fonts/AppleSDGothicNeo.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "C:/Windows/Fonts/malgun.ttf",
            ]
            if Path(path).is_file()
        ),
        None,
    )
    font = bpy.data.fonts.load(font_path) if font_path else None
    labels = []

    def sign(text, x, y, z, color):
        if not font:
            return
        height = len(text) * 1.09 + 0.38
        box(steel, x, y, z - height, 1.25, 0.37, height)
        box(color, x, y - 0.19, z - height + 0.055, 1.14, 0.05, height - 0.11)
        for dz in (0.3, height - 0.3):
            box(dark, x - 0.71, y, z - dz, 0.42, 0.18, 0.15)
        data = bpy.data.curves.new(text, "FONT")
        data.font = font
        data.body = "\n".join(text)
        data.align_x = "CENTER"
        data.align_y = "CENTER"
        data.size = 1.01
        data.space_line = 1.08
        data.extrude = 0.012
        data.offset = 0.018
        data.materials.append(mats[white])
        obj = link(text, data)
        obj.rotation_euler.x = pi / 2
        obj.location = (x, y - 0.23, z - height * 0.5)
        labels.append(obj)

    def details(x, y, w, d, h, tower):
        rng = Random(int(x * 5711 + y * 393))
        if tower:
            if h in (54, 76, 43):
                z = h + 5.8
                cx = x - w * 0.12
                cy = y + d * 0.08
                for a in (-1, 1):
                    for b in (-1, 1):
                        box(steel, cx + a * 5, cy + b * 5, h + 0.5, 0.48, 0.48, 5.3)
                box(flashing, cx, cy, z - 0.46, 15, 15, 0.46)
                box(roofs[0], cx, cy, z, 14.4, 14.4, 0.045)
                for i in range(64):

                    def mark(rad, j):
                        return (
                            cx + rad * cos(pi * j / 32),
                            cy + rad * sin(pi * j / 32),
                            z + 0.049,
                        )

                    quad(
                        gold,
                        mark(6, i),
                        mark(6, i + 1),
                        mark(5.52, i + 1),
                        mark(5.52, i),
                    )
                for a in (-1, 1):
                    box(white, cx + a * 1.64, cy, z + 0.05, 0.91, 6, 0.02)
                box(white, cx, cy, z + 0.05, 3.3, 0.92, 0.02)
            if rng.random() < 0.62:
                high = rng.uniform(1.7, 4.8)
                for side in (-1, 1):
                    for z in range(int(high * 5)):
                        box(
                            aluminum[2],
                            x,
                            y + side * 0.43 * d,
                            h + 0.5 + z * 0.2,
                            0.89 * w,
                            0.13,
                            0.124,
                        )
                    for k in range(14):
                        box(
                            steel,
                            x + (0.5 - k / 13) * 0.89 * w,
                            y + side * 0.43 * d,
                            h + 0.5,
                            0.12,
                            0.17,
                            high,
                        )
                        box(
                            steel,
                            x + side * w * 0.445,
                            y + (0.5 - k / 13) * d * 0.86,
                            h + 0.5,
                            0.14,
                            0.14,
                            high,
                        )
                    box(
                        steel,
                        x + side * w * 0.445,
                        y,
                        h + 0.5 + high,
                        0.21,
                        d * 0.88,
                        0.19,
                    )
            if y < 160 and (int(h) % 3 == 0 or int(h) % 5 == 1):
                face = x + (-1 if x > 0 else 1) * w * 0.37
                box(stone, face, y, h + 0.4, w * 0.17, d * 0.67, 4.6)
                box(steel, face, y, h + 5, w * 0.17 + 0.16, d * 0.67 + 0.2, 0.2)
                for k in range(7):
                    box(
                        aluminum[2],
                        face,
                        y - 0.34 * d,
                        h + 0.98 + 0.52 * k,
                        w * 0.14,
                        0.1,
                        0.23,
                    )
                for k in range(6):
                    box(
                        steel,
                        face + (k - 2.5) * 0.52,
                        y - d * 0.5 - 0.51,
                        0,
                        0.19,
                        1,
                        h + 0.37,
                    )
            if h % 4 == 2:
                for k in range(3):
                    box(
                        stone,
                        x + w * 0.37,
                        y - d / 2 - 0.48 + k * 0.1,
                        h * 0.34 * k,
                        w * 0.12,
                        1.1,
                        h * (0.34 if k < 2 else 0.32),
                    )
                for z in range(6, int(h), 9):
                    box(dark, x + w * 0.37, y - d / 2 - 1.04, z, w * 0.095, 0.08, 1.2)
            return
        xx = x + w / 2
        if 99 < x < 120 and -139 < y < 115:
            text = rng.choice(
                ["세탁소", "서점", "안경", "약국", "한의원", "분식", "치과"]
            )
            if -119 < y < -100:
                text = "커피"
            sign(text, xx + 0.79, y - d * 0.32, h - 0.8, rng.choice(signs))
            sign(
                rng.choice(["국밥", "꽃집", "미용실", "식당"]),
                xx + 0.79,
                y + d * 0.25,
                h * 0.64,
                rng.choice(signs),
            )
        for s in (-1, 1):
            tube(steel, x + s * (w / 2 - 0.39), y - d / 2 - 0.16, 0, 0.078, h + 0.36)
            box(flashing, x, y + s * (d / 2 - 0.1), h + 0.75, w + 0.13, 0.32, 0.075)
            box(flashing, x + s * (w / 2 - 0.1), y, h + 0.75, 0.32, d + 0.13, 0.075)
            if rng.random() < 0.58:
                box(
                    rng.choice(signs),
                    x + w * 0.5 + 0.3,
                    y + s * d * 0.21,
                    3.24,
                    1.13,
                    d * 0.36,
                    0.37,
                )
            for k in range(3):
                tube(steel, xx - 0.87, y + s * (d * 0.3 - k * 0.38), h, 0.095, 1.32)
                tube(dark, xx - 0.87, y + s * (d * 0.3 - k * 0.38), h + 1.32, 0.15, 0.1)
        if rng.random() < 0.7:
            for k in range(15):
                box(steel, xx - 1, y - d * 0.39 + 0.41 * k, h, 0.055, 0.06, 1.55)
            for dz in (1.12, 1.49):
                box(steel, xx - 1, y - d * 0.39 + 2.87, h + dz, 0.075, 5.8, 0.07)

    def facade(x, y, w, d, h, tower, near):
        frame = pick(aluminum)
        glass = pick(glazing)
        wall = pick(walls)
        floor_count = max(2, round(h / (3.85 if tower else 3.22)))
        fh = h / floor_count
        if tower:
            box(glass, x, y, 0, w, d, h)
        else:
            box(wall, x, y, 0, w, d, h)
        if not near:
            for i in range(2 if tower else 1, floor_count, 2 if tower else 1):
                box(
                    frame if tower else dark,
                    x,
                    y,
                    i * fh - 0.72,
                    w + 0.09,
                    d + 0.09,
                    0.3 if tower else 0.8,
                )
            return
        if tower:
            for j in range(floor_count + 1):
                box(frame, x, y, j * fh, w + 0.44, d + 0.44, 0.39 if h % 2 else 0.21)
                box(dark, x, y, j * fh + 0.28, w + 0.1, d + 0.1, 0.24)
            step = pick([1, 2, 2, 3])
        for side in range(4):
            dx, dy = [(1, 0), (0, 1), (-1, 0), (0, -1)][side]
            width = w if dx else d
            depth = d if dx else w

            def strip(m, u, z, a, b, c, offset=0.1, *, dx=dx, dy=dy, depth=depth):
                box(
                    m,
                    x + u * dx + (depth / 2 + offset) * dy,
                    y + u * dy - (depth / 2 + offset) * dx,
                    z,
                    a if dx else b,
                    b if dx else a,
                    c,
                )

            n = max(2, round(width / (1.69 if tower else 3.18)))
            span = width / n
            if tower:
                for k in range(n + 1):
                    strip(frame, k * span - width / 2, 0, 0.082, 0.18, h)
                    if k % step == 0:
                        strip(frame, k * span - width / 2, 0, 0.114, 0.28, h, 0.155)
                if h % 4 == 0:
                    for k in range(0, n + 1, 4):
                        strip(
                            stone, k * span - width / 2, 0, 0.57, 0.69, h + 0.78, 0.29
                        )
                if h % 5 == 3:
                    for z in range(1, floor_count, 2):
                        strip(
                            aluminum[0],
                            0,
                            z * fh - 0.22,
                            width + 0.54,
                            0.46,
                            0.56,
                            0.22,
                        )
                if side in (0, 2) and r.random() < 0.66 and h % 4 == 1:
                    strip(
                        pick(aluminum),
                        width * 0.27,
                        0,
                        width * 0.135,
                        0.49,
                        h + 0.9,
                        0.21,
                    )
            for j in range(floor_count):
                tint = pick(glazing) if tower and r.random() < 0.22 else glass
                if not tower and r.random() < 0.3:
                    strip(stone, 0, j * fh, width, 0.24, 0.14)
                for k in range(n):
                    u = span * (k + 0.5) - width / 2
                    if tower:
                        col = tint if r.random() < 0.8 else pick(glazing)
                        z = j * fh + 0.57
                        high = fh - 0.63
                        if r.random() < 0.11:
                            strip(
                                pick(windows),
                                u,
                                z + high - 0.46,
                                span - 0.09,
                                0.035,
                                0.46,
                                0.088,
                            )
                            high -= 0.46
                        strip(
                            col,
                            u,
                            z,
                            span - 0.06,
                            0.036,
                            high,
                            0.068 + uniform(-0.02, 0.0),
                        )
                    else:
                        if k % 5 == 2 and side == 1:
                            continue
                        z = j * fh + 0.8
                        tint = pick(windows)
                        length = span * (0.83 if h in (13, 22) else 0.68)
                        strip(tint, u, z, length, 0.09, fh * 0.53, 0.025)
                        for edge in (-1, 1):
                            strip(
                                frame,
                                u + edge * length * 0.5,
                                z,
                                0.066,
                                0.14,
                                fh * 0.53,
                                0.09,
                            )
                        strip(frame, u, z + fh * 0.41, length, 0.125, 0.062, 0.1)
                        if (k + j * 3 + side + int(x)) % 7 < 2:
                            strip(
                                aluminum[(k + j) % 6],
                                u,
                                z + fh * 0.24,
                                length - 0.09,
                                0.02,
                                fh * 0.16,
                                0.076,
                            )
                        strip(frame, u, z, 0.07, 0.12, fh * 0.53, 0.07)
                        strip(frame, u, z - 0.07, span * 0.7, 0.2, 0.09, 0.08)
                        if r.random() < 0.14:
                            strip(stone, u + 0.19, z - 0.33, 0.88, 0.48, 0.48, 0.23)
                            strip(dark, u + 0.19, z - 0.26, 0.6, 0.08, 0.34, 0.48)
        if tower:
            box(steel, x, y, h, w + 0.5, d + 0.5, 0.42)
            for z in (h + 1.3, h + 1.95):
                for s in (-1, 1):
                    box(frame, x, y + s * (d / 2 - 0.3), z, w, 0.085, 0.095)
                    box(frame, x + s * (w / 2 - 0.3), y, z, 0.085, d, 0.095)
            for k in range(20):
                for s in (-1, 1):
                    box(
                        frame,
                        x + (k / 19 - 0.5) * w,
                        y + s * (d / 2 - 0.3),
                        h,
                        0.1,
                        0.1,
                        2,
                    )
                    box(
                        frame,
                        x + s * (w / 2 - 0.3),
                        y + (k / 19 - 0.5) * d,
                        h,
                        0.1,
                        0.1,
                        2,
                    )

    def roof(x, y, w, d, h, tower, near):
        rng = Random(int(x * 5473 + y * 73))
        col = pick(roofs) if not tower else pick(walls[:5])
        if not tower and x > 72 and x < 128 and y < 40:
            col = rng.choice(roofs[:5])
        box(col, x, y, h + 0.42 if tower else h, w - 0.35, d - 0.35, 0.09)
        h += 0.51 if tower else 0.09
        for s in (-1, 1):
            box(stone, x, y + s * (d / 2 - 0.12), h - 0.1, w, 0.24, 0.77)
            box(stone, x + s * (w / 2 - 0.12), y, h - 0.1, 0.24, d, 0.77)
        if near:
            for i in range(3):
                vent(x - w * .36 + i * 1.7, y - d * .38, h, steel, dark)
        sign_x = rng.choice([-1, 1]) if tower else -1
        ax = x + w * rng.uniform(0.135, 0.26) * sign_x
        ay = y + d * rng.uniform(0.05, 0.25)
        box(pick(walls), ax, ay, h, w * 0.31, d * 0.31, 3.2)
        box(pick(roofs), ax, ay, h + 3.2, w * 0.31 + 0.19, d * 0.31 + 0.19, 0.2)
        if not near:
            return
        box(dark, ax, ay - d * 0.155, h, 1.21, 0.1, 2.21)
        box(steel, ax + 1.3, ay, h + 3.4, 0.8, 0.83, 0.67)
        if not tower:
            if r.random() < 0.58 or (100 < x < 120 and -139 < y < 20):
                m = pick([tank_yellow, cobalt, cobalt])
                tx = x + w * rng.uniform(0.125, 0.33)
                ty = y + d * rng.uniform(-0.08, 0.3)
                for k in range(3):
                    box(dark, tx + 0.74 * (k - 1), ty, h, 0.17, 2.4, 0.33)
                tube(m, tx, ty, h + 0.33, 1, 1.83, 24)
                tube(m, tx, ty, h + 2.16, 0.78, 0.17, 24)
                tube(m, tx, ty, h + 2.33, 0.34, 0.13, 24)
                for z in (0.5, 1.14, 1.81):
                    tube(m, tx, ty, h + z, 1.04, 0.085, 24)
                box(steel, tx - 1.13, ty, h, 0.095, 0.1, 1.77)
                box(steel, tx - 2, ty, h + 0.1, 2.1, 0.1, 0.1)
            if r.random() < 0.74:
                tube(steel, x - w * 0.3, y + d * 0.1, h + 3.4, 0.034, 3.6)
                for j in range(4):
                    box(
                        steel,
                        x - w * 0.3,
                        y + d * 0.1,
                        h + 6 + j * 0.24,
                        1.22 - j * 0.17,
                        0.04,
                        0.04,
                    )
        rows = rng.randint(1, 3) if tower else 1
        offset = rng.uniform(-0.38, -0.16)
        if near:
            for k in range(26):
                box(
                    steel,
                    ax + w * 0.31 * (k / 25 - 0.5),
                    ay,
                    h + 3.4,
                    0.038,
                    d * 0.31 + 0.21,
                    0.026,
                )
            for k in range(3):
                box(
                    steel,
                    ax - w * 0.08 + k * 0.144,
                    ay - d * 0.155 - 0.062,
                    h,
                    0.09,
                    0.086,
                    3.4,
                )
            for k in range(4):
                box(steel, x + w * 0.36 - k * 0.17, y, h + 0.038, 0.12, d * 0.7, 0.08)
            for k in range(7):
                box(
                    steel,
                    x + w * 0.36 - 0.255,
                    y + d * (k * 0.113 - 0.34),
                    h + 0.114,
                    0.72,
                    0.08,
                    0.055,
                )
            if tower:
                for k in range(5):
                    box(steel, ax, ay, h + 3.4 + k * 0.24, w * 0.285, d * 0.285, 0.16)
            elif rng.random() < 0.76:
                box(pick(walls), x - w * 0.38, y + d * 0.26, h, 2.5, 4.2, 2.18)
                for k in range(18):
                    box(
                        col,
                        x - w * 0.38 + (k - 8.5) * 0.16,
                        y + d * 0.26,
                        h + 2.18,
                        0.16,
                        4.49,
                        0.12 + 0.037 * (k % 2),
                    )

        for i in range(rows):
            for j in range(min(r.randint(3, 7), int((0.40 - offset) * w / 1.72))):
                tx = x + w * offset + j * 1.72
                ty = y - d * 0.34 + i * 2.45
                box(steel, tx, ty, h, 1.35, 1.66, 1.23)
                box(dark, tx, ty - 0.835, h + 0.16, 1.15, 0.035, 0.83)
                tube(dark, tx, ty, h + 1.23, 0.53, 0.09)
                tube(steel, tx, ty, h + 1.32, 0.14, 0.05)
                for k in range(7):
                    box(steel, tx, ty - 0.86, h + 0.18 + 0.13 * k, 1.15, 0.05, 0.037)
                    box(
                        steel,
                        tx,
                        ty + 0.127 * (k - 3),
                        h + 1.327,
                        0.96 - 0.041 * (k - 3) ** 2,
                        0.026,
                        0.022,
                    )
                for s in (-1, 1):
                    box(steel, tx + 0.72 * s, ty + 0.58, h, 0.075, 0.07, 0.98)
            box(steel, x - w * 0.09, ty + 1, h + 0.1, w * 0.61, 0.29, 0.17)
        if tower:
            for k in range(3 + int(h) % 5):
                box(steel, x + w * 0.25, y + 0.2 + k * 1.3, h, w * 0.25, 1.07, 2.4)
                box(dark, x + w * 0.25, y + 0.2 + k * 1.3, h + 2.4, w * 0.23, 0.9, 0.14)
            tube(steel, ax, ay, h + 3.4, 0.115, 7.2)
            tube(dark, ax, ay, h + 10.6, 0.045, 3)

    for n, (x, y, w, d, h, kind) in enumerate(data["lots"]):
        tower = kind == "tower"
        near = abs(x) < 225 and -190 < y < 375
        detailed = tower or near or (abs(x) < 440 and y < 780)
        if draft:
            detailed = (tower and y < 480) or (abs(x) < 130 and -180 < y < 200)
        if detailed:
            facade(x, y, w, d, h, tower, near)
            roof(x, y, w, d, h, tower, near)
            if near and not draft:
                details(x, y, w, d, h, tower)
        else:
            box(pick(walls), x, y, 0, w, d, h)
            box(pick(roofs), x, y, h, w, d, 0.5)
            for k in range(3, round(h), 4):
                box(windows[n % len(windows)], x, y, k, w + 0.08, d + 0.08, 1.1)
        if n % 180 == 0:
            flush("Blocks")
    flush("Blocks")
    if labels:
        graph = bpy.context.evaluated_depsgraph_get()
        for ob in labels:
            lettering = bpy.data.meshes.new_from_object(ob.evaluated_get(graph))
            textmesh = link(ob.name, lettering)
            textmesh.matrix_world = ob.matrix_world.copy()
            bpy.data.objects.remove(ob, do_unlink=True)
    for k in range(1800):
        x = uniform(-2200, 2200)
        y = uniform(150, 2900)
        if (abs(x) < 534 and y < 1510) or abs(x) < 25:
            continue
        w, d, h = uniform(24, 48), uniform(20, 48), uniform(20, 118)
        box(pick(walls if k % 3 else glazing), x, y, 0, w, d, h)
        for z in range(4, round(h), 5):
            box(windows[k % len(windows)], x, y, z, w + 0.09, d + 0.09, 1.35)
    for band in range(3):
        verts = []
        faces = []
        for j in range(16):
            for i in range(361):
                x = i * 36 - 6480
                y = 1800 + band * 910 + j * 48
                h = (
                    201
                    + band * 63
                    + 55 * sin(x / 246 + band)
                    + 35 * cos(x / 104)
                    + uniform(-19, 19)
                ) * (j / 15) ** 0.7
                verts.append((x, y, h))
                if i * j:
                    k = len(verts) - 1
                    faces.append((k - 362, k - 361, k, k - 1))
        mesh("Ridge", verts, faces, rock)
    flush("Skyline")
    cars = palette(
        "Enamel", "dddcd5 232527 b8b7af 272730 2b3941 e3e1db 48494b 959392", 0.48, 0.23
    )

    r.seed(821)
    stride = {"none": 0, "light": 54, "medium": 26, "heavy": 13}[job["traffic"]]
    if stride:
        for side in (-1, 1):
            for lane in range(5):
                speed = cruise(stride - 4.58, 15 - lane * 1.3)
                period = (1800 // stride) * stride
                for y in range(-400 + r.randrange(stride), period - 400, stride):
                    paint = gold if r.random() < 0.08 else pick(cars)
                    for b in [y, y - period]:
                        a = side * (2.42 + lane * 3.62)
                        box(dark, a, b, -0.15, 1.65, 3.78, 0.45)
                        box(paint, a, b, 0.18, 1.85, 4.58, 0.74)
                        box(windows[0], a, b - 0.17 * side, 0.92, 1.74, 2.69, 0.41)
                        box(paint, a, b - 0.17 * side, 1.33, 1.56, 2.16, 0.11)
                        for s in (-1, 1):
                            box(red, a + 0.62 * s, b - 2.3 * side, 0.58, 0.51, 0.06, 0.18)
                            box(white, a + 0.62 * s, b + 2.3 * side, 0.58, 0.49, 0.06, 0.16)

                flush("Traffic", (side * speed, period))
    leaves = palette("Autumn", "ac7925 908035 c38c28 7a721e 756527 9e6824")
    count = {"none": 0, "light": 4, "medium": 14, "heavy": 34}[job["crowd"]]
    r.seed(822)
    clothes = palette("Jacket", "272f41 b14123 cdb792 335052 627494")
    for side in (-1, 1):
        for direction in (-1, 1):
            for crossing in data["crossings"][:5]:
                for i in range(count):
                    x = side * (23.5 + direction * 1.1 + uniform(-.8,.8))
                    y = crossing + 20 + i * 142 / count
                    height = uniform(1.53,1.89)
                    tube(pick(clothes),x,y,.72,.23,height-.98,8)
                    tube(stone,x,y,height-.26,.14,.26,8)
                    for leg in (-1,1):
                        box(dark,x+.1*leg,y+.1*leg,0,.14,.16,.75)
            flush("Walkers", (direction * 1.25, 0))
    r.seed(823)
    for side in (-1, 1):
        for y in range(-200, 640, 9):
            if min(abs(y - v) for v in data["crossings"]) < 17:
                continue
            x = side * 20.7
            tube(walls[-1], x, y, 0, 0.18, 6)
            if y % 3 == 0:
                tube(steel, x + side, y - 3, 0, 0.09, 10.1)
                box(steel, x - side, y - 3, 10, 4, 0.12, 0.17)
                box(dark, x - side * 3, y - 3, 9.88, 1, 0.43, 0.18)
            m = pick(leaves)
            for j in range(32 if draft else 160):
                a, b, c = uniform(-1, 1), uniform(-1, 1), uniform(-1, 1)
                if a * a + b * b + c * c > 1:
                    continue
                tx, ty, tz = x + 2.1 * a, y + 2.21 * b, 5.65 + c * 2.96
                for k in range(4):
                    u, v = uniform(-0.51, 0.51), uniform(-0.51, 0.51)
                    quad(
                        m if k else pick(leaves),
                        (tx - u, ty - v, tz),
                        (tx + v, ty - u, tz + 0.25),
                        (tx + u, ty + v, tz + 0.51),
                        (tx - v, ty + u, tz + 0.29),
                    )
    flush("Trees")


# Makes a rooftop vent by rotating the vent_mushroom cross-section from Cinematic City.
def vent(x, y, z, steel, dark):
    radius, height = .45, .92
    box(dark, x, y, z, 3 * radius, 3 * radius, .025)
    box(steel, x, y, z, 2 * radius, 2 * radius, .22)
    tube(steel, x, y, z + .2, radius * .62, height * .5)
    profile = [(0,.62),(1.22,.60),(1.28,.60),(1.3,.68),(1.1,.83),(.65,.95),(0,1)]
    for i in range(16):
        def point(j, p):
            a = j * pi / 8
            return x + radius*p[0]*cos(a), y + radius*p[0]*sin(a), z + height*p[1]
        for a,b in zip(profile,profile[1:]):
            quad(steel, point(i,a), point(i+1,a), point(i+1,b), point(i,b))


# From Cinematic City's IDM, finds the speed at which acceleration is 0 when moving as fast as the car ahead.
def cruise(gap, limit):
    low, high = 0, limit
    for _ in range(18):
        speed = (low + high) / 2
        if 1 - (speed / limit)**4 - ((2 + speed * 1.35) / gap)**2 > 0:
            low = speed
        else:
            high = speed
    return low


def render(elapsed, duration):
    t = elapsed / max(.001, duration)
    smooth = t**3 * (10 - 15*t + 6*t*t)
    distance = min(110, duration * 9) * smooth if camera["motion"] == "drone_forward" else 0
    cam.location = (0, -252 + distance, camera["altitude"])
    for obj, (speed, period) in moving:
        obj.location.y = (speed * elapsed) % period if period else speed * 5 * sin(elapsed / 5)
    if "FINISHED" not in bpy.ops.render.render(write_still=True):
        raise RuntimeError("Cycles render cancelled")
    print("PITTER_FRAME_READY", flush=True)


camera = job["camera"]
cam = link("Drone", bpy.data.cameras.new("Drone"))
scene.camera = cam
cam.data.clip_end = 15000
cam.data.angle = radians(68 if job["size"][0] >= job["size"][1] else 62)
cam.rotation_euler = Vector((0,342,-camera["altitude"]*.64)).to_track_quat("-Z","Y").to_euler()
light(Vector((0, -252, camera["altitude"])))
downtown(layout())
for request in sys.stdin:
    render(*json.loads(request))
