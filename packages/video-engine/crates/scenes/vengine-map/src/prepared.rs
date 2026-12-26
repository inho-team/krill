use std::f64::consts::PI;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tiny_skia::{PathBuilder, Pixmap};
use vengine_core::effects::{ease, prog};
use vengine_core::{Error, Scene};
use vengine_text::{Layout, TextEngine};

use crate::body::{Body, LabelSide};
use crate::camera::{Cam, CamKey};
use crate::globe::{GlobeCountry, GlobeStyle, Ortho};
use crate::marks::{LineStyle, Side};
use crate::plates::Plate;
use crate::shade::{Shade, globe_shade};
use crate::{RELIEF_STRENGTH_DEFAULT, Result, cache_dir, camera, globe, imagery};

pub(crate) struct HlR {
    pub(crate) plate: usize,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    /// Country rings (Mercator) for drawing borders, and the bbox
    pub(crate) rings: Vec<Vec<(f64, f64)>>,
    pub(crate) bbox: (f64, f64, f64, f64),
    pub(crate) color: [u8; 4],
    pub(crate) edge: [u8; 4],
    /// Number in the globe's country list
    pub(crate) country: usize,
}

impl HlR {
    pub(crate) fn weight(&self, t: f32) -> f32 {
        let up = ease(prog(t, self.at, self.at + 0.6));
        let down = self.until.map_or(1.0, |u| 1.0 - ease(prog(t, u, u + 0.6)));
        up * down
    }
}

pub(crate) struct PinR {
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) pulse: bool,
    pub(crate) label: Option<Layout>,
    /// Highlight that covers the pin's place (HlR number)
    pub(crate) under: Vec<usize>,
}

pub(crate) struct LabelR {
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) layout: Layout,
}

pub(crate) struct TravelR {
    pub(crate) movement: bool,
    pub(crate) at: f32,
    pub(crate) dur: f32,
    /// Round image token (an ink dot when absent)
    pub(crate) badge: Option<Pixmap>,
    pub(crate) r: f32,
}

pub(crate) struct RouteR {
    /// Mercator coordinates with joined longitudes (bent when curved)
    pub(crate) pts: Vec<(f64, f64)>,
    /// Great-circle arc for the globe (unit vectors)
    pub(crate) arc: Vec<[f64; 3]>,
    pub(crate) from: f32,
    pub(crate) to: f32,
    pub(crate) until: Option<f32>,
    pub(crate) style: LineStyle,
    pub(crate) arrow: bool,
    pub(crate) width: f32,
    pub(crate) color: [u8; 4],
    pub(crate) travel: Option<TravelR>,
}

pub(crate) struct MarkerCrossR {
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) color: [u8; 4],
}

pub(crate) struct MarkerR {
    pub(crate) cross: Option<MarkerCrossR>,
    pub(crate) id: Option<String>,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) badge: Pixmap,
    /// Badge radius (including the border)
    pub(crate) r: f32,
    pub(crate) label: Option<(Layout, LabelSide)>,
}

pub(crate) struct CalloutR {
    pub(crate) photo: Option<Pixmap>,
    pub(crate) offset_y: f32,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) side: Side,
    pub(crate) title: Layout,
    pub(crate) sub: Option<Layout>,
}

pub(crate) struct LinkR {
    pub(crate) pts: Vec<(f64, f64)>,
    /// Great-circle arc for the globe (unit vectors)
    pub(crate) arc: Vec<[f64; 3]>,
    /// Screen lengths to cut from both ends (marker badge radius + margin)
    pub(crate) trim: (f32, f32),
    pub(crate) style: LineStyle,
    pub(crate) arrow: bool,
    pub(crate) width: f32,
    pub(crate) color: [u8; 4],
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) until: Option<f32>,
    pub(crate) label: Option<Layout>,
}

/// The camera and flat highlight strengths that change the background pixels of a prepared map.
#[derive(PartialEq)]
pub(crate) enum BackgroundKey {
    Flat(camera::Cam, Vec<f32>),
    Globe(Ortho),
}

pub(crate) struct Prepared {
    pub(crate) background: vengine_core::scene::BackgroundCache<BackgroundKey>,
    pub(crate) circles: Vec<crate::extras::CircleR>,
    pub(crate) inset: Option<crate::extras::InsetR>,
    pub(crate) legend: Option<crate::extras::Legend>,
    pub(crate) equator: Option<Layout>,
    pub(crate) keys: Vec<CamKey>,
    pub(crate) plates: Vec<Plate>,
    pub(crate) hls: Vec<HlR>,
    pub(crate) pins: Vec<PinR>,
    pub(crate) labels: Vec<LabelR>,
    pub(crate) routes: Vec<RouteR>,
    pub(crate) markers: Vec<MarkerR>,
    pub(crate) callouts: Vec<CalloutR>,
    pub(crate) links: Vec<LinkR>,
    pub(crate) text: Option<Arc<TextEngine>>,
    pub(crate) accent: [u8; 4],
    pub(crate) ink: [u8; 4],
    pub(crate) bg: [u8; 4],
    /// Countries (unit vectors) and colors for the globe projection
    pub(crate) globe: Option<(Vec<GlobeCountry>, GlobeStyle)>,
    /// Terrain shading of the globe (reduced shaded relief raster, strength). None when turned off or without a raster
    pub(crate) relief: Option<(Arc<Shade>, f32)>,
    /// Satellite imagery tiles (when a flat map has `imagery`)
    pub(crate) imagery: Option<imagery::Tiles>,
}

/// Projection for finding the places of markers: the flat map camera or the globe
pub(crate) enum Proj {
    Flat(camera::Cam),
    Globe(Ortho),
}

impl Proj {
    /// Screen place of a longitude and latitude and how visible it is (None on the back of the globe)
    pub(crate) fn place(&self, lon: f64, lat: f64) -> Option<((f32, f32), f32)> {
        match self {
            Proj::Flat(cam) => Some((cam.geo_near(lon, lat), 1.0)),
            Proj::Globe(o) => o.place(lon, lat),
        }
    }
}

pub struct MapScene {
    pub(crate) scene: Scene,
    pub(crate) body: Body,
    pub(crate) prepared: Option<Prepared>,
}

impl MapScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body: Body = serde_json::from_value(s.body.clone())
            .map_err(|e| Error::Scene(format!("map scene: {e}")))?;
        if body.camera.is_empty() {
            return Err(Error::Scene(
                "map scene: at least one camera key is required".into(),
            ));
        }
        if let Some(k) = body
            .camera
            .iter()
            .find(|k| (k.zoom).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater))
        {
            return Err(Error::Scene(format!(
                "map scene: the zoom of camera {} must be greater than 0",
                k.at
            )));
        }
        if let Some(error) = body.extra_errors().into_iter().next() {
            return Err(Error::Scene(error));
        }
        for (i, callout) in body.callouts.iter().enumerate() {
            if let Some(error) = callout.error() {
                return Err(Error::Scene(format!("callouts[{i}]: {error}")));
            }
        }
        Ok(MapScene {
            scene: s.clone(),
            body,
            prepared: None,
        })
    }
}

pub(crate) fn data_path(over: Option<&Path>, dir: &Path, default: &str) -> Result<PathBuf> {
    Ok(match over {
        Some(p) if p.is_absolute() => p.to_path_buf(),
        Some(p) => dir.join(p),
        None => cache_dir()?.join(default),
    })
}

/// Prepares the terrain shading raster of the globe. None when turned off. When the raster is missing or cannot be read, only prints a notice and returns None (the scene is drawn without shading).
/// It need not be finer than the circumference of the largest disc (2πr px), so the original is reduced by a whole factor (once per path and factor).
pub(crate) fn globe_relief(
    b: &Body,
    path: &Path,
    keys: &[CamKey],
    size: (u32, u32),
) -> Option<(Arc<Shade>, f32)> {
    let strength = b
        .relief_strength
        .unwrap_or(RELIEF_STRENGTH_DEFAULT)
        .clamp(0.0, 1.0);
    if !b.relief.unwrap_or(true) || strength <= 0.0 {
        return None;
    }
    if !path.exists() {
        eprintln!(
            "Note: the globe's terrain shading raster is missing, so it is drawn without shading: {}. Get it with `vengine data fetch` to see the terrain (to turn it off, use \"relief\": false)",
            path.display()
        );
        return None;
    }
    let zmax = keys
        .iter()
        .map(|k| k.zoom)
        .fold(1.0f64, f64::max)
        .min(globe::ZOOM_MAX);
    let r = size.0.min(size.1) as f64 * globe::BASE_RADIUS * zmax;
    let need = (2.0 * PI * r).max(1.0);
    match globe_shade(path, need) {
        Ok(sh) => Some((sh, strength)),
        Err(e) => {
            eprintln!(
                "Note: the globe's terrain shading could not be used, so it is drawn without shading: {e}"
            );
            None
        }
    }
}

pub(crate) fn require(p: &Path) -> Result<()> {
    if p.exists() {
        Ok(())
    } else {
        Err(Error::Scene(format!(
            "map data is missing: {}. Run `vengine data fetch` first",
            p.display()
        )))
    }
}

/// Keeps only `frac` of the cumulative length of the points (the end point is interpolated on its segment).
pub fn partial_polyline(pts: &[(f32, f32)], frac: f32) -> Vec<(f32, f32)> {
    let Some(&first) = pts.first() else {
        return Vec::new();
    };
    if frac >= 1.0 {
        return pts.to_vec();
    }
    let seg = |i: usize| {
        let (a, b) = (pts[i], pts[i + 1]);
        ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
    };
    let total: f32 = (0..pts.len() - 1).map(seg).sum();
    let mut left = total * frac.max(0.0);
    let mut out = vec![first];
    if left <= 0.0 {
        return out;
    }
    for i in 0..pts.len() - 1 {
        let l = seg(i);
        if l >= left {
            let k = if l > 0.0 { left / l } else { 0.0 };
            let (a, b) = (pts[i], pts[i + 1]);
            out.push((a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k));
            return out;
        }
        left -= l;
        out.push(pts[i + 1]);
    }
    out
}

/// Country ring converted to screen coordinates (with the longitude offset). Skips moves of less than 0.8px.
pub(crate) fn ring_screen(ring: &[(f64, f64)], cam: &Cam, off: f64) -> Vec<(f32, f32)> {
    let mut out: Vec<(f32, f32)> = Vec::with_capacity(ring.len());
    for &(mx, my) in ring {
        let p = cam.scr(mx + off, my);
        if let Some(l) = out.last() {
            if (p.0 - l.0).abs() + (p.1 - l.1).abs() < 0.8 {
                continue;
            }
        }
        out.push(p);
    }
    out
}

pub(crate) fn on_screen(bbox: (f64, f64, f64, f64), cam: &Cam, off: f64) -> bool {
    let (x0, y0) = cam.scr(bbox.0 + off, bbox.3);
    let (x1, y1) = cam.scr(bbox.2 + off, bbox.1);
    !(x1 < -50.0 || x0 > cam.w as f32 + 50.0 || y1 < -50.0 || y0 > cam.h as f32 + 50.0)
}

/// Font sizes of the callout title and subtitle and the link labels (px). At or above the QA lower limit of 28px.
pub(crate) const CALLOUT_TITLE_PX: f32 = 40.0;
pub(crate) const CALLOUT_SUB_PX: f32 = 30.0;
pub(crate) const LINK_LABEL_PX: f32 = 30.0;

/// When the RGB distance between the pin color and the highlight color below it is less than this, the pin is drawn in ink
pub(crate) const PIN_CONTRAST: f32 = 80.0;

pub(crate) fn rgb_dist(a: [u8; 4], b: [u8; 4]) -> f32 {
    (0..3)
        .map(|i| (a[i] as f32 - b[i] as f32).powi(2))
        .sum::<f32>()
        .sqrt()
}

/// Whether the point is inside the rings (outline and holes) by the even-odd rule
pub(crate) fn contains(rings: &[Vec<(f64, f64)>], (x, y): (f64, f64)) -> bool {
    let mut inside = false;
    for ring in rings {
        let n = ring.len();
        for i in 0..n {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            if (a.1 > y) != (b.1 > y) && x < a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0) {
                inside = !inside;
            }
        }
    }
    inside
}

pub(crate) fn circle(x: f32, y: f32, r: f32) -> Option<tiny_skia::Path> {
    PathBuilder::from_circle(x, y, r.max(0.01))
}
