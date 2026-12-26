use crate::{
    config::{Camera, Config, Style, rgb},
    mesh::Vertex,
};
use glam::{Mat4, Vec3};
use std::sync::{Arc, Mutex, OnceLock};
use tiny_skia::Pixmap;
use wgpu::{self as w, util::DeviceExt};

const COLOR: w::TextureFormat = w::TextureFormat::Rgba8Unorm;
const DEPTH: w::TextureFormat = w::TextureFormat::Depth32Float;
const FLOATS: usize = 44 + 128 * 28;
const SHADOW: u32 = 1536;
struct Gpu {
    device: w::Device,
    queue: w::Queue,
    depth: w::RenderPipeline,
    color: w::RenderPipeline,
    /// See-through parts: draws the depth of the frontmost face first and blends color only on that face.
    front: w::RenderPipeline,
    blend: w::RenderPipeline,
    // Protected per frame so that Rayon jobs do not use the same GPU surface at once.
    targets: [Mutex<Option<Targets>>; 3],
    next: std::sync::atomic::AtomicUsize,
}
struct Targets {
    animated: Option<w::Buffer>,
    size: (u32, u32),
    color: w::Texture,
    msaa: w::TextureView,
    depth: w::TextureView,
    shadow: w::TextureView,
    readback: w::Buffer,
    stride: u32,
    uniform: w::Buffer,
    depth_group: w::BindGroup,
    color_group: w::BindGroup,
}

impl Targets {
    /// Buffer for moving vertices. If any object deforms, it is made when the render target is acquired.
    fn animated(&self) -> Result<&w::Buffer, String> {
        self.animated
            .as_ref()
            .ok_or_else(|| "the buffer for moving vertices is not ready".into())
    }
}
pub struct Renderer {
    gpu: Arc<Gpu>,
    cinema: Option<crate::cinema::Cinema>,
    env: w::BindGroup,
    maps: Vec<w::BindGroup>,
    surfaces: Vec<Vec<(u32, std::ops::Range<u32>)>>,
    motion: crate::motion::Motion,
    vertices: w::Buffer,
    rigs: Vec<crate::rig::Animated>,
    // Records the start of each skeletal part placed back to back in the frame update buffer, in bytes.
    offsets: Vec<Option<u64>>,
    animated_bytes: u64,
    instances: w::Buffer,
    batches: Vec<crate::batches::Batch>,
    /// (time, node index to show) per part. Empty means always visible.
    stages: Vec<Vec<(f32, Option<usize>)>>,
    opacity: Vec<f32>,
    center: Vec3,
    radius: f32,
    background: w::Color,
    camera: Camera,
    path: Option<crate::direction::CameraPath>,
    style: Style,
    light: Vec3,
}

impl Gpu {
    fn init() -> Result<Arc<Self>, String> {
        let instance = w::Instance::default();
        let adapter = pollster::block_on(instance.request_adapter(&Default::default()))
            .ok_or("no wgpu GPU adapter")?;
        let (device, queue) = pollster::block_on(adapter.request_device(&Default::default(), None))
            .map_err(|e| e.to_string())?;
        device.push_error_scope(w::ErrorFilter::Validation);
        let shader = device.create_shader_module(w::include_wgsl!("model.wgsl"));
        let formats = |blend, write_mask| {
            [Some(w::ColorTargetState {
                format: COLOR,
                blend,
                write_mask,
            })]
        };
        let pipeline = |depth_only: bool,
                        layout: Option<&w::PipelineLayout>,
                        targets: &[Option<w::ColorTargetState>],
                        depth_compare: w::CompareFunction| {
            device.create_render_pipeline(&w::RenderPipelineDescriptor{
            label:None,layout, cache:None,multiview:None,
            vertex:w::VertexState{module:&shader,entry_point:Some(if depth_only{"depth"}else{"project"}),compilation_options:Default::default(),
                buffers:&[w::VertexBufferLayout{array_stride:size_of::<Vertex>() as u64,step_mode:w::VertexStepMode::Vertex,
                    attributes:&w::vertex_attr_array![0=>Float32x3,1=>Float32x3,2=>Float32x3,3=>Float32x2,5=>Float32x2]},
                    w::VertexBufferLayout{array_stride:4,step_mode:w::VertexStepMode::Instance,attributes:&w::vertex_attr_array![4=>Uint32]}]},
            fragment:if depth_only{None}else{Some(w::FragmentState{module:&shader,entry_point:Some("shade"),
                compilation_options:Default::default(),targets})},
            primitive:Default::default(),
            depth_stencil:Some(w::DepthStencilState{format:DEPTH,depth_write_enabled:true,depth_compare,
                stencil:Default::default(),bias:Default::default()}),
            multisample:w::MultisampleState{count:if depth_only{1}else{4},..Default::default()},
        })
        };
        let less = w::CompareFunction::Less;
        let solid = formats(None, w::ColorWrites::ALL);
        let depth = pipeline(true, None, &[], less);
        let color = pipeline(false, None, &solid, less);
        let groups = [0, 1, 2].map(|i| color.get_bind_group_layout(i));
        let layout = device.create_pipeline_layout(&w::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &groups.each_ref(),
            push_constant_ranges: &[],
        });
        // The blend ratio differs per part, so it is passed as a constant when drawing.
        let mix = w::BlendComponent {
            src_factor: w::BlendFactor::Constant,
            dst_factor: w::BlendFactor::OneMinusConstant,
            operation: w::BlendOperation::Add,
        };
        let mixed = w::BlendState {
            color: mix,
            alpha: mix,
        };
        let hidden = formats(None, w::ColorWrites::empty());
        let front = pipeline(false, Some(&layout), &hidden, less);
        let blend = pipeline(
            false,
            Some(&layout),
            &formats(Some(mixed), w::ColorWrites::ALL),
            w::CompareFunction::Equal,
        );
        if let Some(e) = pollster::block_on(device.pop_error_scope()) {
            return Err(e.to_string());
        }
        Ok(Arc::new(Self {
            device,
            queue,
            depth,
            color,
            front,
            blend,
            targets: std::array::from_fn(|_| Mutex::new(None)),
            next: 0.into(),
        }))
    }
    fn targets(&self, size: (u32, u32)) -> Targets {
        let d = &self.device;
        let texture = |size: (u32, u32), format, sample_count, usage| {
            d.create_texture(&w::TextureDescriptor {
                label: None,
                size: w::Extent3d {
                    width: size.0,
                    height: size.1,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count,
                format,
                usage: w::TextureUsages::RENDER_ATTACHMENT | usage,
                dimension: w::TextureDimension::D2,
                view_formats: &[],
            })
        };
        let color = texture(size, COLOR, 1, w::TextureUsages::COPY_SRC);
        let msaa =
            texture(size, COLOR, 4, w::TextureUsages::empty()).create_view(&Default::default());
        let depth =
            texture(size, DEPTH, 4, w::TextureUsages::empty()).create_view(&Default::default());
        let shadow = texture(
            (SHADOW, SHADOW),
            DEPTH,
            1,
            w::TextureUsages::TEXTURE_BINDING,
        )
        .create_view(&Default::default());
        let stride = (size.0 * 4).next_multiple_of(w::COPY_BYTES_PER_ROW_ALIGNMENT);
        let readback = d.create_buffer(&w::BufferDescriptor {
            label: None,
            size: stride as u64 * size.1 as u64,
            usage: w::BufferUsages::COPY_DST | w::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let uniform = d.create_buffer(&w::BufferDescriptor {
            label: None,
            size: (FLOATS * 4) as u64,
            usage: w::BufferUsages::UNIFORM | w::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let sampler = d.create_sampler(&w::SamplerDescriptor {
            compare: Some(w::CompareFunction::LessEqual),
            mag_filter: w::FilterMode::Linear,
            min_filter: w::FilterMode::Linear,
            ..Default::default()
        });
        let entries = [
            w::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            },
            w::BindGroupEntry {
                binding: 1,
                resource: w::BindingResource::TextureView(&shadow),
            },
            w::BindGroupEntry {
                binding: 2,
                resource: w::BindingResource::Sampler(&sampler),
            },
        ];
        let depth_group = d.create_bind_group(&w::BindGroupDescriptor {
            label: None,
            layout: &self.depth.get_bind_group_layout(0),
            entries: &entries[..1],
        });
        let color_group = d.create_bind_group(&w::BindGroupDescriptor {
            label: None,
            layout: &self.color.get_bind_group_layout(0),
            entries: &entries,
        });
        Targets {
            animated: None,
            size,
            color,
            msaa,
            depth,
            shadow,
            readback,
            stride,
            uniform,
            depth_group,
            color_group,
        }
    }
}

impl Renderer {
    /// Renders mesh at the pixel size with the settings cfg, looking up relative paths from base.
    /// Samples intermediate positions only when there are keyframes, to keep the existing framing of scenes with straight movement.
    pub fn at(
        size: (u32, u32),
        cfg: &Config,
        mesh: &crate::mesh::Mesh,
        base: &std::path::Path,
    ) -> Result<Self, String> {
        static GPU: OnceLock<Result<Arc<Gpu>, String>> = OnceLock::new();
        let gpu = GPU.get_or_init(Gpu::init).clone()?;
        if size.0 == 0 || size.1 == 0 || size.0.max(size.1) > 4096 {
            return Err("the render size must be between 1 and 4096".into());
        }
        let motion = crate::motion::Motion::new(&cfg.parts)?;
        let (center, radius) = bounds(cfg, mesh, &motion)?;
        let (packed, ids, batches) = crate::batches::pack(mesh, |i| {
            let p = &cfg.parts[i as usize];
            !p.stages.is_empty() || p.opacity.is_some_and(|x| x < 1.)
        });
        let stages = cfg
            .parts
            .iter()
            .map(|p| {
                let nodes = p.nodes();
                let index = |s: &crate::config::Stage| {
                    s.node
                        .as_deref()
                        .and_then(|n| nodes.iter().position(|m| *m == Some(n)))
                };
                p.stages.iter().map(|s| (s.time, index(s))).collect()
            })
            .collect();
        let rigs = mesh.rigs.clone();
        let mut offsets = vec![None; batches.len()];
        let mut animated_bytes = 0;
        for obj in &rigs {
            let index = batches
                .iter()
                .position(|b| ids[b.instances.start as usize] == obj.part)
                .ok_or("missing GLB instance")?;
            offsets[index] = Some(animated_bytes);
            animated_bytes += (obj.range.len() * size_of::<Vertex>()) as u64;
        }
        let maps = mesh
            .maps
            .iter()
            .map(|m| m.bind(&gpu.device, &gpu.queue, &gpu.color))
            .collect::<Result<Vec<_>, _>>()?;
        let surfaces = batches
            .iter()
            .map(|b| {
                let mut start = b.vertices.start;
                packed[start as usize..b.vertices.end as usize]
                    .chunk_by(|a, b| a.map == b.map)
                    .map(|v| {
                        let first = start;
                        start += v.len() as u32;
                        (v[0].map, first..start)
                    })
                    .collect()
            })
            .collect();
        let instances = gpu
            .device
            .create_buffer_init(&w::util::BufferInitDescriptor {
                label: None,
                contents: bytemuck::cast_slice(&ids),
                usage: w::BufferUsages::VERTEX,
            });
        let vertices = gpu
            .device
            .create_buffer_init(&w::util::BufferInitDescriptor {
                label: None,
                contents: bytemuck::cast_slice(&packed),
                usage: w::BufferUsages::VERTEX,
            });
        let [r, g, b] = rgb(&cfg.background)?.map(f64::from);
        let env = crate::cinema::environment(
            &gpu.device,
            &gpu.queue,
            &gpu.color,
            cfg.cinema
                .as_ref()
                .and_then(|c| c.hdri.as_ref())
                .map(|p| base.join(p))
                .as_deref(),
        )?;
        Ok(Self {
            env,
            maps,
            surfaces,
            cinema: cfg.cinema.clone(),
            gpu,
            motion,
            vertices,
            rigs,
            offsets,
            animated_bytes,
            instances,
            batches,
            stages,
            opacity: cfg.parts.iter().map(|p| p.opacity.unwrap_or(1.)).collect(),
            center,
            radius,
            background: w::Color { r, g, b, a: 1. },
            camera: cfg.camera,
            path: cfg.camera_path.clone(),
            style: cfg.style,
            light: Vec3::from(cfg.light).normalize(),
        })
    }
    fn uniforms(&self, aspect: f32, time: f32, sample: u32) -> Result<[f32; FLOATS], String> {
        let lerp = |[a, b]: [f32; 2]| a + (b - a) * time;
        let r = self.radius;
        let pose = self.motion.pose(time)?;
        let view = self
            .path
            .as_ref()
            .map_or(self.camera, |p| p.sample(time, &pose));
        let (mut camera, mut eye, ortho) = match view {
            Camera::Orbit(c) => {
                let (sa, ca) = lerp(c.azimuth).to_radians().sin_cos();
                let (se, ce) = lerp(c.elevation).to_radians().sin_cos();
                let eye = self.center + 4. * r * Vec3::new(ce * ca, ce * sa, se);
                let fovy = 2. * (0.32 / (aspect.min(1.) * lerp(c.zoom))).atan();
                (
                    Mat4::perspective_rh(fovy, aspect, 2. * r, 6. * r)
                        * Mat4::look_at_rh(eye, self.center, Vec3::Z),
                    eye,
                    false,
                )
            }
            Camera::Fixed {
                eye,
                target,
                fov_y,
                ortho_height,
            } => {
                let eye = Vec3::from(eye);
                let target = Vec3::from(target);
                let dir = (eye - target).normalize();
                let up = if dir.x == 0. && dir.y == 0. {
                    Vec3::Y
                } else {
                    Vec3::Z
                };
                let far = eye.distance(self.center) + 2. * r;
                let near = (eye.distance(target) * 0.001).min(far * 0.01);
                let proj = match (ortho_height, fov_y) {
                    (Some(height), _) => {
                        let h = height * 0.5;
                        Mat4::orthographic_rh(-aspect * h, aspect * h, -h, h, near, far)
                    }
                    (None, Some(fov)) => Mat4::perspective_rh(fov.to_radians(), aspect, near, far),
                    (None, None) => {
                        return Err("the fixed camera has neither fov_y nor ortho_height".into());
                    }
                };
                (
                    proj * Mat4::look_at_rh(eye, target, up),
                    if ortho_height.is_some() { dir } else { eye },
                    ortho_height.is_some(),
                )
            }
        };
        if let Some(c) = &self.cinema {
            let target = match view {
                Camera::Orbit(_) => self.center,
                Camera::Fixed { target, .. } => target.into(),
            };
            let up = if eye.x == target.x && eye.y == target.y {
                Vec3::Y
            } else {
                Vec3::Z
            };
            c.lens(&mut camera, &mut eye, target, up, sample);
        }
        let up = if self.light.z.abs() > 0.99 {
            Vec3::Y
        } else {
            Vec3::Z
        };
        let sun = Mat4::orthographic_rh(-r, r, -r, r, r, 5. * r)
            * Mat4::look_at_rh(self.center + self.light * 3. * r, self.center, up);
        let mut data = [0.; FLOATS];
        data[..16].copy_from_slice(&camera.to_cols_array());
        data[16..32].copy_from_slice(&sun.to_cols_array());
        data[32..36].copy_from_slice(&eye.extend(time).to_array());
        data[36..40].copy_from_slice(&self.light.extend(if ortho { 1. } else { 0. }).to_array());
        if let Some(c) = &self.cinema {
            data[40] = c.exposure;
            data[41] = c.shadow_radius;
        }
        for (chunk, m) in data[44..].chunks_exact_mut(28).zip(pose) {
            chunk[..16].copy_from_slice(&m.to_cols_array());
            chunk[16..].copy_from_slice(&m.inverse().transpose().to_cols_array()[..12]);
        }
        Ok(data)
    }
    /// Splits the indexes of the batches to draw at progress time into opaque and see-through ones.
    /// See-through ones are ordered from the farthest from the viewpoint in data.
    fn visible(&self, time: f32, data: &[f32; FLOATS]) -> (Vec<usize>, Vec<usize>) {
        let shown = |b: &crate::batches::Batch| {
            let stages = &self.stages[b.part as usize];
            let i = stages.partition_point(|s| s.0 <= time);
            stages
                .get(i.saturating_sub(1))
                .is_none_or(|s| s.1 == Some(b.node))
        };
        let (solid, mut clear): (Vec<_>, Vec<_>) = (0..self.batches.len())
            .filter(|&i| shown(&self.batches[i]))
            .partition(|&i| self.opacity[self.batches[i].part as usize] >= 1.);
        let eye = Vec3::from_slice(&data[32..35]);
        let distance = |i: usize| {
            let b = &self.batches[i];
            let m = Mat4::from_cols_slice(&data[44 + 28 * b.part as usize..][..16]);
            let p = m.transform_point3(b.center);
            // With orthographic projection, eye holds the view direction.
            if data[39] > 0.5 {
                -p.dot(eye)
            } else {
                p.distance(eye)
            }
        };
        clear.sort_by(|&a, &b| distance(b).total_cmp(&distance(a)));
        (solid, clear)
    }
    fn acquire(
        &self,
        size: (u32, u32),
    ) -> Result<std::sync::MutexGuard<'_, Option<Targets>>, String> {
        let gpu = &self.gpu;
        let slots = if size.0 * size.1 > 4_000_000 { 1 } else { 3 };
        let slot = gpu.next.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % slots;
        let available = (0..slots).find_map(|i| gpu.targets[(slot + i) % slots].try_lock().ok());
        let mut guard = match available {
            Some(guard) => guard,
            None => gpu.targets[slot].lock().map_err(|e| e.to_string())?,
        };
        if guard.as_ref().is_some_and(|t| t.size != size) {
            *guard = None;
        }
        let t = guard.get_or_insert_with(|| gpu.targets(size));
        if self.animated_bytes > 0
            && t.animated
                .as_ref()
                .is_none_or(|v| v.size() < self.animated_bytes)
        {
            t.animated = Some(gpu.device.create_buffer(&w::BufferDescriptor {
                label: Some("Animated vertices"),
                size: self.animated_bytes,
                usage: w::BufferUsages::VERTEX | w::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
        }
        Ok(guard)
    }

    /// With an open shutter, rotates the buffer for each sample. When only the lens moves, the shadow is shared.
    pub fn draw(&self, pm: &mut Pixmap, time: f32) -> Result<(), String> {
        let size = (pm.width(), pm.height());
        let Some(c) = self
            .cinema
            .as_ref()
            .filter(|c| c.samples > 1 && (c.shutter > 0. || c.aperture_mm > 0.))
        else {
            let slot = self.acquire(size)?;
            return self.draw_sample(slot.as_ref(), pm, time, time, 0);
        };
        let mut sum = vec![0f32; pm.data().len()];
        let lut: [f32; 256] = std::array::from_fn(|i| (i as f32 / 255.).powf(2.2));
        let shared = (c.shutter == 0.).then(|| self.acquire(size)).transpose()?;
        for i in 0..c.samples {
            let dt = ((i as f32 + 0.5) / c.samples as f32 - 0.5) * c.shutter;
            {
                let local;
                let slot = if let Some(slot) = &shared {
                    slot
                } else {
                    local = self.acquire(size)?;
                    &local
                };
                // The stage is chosen at the middle time of the frame, so two stages never show at once.
                self.draw_sample(slot.as_ref(), pm, (time + dt).clamp(0., 1.), time, i)?;
            }
            for (v, b) in sum.iter_mut().zip(pm.data()) {
                *v += lut[*b as usize];
            }
        }
        drop(shared);
        for (b, v) in pm.data_mut().iter_mut().zip(sum) {
            *b = ((v / c.samples as f32).powf(1. / 2.2) * 255.).round() as u8;
        }
        Ok(())
    }
    /// Draws one batch into pass. Shadows do not use materials.
    fn draw_batch(
        &self,
        pass: &mut w::RenderPass,
        t: &Targets,
        index: usize,
        shadow: bool,
    ) -> Result<(), String> {
        let b = &self.batches[index];
        let base = if let Some(offset) = self.offsets[index] {
            pass.set_vertex_buffer(0, t.animated()?.slice(offset..));
            b.vertices.start
        } else {
            pass.set_vertex_buffer(0, self.vertices.slice(..));
            0
        };
        if shadow {
            pass.draw(
                b.vertices.start - base..b.vertices.end - base,
                b.instances.clone(),
            );
            return Ok(());
        }
        for (map, range) in &self.surfaces[index] {
            pass.set_bind_group(2, &self.maps[*map as usize], &[]);
            pass.draw(range.start - base..range.end - base, b.instances.clone());
        }
        Ok(())
    }
    fn draw_sample(
        &self,
        targets: Option<&Targets>,
        pm: &mut Pixmap,
        time: f32,
        stage_time: f32,
        sample: u32,
    ) -> Result<(), String> {
        let t = targets.ok_or("the 3D render target is not ready")?;
        let gpu = &self.gpu;
        let size = t.size;
        let data = self.uniforms(size.0 as f32 / size.1 as f32, time, sample)?;
        let (solid, clear) = self.visible(stage_time, &data);
        gpu.queue
            .write_buffer(&t.uniform, 0, bytemuck::cast_slice(&data));
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let update_geometry = sample == 0 || self.cinema.as_ref().is_some_and(|c| c.shutter > 0.);
        if update_geometry && !self.rigs.is_empty() {
            let buffer = t.animated()?;
            let mut offset = 0;
            for obj in &self.rigs {
                let frame = obj.sample(time)?;
                if frame.len() != obj.range.len() {
                    return Err("the number of deformed GLB vertices changed".into());
                }
                let bytes = bytemuck::cast_slice(&frame);
                gpu.queue.write_buffer(buffer, offset, bytes);
                offset += bytes.len() as u64;
            }
        }
        let view = t.color.create_view(&Default::default());
        let attachments = [Some(w::RenderPassColorAttachment {
            view: &t.msaa,
            resolve_target: Some(&view),
            ops: w::Operations {
                load: w::LoadOp::Clear(self.background),
                store: w::StoreOp::Discard,
            },
        })];
        for shadow in [true, false] {
            if shadow && !update_geometry {
                continue;
            }
            let mut pass = encoder.begin_render_pass(&w::RenderPassDescriptor {
                color_attachments: if shadow { &[] } else { &attachments },
                depth_stencil_attachment: Some(w::RenderPassDepthStencilAttachment {
                    view: if shadow { &t.shadow } else { &t.depth },
                    depth_ops: Some(w::Operations {
                        load: w::LoadOp::Clear(1.),
                        store: if shadow {
                            w::StoreOp::Store
                        } else {
                            w::StoreOp::Discard
                        },
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            pass.set_pipeline(if shadow { &gpu.depth } else { &gpu.color });
            pass.set_bind_group(
                0,
                if shadow {
                    &t.depth_group
                } else {
                    &t.color_group
                },
                &[],
            );
            if !shadow {
                pass.set_bind_group(1, &self.env, &[]);
            }
            pass.set_vertex_buffer(1, self.instances.slice(..));
            for &i in &solid {
                self.draw_batch(&mut pass, t, i, shadow)?;
            }
            if shadow {
                continue;
            }
            for &i in &clear {
                let a = f64::from(self.opacity[self.batches[i].part as usize]);
                pass.set_pipeline(&gpu.front);
                self.draw_batch(&mut pass, t, i, false)?;
                pass.set_pipeline(&gpu.blend);
                pass.set_blend_constant(w::Color {
                    r: a,
                    g: a,
                    b: a,
                    a,
                });
                self.draw_batch(&mut pass, t, i, false)?;
            }
        }
        encoder.copy_texture_to_buffer(
            t.color.as_image_copy(),
            w::TexelCopyBufferInfo {
                buffer: &t.readback,
                layout: w::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(t.stride),
                    rows_per_image: None,
                },
            },
            t.color.size(),
        );
        let submitted = gpu.queue.submit([encoder.finish()]);
        let slice = t.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(w::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
        gpu.device
            .poll(w::Maintain::WaitForSubmissionIndex(submitted));
        rx.recv()
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let row = size.0 as usize * 4;
        for (src, dst) in slice
            .get_mapped_range()
            .chunks_exact(t.stride as usize)
            .zip(pm.data_mut().chunks_exact_mut(row))
        {
            dst.copy_from_slice(&src[..row]);
        }
        t.readback.unmap();
        if self.style == Style::Blueprint {
            blueprint(pm);
        }
        Ok(())
    }
}

// Composites the visible faces, then detects brightness edges. Triangle split lines inside a mesh are not drawn.
fn blueprint(pm: &mut Pixmap) {
    let w = pm.width() as usize;
    let luminance: Vec<i32> = pm
        .pixels()
        .iter()
        .map(|p| (p.red() as i32 * 3 + p.green() as i32 * 6 + p.blue() as i32) / 10)
        .collect();
    for (i, p) in pm.data_mut().chunks_exact_mut(4).enumerate() {
        let l = luminance[i];
        let mut edge = 0;
        if i >= w && i + w < luminance.len() && i % w != 0 && i % w != w - 1 {
            let dx = (luminance[i - 1] - luminance[i + 1]).abs();
            let dy = (luminance[i - w] - luminance[i + w]).abs();
            edge = (dx.max(dy) - 6).clamp(0, 60);
        }
        let tone = (255 - l) / 3;
        p[0] = (240 - tone - edge * 5 / 2) as u8;
        p[1] = (246 - tone - edge * 2) as u8;
        p[2] = (255 - tone * 2 / 3 - edge * 3 / 2) as u8;
    }
}

/// Computes the center and radius of the total bounds from the part settings cfg and mesh, with motion applied.
pub fn bounds(
    cfg: &Config,
    mesh: &crate::mesh::Mesh,
    motion: &crate::motion::Motion,
) -> Result<(Vec3, f32), String> {
    let mut min = Vec3::splat(f32::INFINITY);
    let mut max = -min;
    let mut bounds =
        vec![(Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY)); cfg.parts.len()];
    for v in mesh.iter() {
        let (lo, hi) = &mut bounds[v.part as usize];
        *lo = lo.min(v.pos.into());
        *hi = hi.max(v.pos.into());
    }
    for obj in &mesh.rigs {
        let (lo, hi) = &mut bounds[obj.part as usize];
        for i in 1..=16 {
            for v in obj.sample(i as f32 / 16.)? {
                *lo = lo.min(v.pos.into());
                *hi = hi.max(v.pos.into());
            }
        }
    }
    let has_keyframes =
        !mesh.rigs.is_empty() || cfg.parts.iter().any(|part| !part.animation.is_empty());
    let mut times = motion.times();
    if has_keyframes {
        if times.len() > 2048 {
            return Err("a scene can have at most 2048 distinct keyframe times".into());
        }
        let mut samples = Vec::new();
        for pair in times.windows(2) {
            for i in 1..=8 {
                samples.push(pair[0] + (pair[1] - pair[0]) * i as f32 / 9.);
            }
        }
        times.extend(samples);
    }
    let visit = |f: &mut dyn FnMut(Vec3)| -> Result<(), String> {
        for &time in &times {
            let pose = motion.pose(time)?;
            if has_keyframes {
                for (&(a, b), m) in bounds.iter().zip(&pose) {
                    for x in [a.x, b.x] {
                        for y in [a.y, b.y] {
                            for z in [a.z, b.z] {
                                f(m.transform_point3(Vec3::new(x, y, z)));
                            }
                        }
                    }
                }
            } else {
                for v in mesh.iter() {
                    f(pose[v.part as usize].transform_point3(v.pos.into()));
                }
            }
        }
        Ok(())
    };
    visit(&mut |p| {
        min = min.min(p);
        max = max.max(p);
    })?;
    let center = (min + max) * 0.5;
    let mut radius = 0.0f32;
    visit(&mut |p| radius = radius.max(p.distance(center)))?;
    if !radius.is_finite() || !center.is_finite() || radius > 1e8 {
        return Err("out of the scene coordinate range".into());
    }
    if radius < 1e-6 {
        return Err("there is no model of a displayable size".into());
    }
    Ok((center, radius))
}
