use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use tiny_skia::Pixmap;
use vengine_core::Error;

use crate::camera::{Cam, inv_lat};

/// Value of sea and flat land
pub const SHADE_FLAT: f32 = 206.0;

pub struct Shade {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

/// Loads the map shading data from the file path.
pub fn load_shade(path: &Path) -> Result<Shade, Error> {
    let file = std::fs::File::open(path)
        .map_err(|e| Error::Scene(format!("shading raster {}: {e}", path.display())))?;
    decode_shade(path, file)
}

/// Decodes the file opened from path as 8-bit single-channel terrain.
fn decode_shade(path: &Path, file: std::fs::File) -> Result<Shade, Error> {
    use tiff::decoder::{Decoder, DecodingResult, Limits};
    let bad = |e: String| Error::Scene(format!("shading raster {}: {e}", path.display()));
    let f = std::io::BufReader::new(file);
    let mut d = Decoder::new(f)
        .map_err(|e| bad(e.to_string()))?
        .with_limits(Limits::unlimited());
    let (w, h) = d.dimensions().map_err(|e| bad(e.to_string()))?;
    match d.read_image().map_err(|e| bad(e.to_string()))? {
        DecodingResult::U8(v) if v.len() == w as usize * h as usize => Ok(Shade {
            w: w as usize,
            h: h as usize,
            data: v,
        }),
        _ => Err(bad("not an 8-bit grayscale single-channel raster".into())),
    }
}

/// Reduces the terrain at path to fit the globe circumference need_px, checking the cache before decoding the original.
pub(crate) fn globe_shade(path: &Path, need_px: f64) -> Result<Arc<Shade>, Error> {
    let factor = |width: usize| ((width as f64 / need_px).floor() as usize).max(1);
    if std::env::var_os("VENGINE_SCENE_CACHE").is_none_or(|v| v.is_empty()) {
        return load_shade_reduced(path, factor(load_shade_cached(path)?.w));
    }
    let mut file = std::fs::File::open(path)?;
    let (width, height) = tiff::decoder::Decoder::new(std::io::BufReader::new(&mut file))
        .and_then(|mut d| d.dimensions())
        .map_err(|e| Error::Scene(format!("shading raster {}: {e}", path.display())))?;
    let step = factor(width as usize);
    if step <= 1 {
        return load_shade_cached(path);
    }
    std::io::Seek::rewind(&mut file)?;
    let slot =
        vengine_core::scene::raster::RasterSlot::open(&mut file, &format!("shade:{step}"), 1)?;
    if let Some((w, h, data)) = slot.as_ref().and_then(|s| s.load()) {
        if w as usize == (width as usize).div_ceil(step)
            && h as usize == (height as usize).div_ceil(step)
        {
            eprintln!("prepare_cache shade hit");
            return Ok(Arc::new(Shade {
                w: w as usize,
                h: h as usize,
                data,
            }));
        }
    }
    let small = decode_shade(path, file)?.reduced(step);
    if let Some(slot) = slot {
        if let Err(e) = slot.save(small.w as u32, small.h as u32, &small.data) {
            eprintln!("failed to save the terrain cache ({}): {e}", path.display());
        }
    }
    Ok(Arc::new(small))
}

/// Read only once per path within the process. Even with several map scenes, the 233MB raster is not read again.
/// A raster that has been read stays until the process ends.
pub fn load_shade_cached(path: &Path) -> Result<Arc<Shade>, Error> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Arc<Shade>>>> = OnceLock::new();
    let key = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut cache = CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(s) = cache.get(&key) {
        return Ok(Arc::clone(s));
    }
    let s = Arc::new(load_shade(path)?);
    cache.insert(key, Arc::clone(&s));
    Ok(s)
}

/// For the globe's terrain shading: the original raster reduced to averages of `factor`×`factor` cells. Made only once per (path, factor). Returns the original when factor is 1 or less. One turn of the globe disc is 2πr px, so it can be coarser than the original (21600), and a reduced one fits the cache better when read every frame.
pub fn load_shade_reduced(path: &Path, factor: usize) -> Result<Arc<Shade>, Error> {
    let full = load_shade_cached(path)?;
    if factor <= 1 {
        return Ok(full);
    }
    type Reduced = Mutex<HashMap<(PathBuf, usize), Arc<Shade>>>;
    static CACHE: OnceLock<Reduced> = OnceLock::new();
    let key = (
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf()),
        factor,
    );
    let mut cache = CACHE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some(s) = cache.get(&key) {
        return Ok(Arc::clone(s));
    }
    let s = Arc::new(full.reduced(factor));
    cache.insert(key, Arc::clone(&s));
    Ok(s)
}

impl Shade {
    /// Reduces to averages of `f`×`f` cells (the leftover edge cells average what is there)
    pub fn reduced(&self, f: usize) -> Shade {
        let f = f.max(1);
        let (w, h) = (self.w.div_ceil(f).max(1), self.h.div_ceil(f).max(1));
        let mut data = vec![0; w * h];
        let mut sums = vec![0u64; w];
        for (y, output) in data.chunks_exact_mut(w).enumerate() {
            let start = y * f;
            let rows = f.min(self.h - start);
            sums.fill(0);
            let band = &self.data[start * self.w..(start + rows) * self.w];
            for row in band.chunks_exact(self.w.max(1)) {
                for (sum, block) in sums.iter_mut().zip(row.chunks(f)) {
                    *sum += block.iter().map(|&value| u64::from(value)).sum::<u64>();
                }
            }
            for (x, (pixel, &sum)) in output.iter_mut().zip(&sums).enumerate() {
                let cols = f.min(self.w - x * f);
                let count = (rows * cols).max(1) as u64;
                *pixel = ((sum + count / 2) / count) as u8;
            }
        }
        Shade { w, h, data }
    }

    /// Takes the longitude lon and latitude lat in degrees and interpolates the shading across the date line.
    pub fn sample(&self, lon: f64, lat: f64) -> f32 {
        let offset = lon + 180.0;
        let degrees = if (0.0..360.0).contains(&offset) {
            offset
        } else {
            offset.rem_euclid(360.0)
        };
        let fx = degrees / 360.0 * self.w as f64 - 0.5;
        let fy = ((90.0 - lat) / 180.0 * self.h as f64 - 0.5)
            .clamp(0.0, (self.h as f64 - 1.001).max(0.0));
        let (x0, y0) = (fx.floor(), fy.floor());
        let (tx, ty) = ((fx - x0) as f32, (fy - y0) as f32);
        let xa = if x0 < 0.0 { self.w - 1 } else { x0 as usize };
        let xb = if xa + 1 == self.w { 0 } else { xa + 1 };
        let (ya, yb) = (y0 as usize, (y0 as usize + 1).min(self.h - 1));
        let g = |x: usize, y: usize| self.data[y * self.w + x] as f32;
        let top = g(xa, ya) * (1.0 - tx) + g(xb, ya) * tx;
        let bot = g(xa, yb) * (1.0 - tx) + g(xb, yb) * tx;
        top * (1.0 - ty) + bot * ty
    }
}

/// Multiplies shading over the whole plate. A value/206 below 1 is shade, above 1 a sunlit slope. Sea and flat land stay the same.
/// Pixels are premultiplied, so color components are capped at the alpha (also used for transparent highlight layers).
pub fn apply_shade(pm: &mut Pixmap, cam: &Cam, shade: &Shade, strength: f32) {
    if strength <= 0.0 {
        return;
    }
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    let lons: Vec<f64> = (0..w)
        .map(|u| (cam.cx + (u as f64 + 0.5 - cam.w / 2.0) / cam.s).to_degrees())
        .collect();
    let data = pm.data_mut();
    for v in 0..h {
        let lat = inv_lat(cam.cy - (v as f64 + 0.5 - cam.h / 2.0) / cam.s);
        for (u, &lon) in lons.iter().enumerate() {
            let i = (v * w + u) * 4;
            let a = data[i + 3] as f32;
            if a == 0.0 {
                continue;
            }
            let k = (1.0 + (shade.sample(lon, lat) / SHADE_FLAT - 1.0) * strength).clamp(0.3, 1.35);
            for c in &mut data[i..i + 3] {
                *c = (*c as f32 * k).min(a) as u8;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Checks that when the last row and column are smaller than the reduction factor, only pixels that actually exist are averaged.
    #[test]
    fn reduced_averages_partial_blocks() {
        let shade = Shade {
            w: 5,
            h: 3,
            data: (0..15).collect(),
        };
        assert_eq!(shade.reduced(0).data, shade.data);
        let small = shade.reduced(2);
        assert_eq!((small.w, small.h), (3, 2));
        assert_eq!(small.data, [3, 5, 7, 11, 13, 14]);
        assert_eq!(shade.reduced(20).data, [7]);
    }

    /// Checks that when interpolating between the first and last columns of the shading, values continue on both sides of the date line and several turns away.
    #[test]
    fn shade_wraps_at_the_antimeridian() {
        let shade = Shade {
            w: 4,
            h: 1,
            data: vec![0, 20, 40, 80],
        };
        for wrap in [-720.0, -360.0, 0.0, 360.0, 720.0] {
            for (lon, expected) in [
                (-180.0, 40.0),
                (-157.5, 20.0),
                (0.0, 30.0),
                (157.5, 60.0),
                (180.0, 40.0),
            ] {
                assert_eq!(shade.sample(lon + wrap, 0.0), expected);
            }
        }
        let single = Shade {
            w: 1,
            h: 1,
            data: vec![17],
        };
        assert_eq!(single.sample(-180.0, 90.0), 17.0);
    }
}
