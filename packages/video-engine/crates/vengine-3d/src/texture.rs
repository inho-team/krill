use gltf::texture::{MagFilter, WrappingMode};
use wgpu as w;
use wgpu::util::DeviceExt;

#[derive(Default)]
pub struct Maps {
    pub images: [Option<Image>; 3],
    pub strength: f32,
}
pub struct Image {
    pub bytes: Vec<u8>,
    pub wrap: [u32; 2],
    pub nearest: bool,
    pub size: (u32, u32),
}

fn wrap(mode: WrappingMode) -> u32 {
    match mode {
        WrappingMode::ClampToEdge => 0,
        WrappingMode::Repeat => 1,
        WrappingMode::MirroredRepeat => 2,
    }
}
impl Image {
    fn read(tex: gltf::Texture, blob: &[u8]) -> Result<Self, String> {
        let gltf::image::Source::View { view, mime_type } = tex.source().source() else {
            return Err("embed GLB textures in the file as PNG or JPEG".into());
        };
        let png = match mime_type {
            "image/png" => true,
            "image/jpeg" => false,
            _ => return Err("only PNG or JPEG textures are supported".into()),
        };
        let bytes = blob
            .get(view.offset()..view.offset() + view.length())
            .ok_or("GLB image range error")?;
        let fmt = if png {
            image::ImageFormat::Png
        } else {
            image::ImageFormat::Jpeg
        };
        let size = image::ImageReader::with_format(std::io::Cursor::new(bytes), fmt)
            .into_dimensions()
            .map_err(|e| e.to_string())?;
        if size.0.max(size.1) > 8192 || size.0.min(size.1) == 0 {
            return Err("each side of a texture must be 1 to 8192 pixels".into());
        }
        let sampler = tex.sampler();
        Ok(Self {
            bytes: bytes.to_vec(),
            size,
            wrap: [wrap(sampler.wrap_s()), wrap(sampler.wrap_t())],
            nearest: sampler.mag_filter() == Some(MagFilter::Nearest),
        })
    }
}
impl Maps {
    /// Reads the images that the material mat needs only from inside the GLB data blob and registers them in maps.
    pub fn read(
        mat: gltf::Material,
        blob: &[u8],
        maps: &mut Vec<Self>,
    ) -> Result<(u32, u32), String> {
        let pbr = mat.pbr_metallic_roughness();
        let normal = mat.normal_texture();
        let layers = [
            pbr.base_color_texture()
                .map(|v| (v.texture(), v.tex_coord())),
            pbr.metallic_roughness_texture()
                .map(|v| (v.texture(), v.tex_coord())),
            normal.as_ref().map(|v| (v.texture(), v.tex_coord())),
        ];
        let Some((_, set)) = layers.iter().flatten().next() else {
            return Ok((0, 0));
        };
        let mut m = Maps {
            strength: normal.map_or(0., |v| v.scale()),
            ..Default::default()
        };
        let uv = *set;
        let mut pixels: u64 = maps
            .iter()
            .flat_map(|m| m.images.iter().flatten())
            .map(|v| v.size.0 as u64 * v.size.1 as u64)
            .sum();
        for (i, layer) in layers.into_iter().enumerate() {
            if let Some((texture, set)) = layer {
                if set != uv {
                    return Err("all textures of a material must use the same UV set".into());
                }
                let image = Image::read(texture, blob)?;
                pixels += image.size.0 as u64 * image.size.1 as u64;
                if pixels > 100_000_000 || maps.len() > 256 {
                    return Err("the scene exceeds the texture size limit".into());
                }
                m.images[i] = Some(image);
            }
        }
        maps.push(m);
        Ok(((maps.len() - 1) as u32, uv))
    }
    /// Uploads textures with device d and queue q and makes the bindings to connect to pipeline.
    pub fn bind(
        &self,
        d: &w::Device,
        q: &w::Queue,
        pipeline: &w::RenderPipeline,
    ) -> Result<w::BindGroup, String> {
        let mut views = Vec::new();
        let mut samplers = Vec::new();
        for (i, opt) in self.images.iter().enumerate() {
            let (size, bytes, wrap, nearest) = if let Some(img) = opt {
                let rgba = image::load_from_memory(&img.bytes)
                    .map_err(|e| e.to_string())?
                    .into_rgba8();
                (img.size, rgba.into_raw(), img.wrap, img.nearest)
            } else {
                ((1, 1), vec![255; 4], [1, 1], false)
            };
            let tex = d.create_texture_with_data(
                q,
                &w::TextureDescriptor {
                    label: None,
                    size: w::Extent3d {
                        width: size.0,
                        height: size.1,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: w::TextureDimension::D2,
                    format: if i == 0 {
                        w::TextureFormat::Rgba8UnormSrgb
                    } else {
                        w::TextureFormat::Rgba8Unorm
                    },
                    usage: w::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                },
                w::util::TextureDataOrder::LayerMajor,
                &bytes,
            );
            views.push(tex.create_view(&Default::default()));
            let addr = |v| match v {
                0 => w::AddressMode::ClampToEdge,
                2 => w::AddressMode::MirrorRepeat,
                _ => w::AddressMode::Repeat,
            };
            let filter = if nearest {
                w::FilterMode::Nearest
            } else {
                w::FilterMode::Linear
            };
            samplers.push(d.create_sampler(&w::SamplerDescriptor {
                address_mode_u: addr(wrap[0]),
                address_mode_v: addr(wrap[1]),
                mag_filter: filter,
                min_filter: filter,
                ..Default::default()
            }));
        }
        let mut entries = vec![];
        for i in 0..3 {
            entries.push(w::BindGroupEntry {
                binding: 2 * i as u32,
                resource: w::BindingResource::TextureView(&views[i]),
            });
            entries.push(w::BindGroupEntry {
                binding: 2 * i as u32 + 1,
                resource: w::BindingResource::Sampler(&samplers[i]),
            });
        }
        let params = d.create_buffer_init(&w::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(&[self.strength, 0., 0., 0.]),
            usage: w::BufferUsages::UNIFORM,
        });
        entries.push(w::BindGroupEntry {
            binding: 6,
            resource: params.as_entire_binding(),
        });
        Ok(d.create_bind_group(&w::BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(2),
            entries: &entries,
        }))
    }
}
