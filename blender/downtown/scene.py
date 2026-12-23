"""Build Downtown in Blender, light it, and bake that light with Cycles.

    blender -b --factory-startup -P blender/downtown/scene.py -- <plan.json> <dir with model.npz> [day|night|look] [samples] [flat px]

day and night bake soft shadows and bounced light: 2 x 2 samples on every quad of the model, one top-down map for the
ground and the big roofs, and one sample above each palm, car and person. look renders a small preview instead.
A sixth argument, the folder of an earlier bake, keeps its light for every wall that has not changed and bakes the rest."""
import bpy, sys, os, json, math, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import downtown as D
from shapes import ALB, ID, GLASS, LIT, MATS

a = sys.argv[sys.argv.index('--') + 1:]
plan = json.load(open(a[0])); out = a[1]; mode = a[2] if len(a) > 2 else 'day'; spp = int(a[3]) if len(a) > 3 else 32; px = int(a[4]) if len(a) > 4 else 4096
night = mode == 'night' or (mode == 'look' and 'night' in a); t0 = time.time(); log = lambda *m: print('##', *m, round(time.time() - t0), 's', flush=True)
import model; main, flat, MESH, I, lights, jets, *_ = model.load(out); x0, y0, x1, y1 = plan['region']; main, flat = model.split(main, flat, plan["region"]); main = main[:3]; every = main; log('geometry', len(main[0]), len(flat[0]))
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; cy = sc.cycles; cy.device = 'CPU'; sc.render.threads_mode = 'FIXED'; sc.render.threads = 6

def colours(M, S):
    c = ALB[M].copy(); e = np.zeros((len(M), 3), np.float32); g = np.isin(M, GLASS)
    if night:
        on = g & (S > LIT); warm = np.array([1, .62, .30]); e[on] = warm * (.35 + .9 * ((S[on].astype(int) * 37 % 64) / 64))[:, None]; e[M == ID['skylight']] = np.array([1, .75, .48]) * .3
    c[g] = .12
    return c, e

def mesh(name, P, M, S, mat, uv=None):
    n = len(P); me = bpy.data.meshes.new(name); me.vertices.add(n * 4); me.vertices.foreach_set('co', P.reshape(-1).astype(np.float32)); me.loops.add(n * 4); me.loops.foreach_set('vertex_index', np.arange(n * 4, dtype=np.int32))
    me.polygons.add(n); me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 4); me.update(calc_edges=True)
    c, e = colours(M, S)
    for k, v in (('col', c), ('emi', e)): at = me.attributes.new(k, 'FLOAT_COLOR', 'FACE'); at.data.foreach_set('color', np.column_stack([v, np.ones(n)]).astype(np.float32).ravel())
    if uv is not None: l = me.uv_layers.new(name='bake'); l.data.foreach_set('uv', uv.reshape(-1).astype(np.float32))
    me.materials.append(mat); o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return o

def material(name, image=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; N, L = m.node_tree.nodes, m.node_tree.links; N.clear()
    o, d, e, s, c, k = [N.new('ShaderNode' + t) for t in ('OutputMaterial', 'BsdfDiffuse', 'Emission', 'AddShader', 'Attribute', 'Attribute')]
    c.attribute_name, k.attribute_name = 'col', 'emi'; L.new(c.outputs['Color'], d.inputs['Color']); L.new(k.outputs['Color'], e.inputs['Color']); L.new(d.outputs[0], s.inputs[0]); L.new(e.outputs[0], s.inputs[1]); L.new(s.outputs[0], o.inputs['Surface'])
    if hasattr(m, 'cycles'): m.cycles.emission_sampling = 'NONE'
    if image: t = N.new('ShaderNodeTexImage'); t.image = image; N.active = t
    return m

def image(name, w, h): i = bpy.data.images.new(name, w, h, float_buffer=True, alpha=False); i.colorspace_settings.name = 'Non-Color'; return i
def atlas(n, w=2048):
    """Two by two pixels for each quad, so samples sit inside it and never under a neighbour's edge."""
    h = 2 * math.ceil(n / (w // 2)); i = np.arange(n); u, v = (i % (w // 2)) * 2, (i // (w // 2)) * 2
    return np.stack([np.stack([(u + a * 2) / w, (v + b * 2) / h], -1) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], 1), w, h

before = a[5] if mode in ('day', 'night') and len(a) > 5 else None
if before:
    key = lambda m: np.ascontiguousarray(np.column_stack([np.round(m[0].reshape(-1, 12) * 100), m[1], m[2]]).astype(np.int32)).view('V56').ravel()
    om, of, *_ = model.load(before); om, _ = model.split(om, of, plan['region']); ko, kn = key(om), key(main); _, u = np.unique(np.r_[ko, kn], return_inverse=True); first = np.full(u.max() + 1, -1); first[u[:len(ko)]] = np.arange(len(ko)); was = first[u[len(ko):]]
    # walls beside a piece that came or went stand in different light now: bake those again too (20 m cells, and their neighbours)
    cell = lambda P: np.floor(P.reshape(len(P), 4, 3).mean(1) / 20).astype(int) @ np.array([1, 10000, 100000000]); moved = np.r_[cell(om[0][~np.isin(ko, kn)]), cell(main[0][was < 0])]
    if len(moved): moved = np.unique(np.unique(moved)[:, None] + np.array([i + j * 10000 + k * 100000000 for i in (-1, 0, 1) for j in (-1, 0, 1) for k in (-1, 0, 1)])); was[np.isin(cell(main[0]), moved)] = -1
    main = [m[was < 0] for m in every]; log('to bake', len(main[0]))
uvM, wM, hM = atlas(len(main[0])); W = px; H = round(px * (y1 - y0) / (x1 - x0)); uvF = (flat[0][:, :, :2] - (x0, y0)) / (x1 - x0, y1 - y0)
probes = [(n, k, p) for n in MESH for k, p in enumerate(I[n])]; top = dict(palmAFar=0, palmBFar=0, palmA=9.4, palmB=7.6, treeA=6.2, treeB=6.2, car0=1.7, car1=2, car2=1.8, man=2, robe=2, abaya=2, child=1.4, streetlamp=8, lantern=3.2, bench=1, bollard=1, cafe=3.2)
pp = np.array([(p[0], p[1], p[2] + top[n] * p[4]) for n, k, p in probes], np.float32); pq = np.stack([pp + np.array(d, np.float32) * .03 for d in ((-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0))], 1); uvP, wP, hP = atlas(len(pq), 256)
imgs = dict(main=image('main', wM, hM), flat=image('flat', W, H), probe=image('probe', wP, hP))
obj = dict(main=mesh('Downtown', *main, material('town', imgs['main']), uvM), flat=mesh('Ground and roofs', *flat, material('ground', imgs['flat']), uvF), probe=mesh('Probes', pq, np.full(len(pq), ID['white']), np.zeros(len(pq), int), material('probes', imgs['probe']), uvP))
prop = material('props')
if before: mesh('Unchanged', *[m[was >= 0] for m in every], prop)
for n, (P, M, S) in MESH.items():
    if not I[n]: continue  # far copies are for the browser
    base = mesh(n, P, M, S, prop)
    for k, p in enumerate(I[n]): o = base if k == 0 else bpy.data.objects.new(f'{n}.{k}', base.data); o.location = p[:3]; o.rotation_euler = (0, 0, p[3]); o.scale = (p[4],) * 3; k and sc.collection.objects.link(o)
# neighbours outside the site: only there to cast shadows and bounce light
ids = {m['id'] for m in plan['masses']}; q = D.Quads()
for b in plan['buildings']:
    if b['id'] in ids or b['h'] < 4: continue
    r = b['ring']; D.loft(q, [[(*p, z) for p in r] for z in (0, b['h'])], 'stone'); D.fan(q, r, b['h'], 'roof')
if q.P: mesh('Neighbours', *q.done(), material('neighbours'))
g = D.Quads(); c = ((x0 + x1) / 2, (y0 + y1) / 2); g.add([[(c[0] - 2500, c[1] - 2500, -2), (c[0] + 2500, c[1] - 2500, -2), (c[0] + 2500, c[1] + 2500, -2), (c[0] - 2500, c[1] + 2500, -2)]], 'g_base'); mesh('Beyond', *g.done(), prop)

world = bpy.data.worlds.new('sky'); sc.world = world; world.use_nodes = True; bg = world.node_tree.nodes['Background'] if 'Background' in world.node_tree.nodes else None
if bg is None: bg = world.node_tree.nodes.new('ShaderNodeBackground'); o = world.node_tree.nodes.new('ShaderNodeOutputWorld'); world.node_tree.links.new(bg.outputs[0], o.inputs[0])
if not night:
    bg.inputs[0].default_value = (.27, .34, .47, 1); s = bpy.data.lights.new('Sun', 'SUN'); s.energy = math.pi; s.color = (1.62, 1.42, 1.10); s.angle = math.radians(1.1); o = bpy.data.objects.new('Sun', s); sc.collection.objects.link(o)
    az, el = math.radians(255), math.radians(33); import mathutils; o.rotation_euler = mathutils.Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el))).to_track_quat('Z', 'Y').to_euler()
else:
    bg.inputs[0].default_value = (.020, .019, .024, 1); COL = dict(street=(1, .70, .40), warm=(1, .66, .34), crown=(1, .74, .46), spire=(.95, .95, 1), jet=(1, .9, .72)); K = dict(street=5., warm=5., crown=2.2, spire=2.2, jet=1.5); data = {}
    for x, y, z, w, k in lights:
        if (w, k) not in data:
            l = bpy.data.lights.new(k, 'POINT'); l.energy = w * K[k]; l.color = COL[k]; l.shadow_soft_size = .25; data[w, k] = l
        o = bpy.data.objects.new(k, data[w, k]); o.location = (x, y, z); sc.collection.objects.link(o)
    # washes of light up the Burj, the Souk, The Palace and the mall front, as the real ones have
    for x, y, z, tx, ty, tz, w, ang in [(-110, -95, 3, -28, -20, 190, 4.5e5, 40), (95, -60, 8, -22, -5, 210, 4.5e5, 40), (-30, 120, 6, -25, 10, 200, 4.5e5, 40), (180, -215, 1, 230, -270, 14, 1.4e4, 90), (95, -330, 1, 150, -390, 14, 1.6e4, 95), (300, -215, 1, 345, -150, 14, 1.8e4, 100), (200, -110, 1, 235, -60, 12, 1.8e4, 100), (330, -290, 1, 430, -350, 60, 6e4, 60)]:
        l = bpy.data.lights.new('wash', 'SPOT'); l.energy = w; l.color = (1, .76, .5); l.spot_size = math.radians(ang); l.spot_blend = 1; l.shadow_soft_size = 1.5; o = bpy.data.objects.new('wash', l); o.location = (x, y, z); o.rotation_euler = (mathutils.Vector((tx - x, ty - y, tz - z)).to_track_quat('-Z', 'Y').to_euler()) if (mathutils := __import__('mathutils')) else None; sc.collection.objects.link(o)
cy.max_bounces = cy.diffuse_bounces = 2 if night else 4; cy.use_light_tree = True; cy.use_adaptive_sampling = False; cy.sample_clamp_indirect = 4; cy.sample_clamp_direct = 0; cy.samples = spp
cam = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.clip_end = 9000; cam.data.clip_start = 1
log('scene')
if mode == 'look':
    import mathutils
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.exposure = 2.2 if night else 0; sc.render.resolution_x, sc.render.resolution_y = (640, 360) if night else (960, 540); cy.use_denoising = True; cam.data.sensor_fit = 'VERTICAL'; cam.data.angle = math.radians(50)
    for k, v in enumerate(json.loads(a[5])):
        cam.location = v[:3]; cam.rotation_euler = mathutils.Vector([v[i + 3] - v[i] for i in range(3)]).to_track_quat('-Z', 'Y').to_euler(); sc.render.filepath = os.path.join(out, f'look{k}{"n" if night else ""}.png'); bpy.ops.render.render(write_still=True); log('look', k)
    sys.exit()
if mode == 'day': bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, 'downtown.blend'), compress=True); log('saved')
sc.render.bake.use_pass_color = False; sc.render.bake.margin = 0
for k, o in obj.items():
    if before and k != 'main' and os.path.exists(os.path.join(before, f'{k}_{mode}.npy')): import shutil; shutil.copy(os.path.join(before, f'{k}_{mode}.npy'), out); continue
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True); bpy.context.view_layer.objects.active = o; cy.samples = {'probe': spp * 2, 'flat': 36 if night else 20}.get(k, spp)
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='IMAGE_TEXTURES', margin=2 if k == 'flat' else 0, use_clear=True); i = imgs[k]; v = np.empty(len(i.pixels), np.float32); i.pixels.foreach_get(v); v = v.reshape(i.size[1], i.size[0], -1)[:, :, :3]
    if before and k == 'main':  # lay the new samples and the old ones on one sheet
        _, w, h = atlas(len(every[0])); full = np.zeros((h, w, 3), np.float32); old = np.load(os.path.join(before, f'main_{mode}.npy')); at = lambda i: ((i % 1024) * 2, (i // 1024) * 2)
        for to, src, fr in ((np.nonzero(was < 0)[0], v, np.arange(len(main[0]))), (np.nonzero(was >= 0)[0], old, was[was >= 0])):
            (x, y), (p, q) = at(to), at(fr)
            for c in (0, 1):
                for d in (0, 1): full[y + d, x + c] = src[q + d, p + c]
        v = full
    np.save(os.path.join(out, f'{k}_{mode}.npy'), v.astype(np.float16)); log('baked', k, v.shape, v.mean(), v.max())
