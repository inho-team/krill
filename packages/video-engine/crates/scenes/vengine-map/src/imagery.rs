use std::collections::{BTreeSet, HashMap};
use std::f64::consts::PI;
use std::path::PathBuf;

use serde::Deserialize;
use tiny_skia::{FilterQuality, Pixmap, PixmapPaint, Transform};
use vengine_core::{Error, Scene, Timeline};

use crate::camera::{Cam, interpolate};
use crate::{Body, Projection, cache_dir, camera_keys};

type Result<T> = std::result::Result<T, Error>;

/// Side of a tile (px)
pub const TILE_PX: f64 = 256.0;
/// Margin for shake and rounding (screen px)
const MARGIN_PX: f64 = 40.0;
/// Default zoom at which blending starts (px per radian). Hands over before the terrain shading plate gets blurry.
pub const FROM_ZOOM_DEFAULT: f64 = 3000.0;
/// Default zoom at which it covers completely
pub const FULL_ZOOM_DEFAULT: f64 = 9000.0;

/// How tiles are kept, per provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Storage {
    Disk,
    Memory,
}

/// Source of satellite imagery
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Source {
    pub storage: Storage,
    /// The `imagery.source` value in episode.json and the name of the cache folder
    pub id: &'static str,
    /// Address to download from. Replaces `{z}`, `{x}` and `{y}`.
    pub url: &'static str,
    /// Largest tile zoom available
    pub max_z: u8,
    /// Text that must be in the scene's `credit` (attribution)
    pub credit_needs: &'static str,
    /// Recommended attribution text
    pub credit: &'static str,
    /// Description of the coverage (for check messages)
    pub coverage: &'static str,
    /// Smallest tile zoom available (the server gives no tiles below it)
    pub min_z: u8,
    /// Where to find the API key when one is needed. Replaces `{key}` in the address.
    pub key: Option<KeySpec>,
}

/// Where to look for the API key: environment variable → macOS keychain (service name)
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct KeySpec {
    pub env: &'static str,
    pub keychain: &'static str,
    /// Guidance when there is no key
    pub how: &'static str,
}

const VWORLD_KEY: KeySpec = KeySpec {
    env: "VWORLD_API_KEY",
    keychain: "vworld-api",
    how: "get an open API key from VWorld (https://www.vworld.kr)",
};
const VWORLD_CREDIT: &str = "브이월드";

pub const SOURCES: &[Source] = &[
    Source {
        id: "s2cloudless-2016",
        url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
        max_z: 13,
        credit_needs: "EOX",
        credit: "위성 사진: Sentinel-2 cloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0",
        coverage: "worldwide",
        min_z: 0,
        storage: Storage::Disk,
        key: None,
    },
    Source {
        id: "usgs",
        url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
        max_z: 16,
        credit_needs: "USGS",
        credit: "위성 사진: USGS The National Map: Orthoimagery",
        coverage: "United States",
        min_z: 0,
        storage: Storage::Disk,
        key: None,
    },
    Source {
        id: "vworld-satellite",
        url: "https://api.vworld.kr/req/wmts/1.0.0/{key}/Satellite/{z}/{y}/{x}.jpeg",
        max_z: 19,
        credit_needs: VWORLD_CREDIT,
        credit: "위성 사진: 브이월드(국토교통부 공간정보 오픈플랫폼) 영상지도",
        coverage: "South Korea",
        min_z: 6,
        storage: Storage::Memory,
        key: Some(VWORLD_KEY),
    },
    Source {
        id: "vworld-base",
        url: "https://api.vworld.kr/req/wmts/1.0.0/{key}/Base/{z}/{y}/{x}.png",
        max_z: 19,
        credit_needs: VWORLD_CREDIT,
        credit: "지도: 브이월드(국토교통부 공간정보 오픈플랫폼) 배경지도",
        coverage: "South Korea",
        min_z: 6,
        storage: Storage::Memory,
        key: Some(VWORLD_KEY),
    },
];

/// List of source ids (`a|b|c`, for check messages and schema)
pub fn source_ids() -> String {
    SOURCES.iter().map(|s| s.id).collect::<Vec<_>>().join("|")
}

/// The zoom (px per radian) must be larger than this to use the source's smallest tile zoom (`min_z`) or above. The lower limit of the zoom at which blending starts (`from_zoom`).
pub fn min_from_zoom(src: &Source) -> f64 {
    if src.min_z == 0 {
        0.0
    } else {
        tile_px_per_rad(src.min_z - 1)
    }
}

/// Finds the map tile provider for the identifier id.
pub fn source(id: &str) -> Option<&'static Source> {
    SOURCES.iter().find(|s| s.id == id)
}

fn from_default() -> f64 {
    FROM_ZOOM_DEFAULT
}
fn full_default() -> f64 {
    FULL_ZOOM_DEFAULT
}

/// The `imagery` field of a map scene
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct ImageryJson {
    pub source: String,
    /// Starts blending at this zoom (px per radian)
    #[serde(default = "from_default")]
    pub from_zoom: f64,
    /// Covers completely at this zoom
    #[serde(default = "full_default")]
    pub full_zoom: f64,
}

/// One tile: (z, x, y)
pub type TileId = (u8, u32, u32);

/// Pixels per radian of zoom z tiles
pub fn tile_px_per_rad(z: u8) -> f64 {
    TILE_PX * f64::from(1u32 << z) / (2.0 * PI)
}

/// Tile zoom to use for the camera zoom `s` (px per radian): the smallest z at which tiles are shrunk (1–2 times) when placed. Capped by the limit of the source.
pub fn zoom_for(s: f64, max_z: u8) -> u8 {
    let z = (s / tile_px_per_rad(0)).log2().ceil();
    if z.is_nan() || z < 0.0 {
        0
    } else {
        (z as u8).min(max_z)
    }
}

/// Opacity of the satellite imagery by zoom (smoothly 0→1 in log zoom)
pub fn alpha(s: f64, from: f64, full: f64) -> f32 {
    if s <= from {
        return 0.0;
    }
    if s >= full || full <= from {
        return 1.0;
    }
    let u = ((s.ln() - from.ln()) / (full.ln() - from.ln())).clamp(0.0, 1.0);
    (u * u * (3.0 - 2.0 * u)) as f32
}

/// Cache folder `~/.cache/video-engine/imagery`
pub fn imagery_dir() -> Result<PathBuf> {
    Ok(cache_dir()?.join("imagery"))
}

/// Makes the cache path from the provider src, the zoom level z and the tile coordinates x and y.
pub fn tile_path(src: &Source, (z, x, y): TileId) -> Result<PathBuf> {
    if src.storage == Storage::Memory {
        return Err(Error::Scene(format!(
            "{} tiles cannot be saved to files",
            src.id
        )));
    }
    Ok(imagery_dir()?
        .join(src.id)
        .join(z.to_string())
        .join(x.to_string())
        .join(format!("{y}.jpg")))
}

/// Tile address. For sources that need a key, replaces `{key}` with `key` (with None, `{key}` stays: for logs).
/// Marker file (`<y>.none`) of a tile the source reported as outside its service area. When present, that place is left empty (the map plate shows) and it does not count as a missing tile.
pub fn empty_marker(tile: &std::path::Path) -> PathBuf {
    tile.with_extension("none")
}

/// Whether the tile is in the cache or marked as outside the service area
pub fn tile_known(src: &Source, id: TileId) -> bool {
    tile_path(src, id).is_ok_and(|p| p.exists() || empty_marker(&p).exists())
}

/// Makes the request address for the provider src's zoom level z and coordinates x, y with the authentication value key.
pub fn tile_url(src: &Source, (z, x, y): TileId, key: Option<&str>) -> String {
    let u = src
        .url
        .replace("{z}", &z.to_string())
        .replace("{x}", &x.to_string())
        .replace("{y}", &y.to_string());
    match key {
        Some(k) => u.replace("{key}", k),
        None => u,
    }
}

/// Range of z tiles that touch the screen (camera): (unwrapped x start, end, y start, end). x is not wrapped, to allow copies across longitudes.
fn tile_range(cam: &Cam, z: u8) -> (i64, i64, i64, i64) {
    let n = f64::from(1u32 << z);
    let m = MARGIN_PX / cam.s;
    let (hx, hy) = (cam.w / 2.0 / cam.s + m, cam.h / 2.0 / cam.s + m);
    let fx = |mx: f64| ((mx + PI) / (2.0 * PI) * n).floor() as i64;
    let fy = |my: f64| ((PI - my) / (2.0 * PI) * n).floor() as i64;
    let last = n as i64 - 1;
    (
        fx(cam.cx - hx),
        fx(cam.cx + hx),
        fy(cam.cy + hy).clamp(0, last),
        fy(cam.cy - hy).clamp(0, last),
    )
}

/// Tiles needed for one camera frame (wrapped x)
pub fn tiles_for_cam(cam: &Cam, z: u8) -> Vec<TileId> {
    let n = 1i64 << z;
    let (x0, x1, y0, y1) = tile_range(cam, z);
    let mut out = Vec::new();
    for x in x0..=x1.min(x0 + n - 1) {
        for y in y0..=y1 {
            out.push((z, x.rem_euclid(n) as u32, y as u32));
        }
    }
    out
}

/// Satellite imagery settings of the scene. None when it is not a map, has no `imagery` or is a globe.
/// An error when the source name is wrong (the validation step blocks it first).
pub fn scene_imagery(scene: &Scene) -> Result<Option<(&'static Source, ImageryJson)>> {
    if scene.kind != "map" {
        return Ok(None);
    }
    let Ok(b) = serde_json::from_value::<Body>(scene.body.clone()) else {
        return Ok(None);
    };
    let Some(im) = b.imagery else { return Ok(None) };
    if b.projection == Projection::Globe {
        return Ok(None);
    }
    let src = source(&im.source)
        .ok_or_else(|| Error::Scene(format!("unknown imagery.source {}", im.source)))?;
    Ok(Some((src, im)))
}

/// Goes through the scene span at intervals of 1/30 second and collects the tiles needed by frames where satellite imagery is visible (opacity > 0).
/// Same camera as the renderer (including the 9:16 adjustment; shake is covered by the px margin).
pub fn needed_tiles(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
) -> Result<Option<(&'static Source, Vec<TileId>)>> {
    let Some((src, im)) = scene_imagery(scene)? else {
        return Ok(None);
    };
    let b: Body = serde_json::from_value(scene.body.clone())
        .map_err(|e| Error::Scene(format!("map scene: {e}")))?;
    let keys = camera_keys(&b, tl, size, tl.scene_span(scene));
    let span = tl.scene_span(scene);
    let n = (((span.1 - span.0) * 30.0).ceil() as usize).max(1);
    let mut set = BTreeSet::new();
    for i in 0..=n {
        let t = span.0 + (span.1 - span.0) * i as f32 / n as f32;
        let cam = interpolate(&keys, t).sized(size.0 as f64, size.1 as f64);
        if alpha(cam.s, im.from_zoom, im.full_zoom) <= 0.0 {
            continue;
        }
        set.extend(tiles_for_cam(&cam, zoom_for(cam.s, src.max_z)));
    }
    Ok(Some((src, set.into_iter().collect())))
}

/// Tiles read for rendering
pub struct Tiles {
    pub src: &'static Source,
    pub from: f64,
    pub full: f64,
    map: HashMap<TileId, Pixmap>,
}

/// Determines the format from the tile's original bytes and makes a pixmap for drawing.
fn decode(bytes: &[u8]) -> std::result::Result<Pixmap, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let (w, h) = img.dimensions();
    let size = tiny_skia::IntSize::from_wh(w, h).ok_or("empty image")?;
    Pixmap::from_vec(img.into_raw(), size).ok_or_else(|| "cannot make a pixmap".to_string())
}

/// Prepares the tiles needed for the timeline tl of scene and the screen size size in the provider's way of keeping them.
pub fn load(scene: &Scene, tl: &Timeline, size: (u32, u32)) -> Result<Option<Tiles>> {
    let Some((src, ids)) = needed_tiles(scene, tl, size)? else {
        return Ok(None);
    };
    let Some((_, im)) = scene_imagery(scene)? else {
        return Ok(None);
    };
    let map = match src.storage {
        Storage::Memory => memory_tiles(src, &ids)?,
        Storage::Disk => cached_tiles(src, ids)?,
    };
    Ok(Some(Tiles {
        src,
        from: im.from_zoom,
        full: im.full_zoom,
        map,
    }))
}

/// Downloads the tiles ids from src with a limited number of parallel requests and keeps them only while the scene lives.
fn memory_tiles(src: &Source, ids: &[TileId]) -> Result<HashMap<TileId, Pixmap>> {
    let mut map = HashMap::new();
    if ids.is_empty() {
        return Ok(map);
    }
    let key = crate::data::memory_key(src)?;
    let key = key.as_str();
    for chunk in ids.chunks(crate::data::TILE_PARALLEL) {
        std::thread::scope(|scope| -> Result<()> {
            let requests: Vec<_> = chunk
                .iter()
                .map(|&id| {
                    (
                        id,
                        scope.spawn(move || crate::data::memory_tile(src, id, key)),
                    )
                })
                .collect();
            for (id, request) in requests {
                let response = request.join().map_err(|_| {
                    Error::Scene(format!(
                        "request for {} tile {id:?} was interrupted",
                        src.id
                    ))
                })??;
                if let Some(bytes) = response {
                    let tile = decode(&bytes).map_err(|_| {
                        Error::Scene(format!("could not decode {} tile {id:?}", src.id))
                    })?;
                    map.insert(id, tile);
                }
            }
            Ok(())
        })?;
    }
    Ok(map)
}

/// Reads ids from the disk cache of src and reports the number of missing tiles.
fn cached_tiles(src: &Source, ids: Vec<TileId>) -> Result<HashMap<TileId, Pixmap>> {
    let mut missing = 0usize;
    let mut first_missing = None;
    let mut map = HashMap::new();
    for id in ids {
        let p = tile_path(src, id)?;
        if !p.exists() && empty_marker(&p).exists() {
            continue;
        }
        if !p.exists() {
            missing += 1;
            first_missing.get_or_insert(p);
            continue;
        }
        let pm = decode(&std::fs::read(&p)?).map_err(|e| {
            Error::Scene(format!(
                "cannot read satellite imagery tile {}: {e}",
                p.display()
            ))
        })?;
        map.insert(id, pm);
    }
    if let Some(p) = first_missing {
        return Err(Error::Scene(format!(
            "{missing} satellite imagery tiles are missing (e.g. {}). Run `vengine data imagery <episode.json>` first",
            p.display()
        )));
    }
    Ok(map)
}

impl Tiles {
    /// Finds the tile opacity for the zoom level of the camera cam.
    pub fn alpha(&self, cam: &Cam) -> f32 {
        alpha(cam.s, self.from, self.full)
    }

    /// Places the tiles on the camera screen (opacity `a`). Tiles are enlarged by 0.6px to overlap so that seams do not show.
    pub fn draw(&self, pm: &mut Pixmap, cam: &Cam, a: f32) {
        if a <= 0.0 {
            return;
        }
        let z = zoom_for(cam.s, self.src.max_z);
        let n = 1i64 << z;
        let side = cam.s * 2.0 * PI / n as f64;
        let k = ((side + 0.6) / TILE_PX) as f32;
        let q = PixmapPaint {
            opacity: a.min(1.0),
            quality: FilterQuality::Bilinear,
            ..Default::default()
        };
        let (x0, x1, y0, y1) = tile_range(cam, z);
        for x in x0..=x1 {
            for y in y0..=y1 {
                let Some(tile) = self.map.get(&(z, x.rem_euclid(n) as u32, y as u32)) else {
                    continue;
                };
                let mx = x as f64 / n as f64 * 2.0 * PI - PI;
                let my = PI - y as f64 / n as f64 * 2.0 * PI;
                let (sx, sy) = cam.scr(mx, my);
                let tf = Transform::from_scale(k, k).post_translate(sx, sy);
                pm.draw_pixmap(0, 0, tile.as_ref(), &q, tf, None);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_picks_smallest_level_not_upsampled() {
        for s in [100.0, 3000.0, 50_000.0, 333_000.0] {
            let z = zoom_for(s, 20);
            assert!(tile_px_per_rad(z) >= s, "s {s} z {z}");
            assert!(z == 0 || tile_px_per_rad(z - 1) < s, "s {s} z {z}");
        }
        assert_eq!(zoom_for(1e9, 13), 13);
        assert_eq!(zoom_for(1.0, 13), 0);
    }

    #[test]
    fn alpha_ramps_between_zooms() {
        assert_eq!(alpha(100.0, 3000.0, 9000.0), 0.0);
        assert_eq!(alpha(9000.0, 3000.0, 9000.0), 1.0);
        let mid = alpha((3000.0f64 * 9000.0).sqrt(), 3000.0, 9000.0);
        assert!((mid - 0.5).abs() < 1e-3);
        assert_eq!(alpha(5000.0, 3000.0, 3000.0), 1.0);
    }

    #[test]
    fn tiles_cover_the_screen_and_wrap_the_date_line() {
        let (cx, cy) = crate::camera::merc(180.0, 0.0);
        let cam = Cam {
            cx,
            cy,
            s: 3000.0,
            w: 1920.0,
            h: 1080.0,
        };
        let z = zoom_for(cam.s, 13);
        let n = 1u32 << z;
        let ts = tiles_for_cam(&cam, z);
        assert!(
            ts.iter().any(|t| t.1 == 0) && ts.iter().any(|t| t.1 == n - 1),
            "{ts:?}"
        );
        assert!(ts.iter().all(|t| t.1 < n && t.2 < n));
        let side = cam.s * 2.0 * PI / n as f64;
        assert!(ts.len() as f64 >= (1920.0 / side) * (1080.0 / side));
    }

    #[test]
    fn known_tile_for_washington() {
        let (cx, cy) = crate::camera::merc(-77.0365, 38.8977);
        let cam = Cam {
            cx,
            cy,
            s: 1.0,
            w: 0.0,
            h: 0.0,
        };
        let (x0, _, y0, _) = super::tile_range(
            &Cam {
                s: tile_px_per_rad(13),
                ..cam
            },
            13,
        );
        assert!((2342..=2343).contains(&x0), "x0 {x0}");
        assert!((3132..=3133).contains(&y0), "y0 {y0}");
        assert_eq!(
            tile_url(source("usgs").unwrap(), (16, 18744, 25072), None),
            "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/16/25072/18744"
        );
    }

    #[test]
    fn vworld_url_takes_key_and_min_zoom() {
        let src = source("vworld-satellite").unwrap();
        assert_eq!(
            tile_url(src, (19, 447067, 203232), Some("K")),
            "https://api.vworld.kr/req/wmts/1.0.0/K/Satellite/19/203232/447067.jpeg"
        );
        assert!(tile_url(src, (19, 1, 2), None).contains("{key}"));
        assert_eq!(src.key.unwrap().keychain, "vworld-api");
        let m = min_from_zoom(src);
        assert_eq!(zoom_for(m * 1.0001, 19), 6);
        assert_eq!(min_from_zoom(source("usgs").unwrap()), 0.0);
        for id in ["vworld-satellite", "vworld-base"] {
            let src = source(id).unwrap();
            assert_eq!(src.storage, Storage::Memory);
            assert!(tile_path(src, (6, 1, 2)).is_err());
            assert!(source_ids().split('|').any(|name| name == id));
        }
    }
}
