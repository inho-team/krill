use vengine_core::{Scene, Timeline};

use crate::camera::{CamKey, interpolate};
use crate::globe::Ortho;
use crate::marks::caption_band;
use crate::{Body, Projection, camera_keys, imagery};

/// A marker that moves more than this (px at 1080p) after it appears counts as sliding.
pub const SLIDE_PX: f32 = 60.0;
/// Length of the marker's appear animation (pop). Positions are measured after this.
pub const SETTLE_SECS: f32 = 0.6;
/// Pixels per radian of the shaded relief raster (21600 px / 2π rad)
pub const SHADE_PX_PER_RAD: f64 = 21600.0 / (2.0 * std::f64::consts::PI);
/// When the zoom (screen px per radian) exceeds this multiple of the raster, the plate is visibly blurry.
pub const ZOOM_SOFT_FACTOR: f64 = 2.0;
/// Latitude where Mercator cuts off
pub const MERC_LAT_LIMIT: f64 = 85.0;
/// Margin at the screen edges (px at 1080p)
const EDGE_PX: f32 = 24.0;
/// Measuring interval (seconds)
const STEP: f32 = 0.1;

/// One audit finding
#[derive(Debug, Clone, PartialEq)]
pub struct MapFinding {
    /// Short category (`camera_moving_at_start`, `mark_slides`, `mark_offscreen`, `mark_in_caption`,
    /// `overview_missing`, `overview_timing`, `territory_missing`, `territory_ends_early`, `mark_far_side`, `lat_clipped`, `zoom_soft`, `imagery_missing`)
    pub code: &'static str,
    /// Time when the problem is visible (seconds)
    pub t: f32,
    pub message: String,
}

struct Mark {
    what: String,
    lon: f64,
    lat: f64,
    at: f32,
    until: Option<f32>,
    /// Checked against the subtitle band (pins, badges). The renderer keeps callouts and labels away from the band by itself.
    band: bool,
}

/// Audits one map scene. `size` is the output size (px), `span` the time the scene is on screen (seconds).
/// An empty list when it is not a map or the body cannot be read (the validation step blocks that separately).
pub fn audit_scene(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
    span: (f32, f32),
) -> Vec<MapFinding> {
    if scene.kind != "map" {
        return Vec::new();
    }
    let Ok(b) = serde_json::from_value::<Body>(scene.body.clone()) else {
        return Vec::new();
    };
    if b.camera.is_empty() {
        return Vec::new();
    }
    let (w, h) = (size.0 as f32, size.1 as f32);
    let k = h.min(w) / 1080.0;
    let globe = b.projection == Projection::Globe;
    let keys: Vec<CamKey> = camera_keys(&b, tl, size, span);
    let (start, end) = span;
    let mut out = Vec::new();

    crate::overview::audit(&b, tl, &keys, size, span, &mut out);

    for pair in keys.windows(2) {
        let (a, z) = (pair[0], pair[1]);
        if a.t < start - 0.05 && z.t > start + 0.05 && moves(a, z) {
            let done = ((start - a.t) / (z.t - a.t) * 100.0).round();
            out.push(MapFinding {
                code: "camera_moving_at_start",
                t: start,
                message: format!(
                    "the camera has already moved {done}% when the scene starts ({:.1}s key → {:.1}s key, scene start {:.1}s). Move the first movement key to the start of the scene's first sentence (`nXX.start`) or later",
                    a.t, z.t, start
                ),
            });
        }
    }

    if !globe {
        let over: Vec<String> = b
            .camera
            .iter()
            .map(|c| c.lat)
            .chain(b.pins.iter().map(|p| p.lat))
            .chain(b.markers.iter().map(|m| m.lat))
            .chain(b.callouts.iter().map(|c| c.lat))
            .filter(|lat| lat.abs() > MERC_LAT_LIMIT)
            .map(|lat| format!("{lat:.1}°"))
            .collect();
        if !over.is_empty() {
            out.push(MapFinding {
                code: "lat_clipped",
                t: start,
                message: format!(
                    "a flat map is cut off at latitude ±{MERC_LAT_LIMIT}° ({}). Show polar regions with `projection: \"globe\"`",
                    over.join(", ")
                ),
            });
        }
    }

    if !globe {
        let shade_limit = SHADE_PX_PER_RAD * ZOOM_SOFT_FACTOR;
        let im = b
            .imagery
            .as_ref()
            .and_then(|im| imagery::source(&im.source).map(|src| (src, im)));
        let limit_at = |zoom: f64| -> (f64, Option<&imagery::Source>) {
            match im {
                Some((src, im)) if imagery::alpha(zoom, im.from_zoom, im.full_zoom) >= 0.9 => (
                    imagery::tile_px_per_rad(src.max_z) * ZOOM_SOFT_FACTOR,
                    Some(src),
                ),
                _ => (shade_limit, None),
            }
        };
        if let Some(key) = keys
            .iter()
            .filter(|c| c.zoom > limit_at(c.zoom).0)
            .max_by(|a, b| a.zoom.total_cmp(&b.zoom))
        {
            let (limit, src) = limit_at(key.zoom);
            let message = match src {
                Some(src) => format!(
                    "zoom {:.0} is past the resolution limit of the satellite imagery {} (z{}, about {:.0}), so the photo is blurry. For anything closer, switch to a 3D scene (the building script of video-3d-map)",
                    key.zoom, src.id, src.max_z, limit
                ),
                None => format!(
                    "zoom {:.0} is past the resolution limit of the terrain shading (about {:.0}), so the map plate is blurry. For city or building level, switch to `imagery` (satellite imagery) or a 3D scene",
                    key.zoom, limit
                ),
            };
            out.push(MapFinding {
                code: "zoom_soft",
                t: key.t,
                message,
            });
        }
    }

    if let Ok(Some((src, ids))) = imagery::needed_tiles(scene, tl, size)
        && src.storage == imagery::Storage::Disk
    {
        let missing = ids
            .iter()
            .filter(|&&id| !imagery::tile_known(src, id))
            .count();
        if missing > 0 {
            out.push(MapFinding {
                code: "imagery_missing",
                t: start,
                message: format!(
                    "satellite imagery {}: {missing} tiles ({} needed) are not in the cache. Get them with `vengine data imagery <episode.json>`",
                    src.id,
                    ids.len()
                ),
            });
        }
    }

    let mut marks: Vec<Mark> = Vec::new();
    for p in &b.pins {
        let what = if p.label.is_empty() {
            "pin".to_string()
        } else {
            format!("pin '{}'", p.label)
        };
        marks.push(Mark {
            what,
            lon: p.lon,
            lat: p.lat,
            at: tl.resolve(&p.at),
            until: None,
            band: true,
        });
    }
    for m in &b.markers {
        let what = if m.label.is_empty() {
            "badge".to_string()
        } else {
            format!("badge '{}'", m.label)
        };
        marks.push(Mark {
            what,
            lon: m.lon,
            lat: m.lat,
            at: tl.resolve(&m.at),
            until: m.until.as_ref().map(|u| tl.resolve(u)),
            band: true,
        });
    }
    for c in &b.callouts {
        marks.push(Mark {
            what: format!("callout '{}'", c.title),
            lon: c.lon,
            lat: c.lat,
            at: tl.resolve(&c.at),
            until: c.until.as_ref().map(|u| tl.resolve(u)),
            band: false,
        });
    }
    for l in &b.labels {
        if let (Some(lon), Some(lat)) = (l.lon, l.lat) {
            marks.push(Mark {
                what: format!("label '{}'", l.text),
                lon,
                lat,
                at: tl.resolve(&l.at),
                until: l.until.as_ref().map(|u| tl.resolve(u)),
                band: false,
            });
        }
    }

    let place = |t: f32, lon: f64, lat: f64| -> Option<(f32, f32)> {
        if globe {
            Ortho::at(&keys, t, (w as f64, h as f64), (0.0, 0.0), b.globe_center)
                .place(lon, lat)
                .map(|(p, _)| p)
        } else {
            Some(
                interpolate(&keys, t)
                    .sized(w as f64, h as f64)
                    .geo_near(lon, lat),
            )
        }
    };
    let (band0, band1) = caption_band(w, h);
    let edge = EDGE_PX * k;
    for (i, route) in b.routes.iter().enumerate() {
        use crate::{globe, marks};
        use vengine_core::effects::{ease, prog};
        let Some(tr) = route.travel.as_ref().filter(|tr| tr.cue.is_some()) else {
            continue;
        };
        if route.points.len() < 2 {
            continue;
        }
        let from = tl.resolve(&route.from);
        let to = tl.resolve(&route.to);
        let last = route
            .until
            .as_ref()
            .map(|u| tl.resolve(u))
            .unwrap_or(end)
            .min(end);
        let r = tr.size / 2. + marks::BADGE_RING;
        let pts = marks::bend(&crate::draw::route_points(&route.points), route.curve);
        let arc = if globe {
            globe::arc_curved(&route.points, route.curve)
        } else {
            Vec::new()
        };
        let samples = (((last - from) * 10.).ceil() as usize).clamp(1, 3600);
        for j in 0..=samples {
            let t = from + (last - from) * j as f32 / samples as f32;
            let f = ease(prog(t, from, to)).max(1e-4);
            let pos = if globe {
                let o = Ortho::at(&keys, t, (w as f64, h as f64), (0., 0.), b.globe_center);
                globe::arc_slice(&arc, 0., f)
                    .last()
                    .filter(|v| o.view(**v)[2] > 0.)
                    .map(|v| o.project_unit(*v).0)
            } else {
                let cam = interpolate(&keys, t).sized(w as f64, h as f64);
                let turn = std::f64::consts::TAU;
                let dx = ((cam.cx - pts[0].0) / turn).round() * turn;
                let screen: Vec<_> = pts.iter().map(|&(x, y)| cam.scr(x + dx, y)).collect();
                marks::point_at(&screen, f)
            };
            if pos.is_none_or(|(x, y)| {
                let top = y - 2. * r - 18.;
                x < r || x > w - r || top < 0. || y > h || (top <= band1 && y >= band0)
            }) {
                out.push(MapFinding {
                    code: "movement_clipped",
                    t,
                    message: format!(
                        "the moving marker of route {} is off the screen or in the subtitle area at {:.1}s.",
                        i + 1,
                        t
                    ),
                });
                break;
            }
        }
    }
    for m in &marks {
        let t0 = m.at.max(start) + SETTLE_SECS;
        let t1 = m.until.unwrap_or(end).min(end) - 0.05;
        if t0 >= t1 {
            continue;
        }
        let Some(p0) = place(t0, m.lon, m.lat) else {
            out.push(MapFinding {
                code: "mark_far_side",
                t: t0,
                message: format!("{} is on the back of the globe at {:.1}s and cannot be seen. Turn the camera center toward the marker", m.what, t0),
            });
            continue;
        };
        let (mut far, mut far_t) = (0.0f32, t0);
        let base_scale = interpolate(&keys, t0).s;
        let mut unsafe_at = None;
        let mut t = t0;
        loop {
            if let Some(p) = place(t, m.lon, m.lat) {
                let ratio = if globe {
                    1.0
                } else {
                    (interpolate(&keys, t).s / base_scale) as f32
                };
                let expected_x = w * 0.5 + (p0.0 - w * 0.5) * ratio;
                let expected_y = h * 0.5 + (p0.1 - h * 0.5) * ratio;
                let d = (p.0 - expected_x).hypot(p.1 - expected_y);
                if p.0 < edge
                    || p.0 > w - edge
                    || p.1 < edge
                    || p.1 > h - edge
                    || (m.band && p.1 >= band0 && p.1 <= band1)
                {
                    unsafe_at.get_or_insert(t);
                }
                if d > far {
                    (far, far_t) = (d, t);
                }
            } else {
                unsafe_at.get_or_insert(t);
            }
            if t >= t1 {
                break;
            }
            t = (t + STEP).min(t1);
        }
        if far > SLIDE_PX * k {
            out.push(MapFinding {
                code: "mark_slides",
                t: m.at,
                message: format!(
                    "{} moves {:.0}px on the screen after it appears, not counting zoom (appears at {:.1}s → {:.1}s). Move `at` to after the last camera key so that it appears once the camera has stopped",
                    m.what,
                    far / k,
                    m.at,
                    far_t
                ),
            });
        }
        if let Some(tt) = unsafe_at {
            let when = if tt == t0 {
                "when it appears"
            } else if tt == t1 {
                "when it ends"
            } else {
                "while moving"
            };
            let Some(p) = place(tt, m.lon, m.lat) else {
                out.push(MapFinding {
                    code: "mark_far_side",
                    t: tt,
                    message: format!(
                        "{} goes to the back of the globe {when} ({:.1}s)",
                        m.what, tt
                    ),
                });
                continue;
            };
            if p.0 < edge || p.0 > w - edge || p.1 < edge || p.1 > h - edge {
                out.push(MapFinding {
                    code: "mark_offscreen",
                    t: tt,
                    message: format!(
                        "{} is off the screen {when} ({:.1}s) at ({:.0}, {:.0}). Change the camera center or zoom so that the marker is in view",
                        m.what, tt, p.0, p.1
                    ),
                });
            } else if m.band && p.1 >= band0 && p.1 <= band1 {
                out.push(MapFinding {
                    code: "mark_in_caption",
                    t: tt,
                    message: format!(
                        "{} is hidden by the subtitle band {when} ({:.1}s) (y {:.0}). Lower the latitude of the camera center to move the marker up",
                        m.what, tt, p.1
                    ),
                });
            }
        }
    }
    out
}

/// Whether the screen changes visibly between two keys (center movement or zoom change)
fn moves(a: CamKey, z: CamKey) -> bool {
    let dz = (z.zoom / a.zoom).ln().abs();
    let (ax, ay) = crate::camera::merc(a.lon, a.lat);
    let (zx, zy) = crate::camera::merc(z.lon, z.lat);
    let shift = ((zx - ax).powi(2) + (zy - ay).powi(2)).sqrt() * a.zoom.min(z.zoom);
    dz > 0.05 || shift > 20.0
}

/// Screen position of a longitude and latitude at time `t` (the same camera and 9:16 adjustment as the engine, without shake). None on the back of the globe.
/// Used by tests and review tools to find markers in the rendered result.
pub fn screen_point(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
    t: f32,
    lon: f64,
    lat: f64,
) -> Option<(f32, f32)> {
    let b = serde_json::from_value::<Body>(scene.body.clone()).ok()?;
    let (w, h) = (size.0 as f64, size.1 as f64);
    let globe = b.projection == Projection::Globe;
    let keys: Vec<CamKey> = camera_keys(&b, tl, size, tl.scene_span(scene));
    if globe {
        Ortho::at(&keys, t, (w, h), (0.0, 0.0), b.globe_center)
            .place(lon, lat)
            .map(|(p, _)| p)
    } else {
        Some(interpolate(&keys, t).sized(w, h).geo_near(lon, lat))
    }
}
