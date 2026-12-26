use glam::{Mat4, Vec3};
use serde::Deserialize;
use std::path::Path;
use wgpu as w;

#[derive(Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Cinema {
    pub hdri: Option<String>,
    pub exposure: f32,
    pub shadow_radius: f32,
    pub aperture_mm: f32,
    pub focus_mm: Option<f32>,
    pub shutter: f32,
    pub samples: u32,
}
impl Default for Cinema {
    fn default() -> Self {
        Self {
            hdri: None,
            exposure: 1.,
            shadow_radius: 2.,
            aperture_mm: 0.,
            focus_mm: None,
            shutter: 0.,
            samples: 1,
        }
    }
}
impl Cinema {
    /// Checks that the lens and sample settings are valid for the projection given by ortho.
    pub fn check(&self, ortho: bool) -> Result<(), String> {
        if !(1..=64).contains(&self.samples)
            || !(0.0..=0.25).contains(&self.shutter)
            || !(0.0..=1000.).contains(&self.aperture_mm)
            || !(0.0..=8.).contains(&self.shadow_radius)
            || !(0.001..=100.).contains(&self.exposure)
            || self.focus_mm.is_some_and(|v| !(0.001..=1e8).contains(&v))
        {
            return Err("check the ranges of cinema samples (1–64), shutter (0–0.25), aperture, focus, shadow and exposure".into());
        }
        if self.aperture_mm > 0. && ortho {
            return Err("depth of field needs a perspective camera".into());
        }
        if (self.aperture_mm > 0. || self.shutter > 0.) && self.samples < 2 {
            return Err("lens or motion blur needs samples of 2 or more".into());
        }
        Ok(())
    }
    /// Adjusts the viewpoint eye and camera matrix cam of the i-th sample, based on the focus aim and up direction.
    pub fn lens(&self, cam: &mut Mat4, eye: &mut Vec3, aim: Vec3, up: Vec3, i: u32) {
        if self.aperture_mm == 0. {
            return;
        }
        let a = i as f32 * 2.3999631;
        let r = 0.5 * self.aperture_mm * ((i as f32 + 0.5) / self.samples as f32).sqrt();
        let forward = (aim - *eye).normalize();
        let right = forward.cross(up).normalize();
        let delta = r * (right * a.cos() + right.cross(forward) * a.sin());
        let focus = self.focus_mm.unwrap_or_else(|| aim.distance(*eye));
        let shift = (*cam * delta.extend(0.)).truncate() / focus;
        *cam = Mat4::from_translation(shift) * *cam * Mat4::from_translation(-delta);
        *eye += delta;
    }
}

/// Reads the environment map at path with device and queue and connects it to the render pipeline.
pub fn environment(
    device: &w::Device,
    queue: &w::Queue,
    pipeline: &w::RenderPipeline,
    path: Option<&Path>,
) -> Result<w::BindGroup, String> {
    let mut pixels = if let Some(path) = path {
        let reader = image::ImageReader::open(path).map_err(|e| e.to_string())?;
        let (x, y) = reader.into_dimensions().map_err(|e| e.to_string())?;
        if x != y * 2
            || x > 8192
            || !path
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("hdr"))
        {
            return Err(
                "hdri must be a Radiance HDR file with a 2:1 aspect ratio, at most 8192px".into(),
            );
        }
        image::open(path).map_err(|e| e.to_string())?.into_rgb32f()
    } else {
        image::Rgb32FImage::from_fn(128, 64, |x, y| {
            let sky = 0.12 + 0.5 * (1. - y as f32 / 64.);
            let panel = if ((12..35).contains(&x) || (85..98).contains(&x)) && (10..29).contains(&y)
            {
                3.
            } else {
                0.
            };
            image::Rgb([sky + panel, sky * 1.08 + panel, sky * 1.2 + panel])
        })
    };
    let levels = pixels.width().ilog2() + 1;
    let tex = device.create_texture(&w::TextureDescriptor {
        label: Some("HDR environment"),
        size: w::Extent3d {
            width: pixels.width(),
            height: pixels.height(),
            depth_or_array_layers: 1,
        },
        mip_level_count: levels,
        sample_count: 1,
        dimension: w::TextureDimension::D2,
        format: w::TextureFormat::Rgba16Float,
        usage: w::TextureUsages::TEXTURE_BINDING | w::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    for i in 0..levels {
        let (width, height) = pixels.dimensions();
        let data: Vec<[half::f16; 4]> = pixels
            .pixels()
            .map(|p| [p[0], p[1], p[2], 1.].map(|f| half::f16::from_f32(f.clamp(0., 65504.))))
            .collect();
        queue.write_texture(
            w::TexelCopyTextureInfo {
                mip_level: i,
                ..tex.as_image_copy()
            },
            bytemuck::cast_slice(&data),
            w::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 8),
                rows_per_image: None,
            },
            w::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        if i + 1 < levels {
            pixels = image::imageops::resize(
                &pixels,
                (width / 2).max(1),
                (height / 2).max(1),
                image::imageops::FilterType::Triangle,
            )
        }
    }
    let view = tex.create_view(&Default::default());
    let sampler = device.create_sampler(&w::SamplerDescriptor {
        address_mode_u: w::AddressMode::Repeat,
        min_filter: w::FilterMode::Linear,
        mag_filter: w::FilterMode::Linear,
        mipmap_filter: w::FilterMode::Linear,
        ..Default::default()
    });
    Ok(device.create_bind_group(&w::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(1),
        entries: &[
            w::BindGroupEntry {
                binding: 0,
                resource: w::BindingResource::TextureView(&view),
            },
            w::BindGroupEntry {
                binding: 1,
                resource: w::BindingResource::Sampler(&sampler),
            },
        ],
    }))
}
