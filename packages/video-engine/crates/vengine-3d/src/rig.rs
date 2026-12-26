use crate::mesh::Vertex;
use glam::{Mat4, Quat, Vec3};
use gltf::animation::{Interpolation, util::ReadOutputs};
use serde::Deserialize;

/// Settings that combine GLB poses and then apply IK, morphs and skinning in that order.
#[derive(Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    clip: Option<String>,
    blend_to: Option<String>,
    #[serde(default = "ramp")]
    blend: [f32; 2],
    #[serde(default)]
    ik: Vec<Goal>,
}
fn ramp() -> [f32; 2] {
    [0., 1.]
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Goal {
    end: String,
    chain: usize,
    target: [f32; 3],
}

#[derive(Clone)]
struct Joint {
    t: Vec3,
    r: Quat,
    s: Vec3,
    weights: Vec<f32>,
}
enum Data {
    Translation(Vec<Vec3>),
    Scale(Vec<Vec3>),
    Rotation(Vec<Quat>),
    Weights(Vec<f32>),
}
struct Channel {
    node: usize,
    times: Vec<f32>,
    step: bool,
    data: Data,
}
#[derive(Default)]
struct Clip {
    channels: Vec<Channel>,
    duration: f32,
}
impl Clip {
    fn read(file: &gltf::Gltf, name: Option<&str>, base: &[Joint]) -> Result<Self, String> {
        let mut result = Clip::default();
        let Some(name) = name else { return Ok(result) };
        let clip = file
            .animations()
            .find(|a| a.name() == Some(name) || format!("#{}", a.index()) == name)
            .ok_or_else(|| format!("the GLB has no animation {name}"))?;
        for ch in clip.channels() {
            let node = ch.target().node().index();
            let r = ch.reader(|_| file.blob.as_deref());
            let times: Vec<_> = r.read_inputs().ok_or("animation time error")?.collect();
            let n = times.len();
            if n == 0
                || times.iter().any(|t| !t.is_finite() || *t < 0.)
                || times.windows(2).any(|a| a[1] <= a[0])
            {
                return Err("GLB animation key time error".into());
            }
            let step = match ch.sampler().interpolation() {
                Interpolation::Step => true,
                Interpolation::Linear => false,
                _ => return Err("save the GLB animation as STEP or LINEAR".into()),
            };
            let data = match r.read_outputs().ok_or("animation output error")? {
                ReadOutputs::Translations(v) if v.len() == n => {
                    Data::Translation(v.map(Vec3::from).collect())
                }
                ReadOutputs::Scales(v) if v.len() == n => Data::Scale(v.map(Vec3::from).collect()),
                ReadOutputs::Rotations(v) => {
                    let q: Vec<_> = v
                        .into_f32()
                        .map(|a| Quat::from_array(a).normalize())
                        .collect();
                    if q.len() != n || q.iter().any(|q| !q.is_finite()) {
                        return Err("GLB rotation key error".into());
                    }
                    Data::Rotation(q)
                }
                ReadOutputs::MorphTargetWeights(v) => {
                    let w: Vec<_> = v.into_f32().collect();
                    if w.len() != n * base[node].weights.len() {
                        return Err("GLB expression key error".into());
                    }
                    Data::Weights(w)
                }
                _ => return Err("GLB key count error".into()),
            };
            result.duration = result.duration.max(times[n - 1]);
            result.channels.push(Channel {
                node,
                times,
                step,
                data,
            });
        }
        Ok(result)
    }
    fn sample(&self, base: &[Joint], t: f32) -> Vec<Joint> {
        let mut pose = base.to_vec();
        let time = t * self.duration;
        for ch in &self.channels {
            let j = &mut pose[ch.node];
            let idx = ch.times.partition_point(|v| *v <= time);
            let a = idx.saturating_sub(1);
            let b = idx.min(ch.times.len() - 1);
            let u = if a == b || ch.step {
                0.
            } else {
                (time - ch.times[a]) / (ch.times[b] - ch.times[a])
            };
            match &ch.data {
                Data::Translation(v) => j.t = v[a].lerp(v[b], u),
                Data::Scale(v) => j.s = v[a].lerp(v[b], u),
                Data::Rotation(v) => j.r = v[a].slerp(v[b], u),
                Data::Weights(v) => {
                    let n = j.weights.len();
                    for (i, w) in j.weights.iter_mut().enumerate() {
                        *w = v[a * n + i] * (1. - u) + v[b * n + i] * u;
                    }
                }
            }
        }
        pose
    }
}

struct Surface {
    node: usize,
    indices: Vec<usize>,
    pos: Vec<Vec3>,
    normals: Option<Vec<Vec3>>,
    morphs: Vec<Vec<Vec3>>,
    bones: Vec<(usize, Mat4)>,
    skin: Vec<([u16; 4], [f32; 4])>,
    color: [f32; 3],
    uv: Vec<[f32; 2]>,
    map: u32,
    factors: [f32; 2],
}
pub struct Rig {
    base: Vec<Joint>,
    order: Vec<usize>,
    parent: Vec<Option<usize>>,
    clips: [Clip; 2],
    mix: [f32; 2],
    goals: Vec<(usize, usize, Vec3)>,
    surfaces: Vec<Surface>,
}
/// Finds the index of the node called name in scene. When there is none, lists the names that exist.
fn find(scene: &gltf::Scene, name: &str) -> Result<usize, String> {
    let mut stack: Vec<_> = scene.nodes().collect();
    let (mut hits, mut names) = (vec![], vec![]);
    while let Some(n) = stack.pop() {
        stack.extend(n.children());
        if n.name() == Some(name) {
            hits.push(n.index());
        }
        names.extend(n.name().map(str::to_owned));
    }
    match hits[..] {
        [i] => Ok(i),
        [] => {
            const SHOWN: usize = 20;
            names.sort();
            let more = names.len().saturating_sub(SHOWN);
            names.truncate(SHOWN);
            let tail = if more > 0 {
                format!(" and {more} more")
            } else {
                String::new()
            };
            Err(format!(
                "node {name} not found (available: {}{tail})",
                names.join(", ")
            ))
        }
        _ => Err(format!("{} nodes are named {name}", hits.len())),
    }
}
fn convert() -> Mat4 {
    Mat4::from_rotation_x(std::f32::consts::FRAC_PI_2) * Mat4::from_scale(Vec3::splat(1000.))
}
impl Rig {
    /// Reads the animation of source with the options opts, within the mesh allowance limit. With node, uses only the meshes of that node and below.
    pub fn load(
        source: &mut crate::glb::Source,
        opts: &Settings,
        node: Option<&str>,
        mut limit: usize,
        maps: &mut Vec<crate::texture::Maps>,
    ) -> Result<Self, String> {
        let crate::glb::Source { file, materials } = source;
        let scene = file
            .default_scene()
            .or_else(|| file.scenes().next())
            .ok_or("the GLB has no scene")?;
        if file.nodes().len() > 4096
            || opts.ik.len() > 16
            || opts.blend.iter().any(|x| !(0.0..=1.).contains(x))
        {
            return Err("GLB node count, IK count or blend range error".into());
        }
        let mut base = vec![];
        for node in file.nodes() {
            let (t, r, s) = node.transform().decomposed();
            let mut weights = node
                .weights()
                .or_else(|| node.mesh().and_then(|m| m.weights()))
                .unwrap_or_default()
                .to_vec();
            if weights.is_empty() {
                if let Some(p) = node.mesh().and_then(|m| m.primitives().next()) {
                    weights.resize(p.morph_targets().count(), 0.)
                }
            }
            base.push(Joint {
                t: t.into(),
                r: Quat::from_array(r).normalize(),
                s: s.into(),
                weights,
            });
        }
        let mut parent = vec![None; base.len()];
        let mut seen = vec![false; base.len()];
        let mut order = vec![];
        let wanted = node.map(|name| find(&scene, name)).transpose()?;
        let mut stack: Vec<_> = scene.nodes().map(|n| (n, None, wanted.is_none())).collect();
        let mut surfaces = vec![];
        while let Some((node, par, inside)) = stack.pop() {
            let i = node.index();
            let inside = inside || wanted == Some(i);
            if seen[i] {
                return Err("duplicate GLB node".into());
            }
            seen[i] = true;
            parent[i] = par;
            order.push(i);
            stack.extend(node.children().map(|c| (c, Some(i), inside)));
            let Some(mesh) = node.mesh().filter(|_| inside) else {
                continue;
            };
            let mut bones = vec![];
            if let Some(skin) = node.skin() {
                let inverse: Vec<_> = skin
                    .reader(|_| file.blob.as_deref())
                    .read_inverse_bind_matrices()
                    .map(|m| m.map(|a| Mat4::from_cols_array_2d(&a)).collect())
                    .unwrap_or_else(|| vec![Mat4::IDENTITY; skin.joints().len()]);
                if inverse.len() != skin.joints().len() || inverse.is_empty() {
                    return Err("GLB bind matrix error".into());
                }
                bones.extend(skin.joints().map(|j| j.index()).zip(inverse));
            }
            for prim in mesh.primitives() {
                if prim.mode() != gltf::mesh::Mode::Triangles {
                    return Err("only triangle meshes are supported".into());
                }
                let r = prim.reader(|_| file.blob.as_deref());
                let positions = r.read_positions().ok_or("missing GLB positions")?;
                let n = positions.len();
                if n > 3_000_000 || n * base[i].weights.len() > 8_000_000 {
                    return Err("too many GLB vertices or morphs".into());
                }
                let indices: Vec<usize> = r.read_indices().map_or_else(
                    || (0..n).collect(),
                    |v| v.into_u32().map(|x| x as usize).collect(),
                );
                if indices.len() > limit
                    || indices.len() % 3 != 0
                    || indices.iter().any(|&x| x >= n)
                {
                    return Err("GLB index error".into());
                }
                limit -= indices.len();
                let mut skin = vec![];
                if !bones.is_empty() {
                    if r.read_joints(1).is_some() {
                        return Err("at most 4 joints per vertex are supported".into());
                    }
                    let joints = r.read_joints(0).ok_or("missing JOINTS_0")?.into_u16();
                    let weights = r.read_weights(0).ok_or("missing WEIGHTS_0")?.into_f32();
                    for (ids, w) in joints.zip(weights) {
                        let total: f32 = w.iter().sum();
                        if ids.iter().any(|&x| x as usize >= bones.len())
                            || !total.is_finite()
                            || total <= 0.
                            || w.iter().any(|x| *x < 0.)
                        {
                            return Err("joint or weight error".into());
                        }
                        skin.push((ids, w.map(|v| v / total)));
                    }
                    if skin.len() != n {
                        return Err("skin vertex count error".into());
                    }
                }
                let morphs: Vec<Vec<Vec3>> = r
                    .read_morph_targets()
                    .map(|(p, _, _)| {
                        p.map(|values| values.map(Vec3::from).collect())
                            .unwrap_or_else(|| vec![Vec3::ZERO; n])
                    })
                    .collect();
                if morphs.len() != base[i].weights.len() || morphs.iter().any(|v| v.len() != n) {
                    return Err("morph size error".into());
                }
                let normals = r
                    .read_normals()
                    .map(|v| v.map(Vec3::from).collect::<Vec<_>>());
                if normals.as_ref().is_some_and(|v| v.len() != n) {
                    return Err("normal count error".into());
                }
                let mat = prim.material();
                let (map, set) = if let Some(&pair) = materials.get(&mat.index()) {
                    pair
                } else {
                    let pair = crate::texture::Maps::read(
                        mat.clone(),
                        file.blob
                            .as_deref()
                            .ok_or("the GLB has no embedded buffer")?,
                        maps,
                    )?;
                    materials.insert(mat.index(), pair);
                    pair
                };
                let uv = if map == 0 {
                    vec![]
                } else {
                    let coords: Vec<_> = r
                        .read_tex_coords(set)
                        .ok_or_else(|| format!("the GLB has no TEXCOORD_{set}"))?
                        .into_f32()
                        .collect();
                    if coords.len() != n || coords.iter().flatten().any(|x| !x.is_finite()) {
                        return Err("GLB UV coordinate error".into());
                    }
                    coords
                };
                let pbr = mat.pbr_metallic_roughness();
                let [x, y, z, _] = pbr.base_color_factor();
                surfaces.push(Surface {
                    node: i,
                    uv,
                    map,
                    // Only meshes without a material use the default. The original engine also dropped the values of materials without textures.
                    factors: if mat.index().is_none() {
                        [0., 0.42]
                    } else {
                        [pbr.metallic_factor(), pbr.roughness_factor()]
                    },
                    indices,
                    pos: positions.map(Vec3::from).collect(),
                    normals,
                    morphs,
                    bones: bones.clone(),
                    skin,
                    color: [x, y, z].map(|v| v.powf(1. / 2.2)),
                });
            }
        }
        if surfaces
            .iter()
            .any(|s| s.bones.iter().any(|(id, _)| !seen[*id]))
        {
            return Err("joint is not in the active scene".into());
        }
        let clips = [
            Clip::read(file, opts.clip.as_deref(), &base)?,
            Clip::read(file, opts.blend_to.as_deref(), &base)?,
        ];
        let mut goals = vec![];
        for g in &opts.ik {
            let id = file
                .nodes()
                .find(|n| seen[n.index()] && n.name() == Some(&g.end))
                .ok_or("IK end joint not found")?
                .index();
            if !(1..=16).contains(&g.chain) || g.target.iter().any(|x| x.abs() > 1e6) {
                return Err("IK joint count or target error".into());
            }
            let mut ancestor = id;
            for _ in 0..g.chain {
                ancestor = parent[ancestor].ok_or("the IK chain is too long")?;
            }
            goals.push((
                id,
                g.chain,
                convert().inverse().transform_point3(g.target.into()),
            ));
        }
        Ok(Self {
            base,
            order,
            parent,
            clips,
            mix: if opts.blend_to.is_some() {
                opts.blend
            } else {
                [0.; 2]
            },
            goals,
            surfaces,
        })
    }
    fn world(&self, pose: &[Joint]) -> Vec<Mat4> {
        let mut out = vec![Mat4::IDENTITY; pose.len()];
        for &i in &self.order {
            let j = &pose[i];
            let m = Mat4::from_scale_rotation_translation(j.s, j.r, j.t);
            out[i] = self.parent[i].map_or(m, |p| out[p] * m);
        }
        out
    }
    /// Combines the pose at progress t and uses CCD to align the end direction in joint space with the target.
    fn solve(&self, t: f32) -> (Vec<Joint>, Vec<Mat4>) {
        let mut pose = self.clips[0].sample(&self.base, t);
        let u = self.mix[0] + (self.mix[1] - self.mix[0]) * t;
        if u > 0. {
            for (j, k) in pose.iter_mut().zip(self.clips[1].sample(&self.base, t)) {
                j.t = j.t.lerp(k.t, u);
                j.s = j.s.lerp(k.s, u);
                j.r = j.r.slerp(k.r, u);
                for (w, v) in j.weights.iter_mut().zip(k.weights) {
                    *w += u * (v - *w);
                }
            }
        }
        let mut world = self.world(&pose);
        for &(end, chain, target) in &self.goals {
            for _ in 0..16 {
                if world[end].w_axis.truncate().distance(target) < 1e-5 {
                    break;
                }
                let mut k = end;
                for _ in 0..chain {
                    let Some(parent) = self.parent[k] else {
                        break;
                    };
                    k = parent;
                    let inv = world[k].inverse();
                    let a = inv
                        .transform_point3(world[end].w_axis.truncate())
                        .normalize_or_zero();
                    let b = inv.transform_point3(target).normalize_or_zero();
                    if a != Vec3::ZERO && b != Vec3::ZERO {
                        pose[k].r = (pose[k].r * Quat::from_rotation_arc(a, b)).normalize();
                        world = self.world(&pose);
                    }
                }
            }
        }
        (pose, world)
    }
    /// Applies the pose at time t to part and returns the vertices with color and material set.
    pub fn sample(
        &self,
        t: f32,
        part: u32,
        color: Option<[f32; 3]>,
        material: [Option<f32>; 2],
    ) -> Result<Vec<Vertex>, String> {
        let (pose, world) = self.solve(t);
        let mut out = Vec::new();
        let root = convert();
        for s in &self.surfaces {
            let bones: Vec<_> = s.bones.iter().map(|(i, b)| root * world[*i] * *b).collect();
            let mut points = Vec::with_capacity(s.pos.len());
            for (i, &pos) in s.pos.iter().enumerate() {
                let mut p = pos;
                for (m, w) in s.morphs.iter().zip(&pose[s.node].weights) {
                    p += m[i] * *w;
                }
                let transform = if bones.is_empty() {
                    root * world[s.node]
                } else {
                    let (ids, weights) = s.skin[i];
                    (0..4).fold(Mat4::ZERO, |m, k| m + bones[ids[k] as usize] * weights[k])
                };
                let p = transform.transform_point3(p);
                if !p.is_finite() || p.abs().max_element() > 1e8 {
                    return Err("deformed GLB coordinate error".into());
                }
                let n = s.normals.as_ref().map_or(Vec3::ZERO, |ns| {
                    transform
                        .inverse()
                        .transpose()
                        .transform_vector3(ns[i])
                        .normalize_or_zero()
                });
                points.push((p, n));
            }
            for tri in s.indices.chunks_exact(3) {
                let mut tri = [tri[0], tri[1], tri[2]];
                if bones.is_empty() && world[s.node].determinant() < 0. {
                    tri.swap(1, 2);
                }
                let [a, b, c] = tri.map(|k| points[k].0);
                let face = (b - a).cross(c - a).try_normalize().unwrap_or(Vec3::Z);
                for i in tri {
                    let (p, n) = points[i];
                    out.push(Vertex {
                        part,
                        pos: p.into(),
                        normal: if n == Vec3::ZERO { face } else { n }.into(),
                        color: color.unwrap_or(s.color),
                        uv: s.uv.get(i).copied().unwrap_or_default(),
                        map: s.map,
                        material: std::array::from_fn(|j| material[j].unwrap_or(s.factors[j])),
                    });
                }
            }
        }
        Ok(out)
    }
}

#[derive(Clone)]
pub struct Animated {
    pub range: std::ops::Range<usize>,
    pub rig: std::sync::Arc<Rig>,
    pub part: u32,
    pub color: Option<[f32; 3]>,
    pub material: [Option<f32>; 2],
}
impl Animated {
    /// Computes the mesh vertices with the joint transforms at time t applied.
    pub fn sample(&self, t: f32) -> Result<Vec<Vertex>, String> {
        self.rig.sample(t, self.part, self.color, self.material)
    }
}
