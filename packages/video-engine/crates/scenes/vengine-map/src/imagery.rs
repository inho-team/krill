use std::collections::{BTreeSet, HashMap};
use std::f64::consts::PI;
use std::path::PathBuf;

use serde::Deserialize;
use tiny_skia::{FilterQuality, Pixmap, PixmapPaint, Transform};
use vengine_core::{Error, Scene, Timeline};

use crate::camera::{Cam, interpolate};
use crate::{Body, Projection, cache_dir, camera_keys};

type Result<T> = std::result::Result<T, Error>;

/// 타일 한 변(px)
pub const TILE_PX: f64 = 256.0;
/// 흔들림·반올림 여유(화면 px)
const MARGIN_PX: f64 = 40.0;
/// 기본 겹치기 시작 줌(라디안당 px). 지형 음영 판이 흐려지기 전에 넘긴다.
pub const FROM_ZOOM_DEFAULT: f64 = 3000.0;
/// 기본 완전히 덮는 줌
pub const FULL_ZOOM_DEFAULT: f64 = 9000.0;

/// 공급자별 타일 보관 방식.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Storage {
    Disk,
    Memory,
}

/// 위성 사진 출처
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Source {
    pub storage: Storage,
    /// episode.json의 `imagery.source` 값이자 캐시 폴더 이름
    pub id: &'static str,
    /// 받을 주소. `{z}`, `{x}`, `{y}`를 바꾼다.
    pub url: &'static str,
    /// 쓸 수 있는 가장 큰 타일 줌
    pub max_z: u8,
    /// 장면 `credit`에 들어 있어야 하는 글자(출처 표기)
    pub credit_needs: &'static str,
    /// 권장 출처 표기 문구
    pub credit: &'static str,
    /// 범위 설명(검사 메시지용)
    pub coverage: &'static str,
    /// 쓸 수 있는 가장 작은 타일 줌(그보다 작으면 서버가 타일을 주지 않는다)
    pub min_z: u8,
    /// API 키가 필요하면 그 자리. 주소의 `{key}`를 바꾼다.
    pub key: Option<KeySpec>,
}

/// API 키를 찾는 곳: 환경 변수 → macOS 키체인(서비스 이름)
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct KeySpec {
    pub env: &'static str,
    pub keychain: &'static str,
    /// 키가 없을 때 안내
    pub how: &'static str,
}

const VWORLD_KEY: KeySpec = KeySpec {
    env: "VWORLD_API_KEY",
    keychain: "vworld-api",
    how: "브이월드(https://www.vworld.kr) 오픈API 인증키를 발급받는다",
};
const VWORLD_CREDIT: &str = "브이월드";

pub const SOURCES: &[Source] = &[
    Source {
        id: "s2cloudless-2016",
        url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
        max_z: 13,
        credit_needs: "EOX",
        credit: "위성 사진: Sentinel-2 cloudless 2016 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0",
        coverage: "전 세계",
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
        coverage: "미국",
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
        coverage: "대한민국",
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
        coverage: "대한민국",
        min_z: 6,
        storage: Storage::Memory,
        key: Some(VWORLD_KEY),
    },
];

/// 출처 id 목록(`a|b|c`, 검사 메시지·schema용)
pub fn source_ids() -> String {
    SOURCES.iter().map(|s| s.id).collect::<Vec<_>>().join("|")
}

/// 이 줌(라디안당 px)보다 커야 출처의 가장 작은 타일 줌(`min_z`) 이상을 쓴다. 겹치기 시작 줌(`from_zoom`)의 하한.
pub fn min_from_zoom(src: &Source) -> f64 {
    if src.min_z == 0 {
        0.0
    } else {
        tile_px_per_rad(src.min_z - 1)
    }
}

/// 식별자 id에 해당하는 지도 타일 공급자를 찾는다.
pub fn source(id: &str) -> Option<&'static Source> {
    SOURCES.iter().find(|s| s.id == id)
}

fn from_default() -> f64 {
    FROM_ZOOM_DEFAULT
}
fn full_default() -> f64 {
    FULL_ZOOM_DEFAULT
}

/// map 장면의 `imagery` 필드
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct ImageryJson {
    pub source: String,
    /// 이 줌(라디안당 px)부터 겹치기 시작한다
    #[serde(default = "from_default")]
    pub from_zoom: f64,
    /// 이 줌에서 완전히 덮는다
    #[serde(default = "full_default")]
    pub full_zoom: f64,
}

/// 타일 하나: (z, x, y)
pub type TileId = (u8, u32, u32);

/// 줌 z 타일의 라디안당 px
pub fn tile_px_per_rad(z: u8) -> f64 {
    TILE_PX * f64::from(1u32 << z) / (2.0 * PI)
}

/// 카메라 줌 `s`(라디안당 px)에 쓸 타일 줌: 타일을 줄여 붙이는(1–2배) 가장 작은 z. 출처 한계로 자른다.
pub fn zoom_for(s: f64, max_z: u8) -> u8 {
    let z = (s / tile_px_per_rad(0)).log2().ceil();
    if z.is_nan() || z < 0.0 {
        0
    } else {
        (z as u8).min(max_z)
    }
}

/// 줌에 따른 위성 사진 불투명도(로그 줌에서 부드럽게 0→1)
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

/// 캐시 폴더 `~/.cache/video-engine/imagery`
pub fn imagery_dir() -> Result<PathBuf> {
    Ok(cache_dir()?.join("imagery"))
}

/// 공급자 src와 확대 단계 z, 타일 좌표 x와 y로 캐시 경로를 만든다.
pub fn tile_path(src: &Source, (z, x, y): TileId) -> Result<PathBuf> {
    if src.storage == Storage::Memory {
        return Err(Error::Scene(format!(
            "{} 타일은 파일로 저장할 수 없습니다",
            src.id
        )));
    }
    Ok(imagery_dir()?
        .join(src.id)
        .join(z.to_string())
        .join(x.to_string())
        .join(format!("{y}.jpg")))
}

/// 타일 주소. 키가 필요한 출처는 `{key}`를 `key`로 바꾼다(None이면 `{key}`가 남는다: 로그용).
/// 출처가 서비스 범위 밖이라고 답한 타일의 표시 파일(`<y>.none`). 있으면 그 자리는 비워 두고(지도 판이 보인다) 없는 타일로 치지 않는다.
pub fn empty_marker(tile: &std::path::Path) -> PathBuf {
    tile.with_extension("none")
}

/// 캐시에 있거나 범위 밖으로 표시된 타일인가
pub fn tile_known(src: &Source, id: TileId) -> bool {
    tile_path(src, id).is_ok_and(|p| p.exists() || empty_marker(&p).exists())
}

/// 공급자 src의 확대 단계 z와 좌표 x, y에 인증값 key를 적용해 요청 주소를 만든다.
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

/// 화면(카메라)에 걸치는 z 타일 범위: (펼친 x 시작, 끝, y 시작, 끝). x는 경도 복제를 위해 감싸지 않은 값이다.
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

/// 카메라 한 장에 필요한 타일(감싼 x)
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

/// 장면의 위성 사진 설정. map이 아니거나 `imagery`가 없거나 지구본이면 None.
/// 출처 이름이 틀리면 오류(검증 단계가 먼저 막는다).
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
        .ok_or_else(|| Error::Scene(format!("imagery.source {}를 모른다", im.source)))?;
    Ok(Some((src, im)))
}

/// 장면 구간을 1/30초 간격으로 훑어 위성 사진이 보이는(불투명도 > 0) 프레임에 필요한 타일을 모은다.
/// 렌더가 쓰는 카메라와 같다(9:16 보정 포함, 흔들림은 여유 px로 덮는다).
pub fn needed_tiles(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
) -> Result<Option<(&'static Source, Vec<TileId>)>> {
    let Some((src, im)) = scene_imagery(scene)? else {
        return Ok(None);
    };
    let b: Body = serde_json::from_value(scene.body.clone())
        .map_err(|e| Error::Scene(format!("map 장면: {e}")))?;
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

/// 렌더용으로 읽어 둔 타일
pub struct Tiles {
    pub src: &'static Source,
    pub from: f64,
    pub full: f64,
    map: HashMap<TileId, Pixmap>,
}

/// 타일 원본 bytes에서 형식을 판별해 그리기용 픽스맵을 만든다.
fn decode(bytes: &[u8]) -> std::result::Result<Pixmap, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let (w, h) = img.dimensions();
    let size = tiny_skia::IntSize::from_wh(w, h).ok_or("빈 이미지")?;
    Pixmap::from_vec(img.into_raw(), size).ok_or_else(|| "픽스맵을 만들 수 없다".to_string())
}

/// scene의 시간표 tl과 화면 크기 size에 필요한 타일을 공급자별 보관 방식으로 준비한다.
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

/// src에서 ids에 해당하는 타일을 제한된 동시 요청으로 받아 장면 수명 동안만 보관한다.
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
                let response = request
                    .join()
                    .map_err(|_| Error::Scene(format!("{} 타일 {id:?} 요청 중단", src.id)))??;
                if let Some(bytes) = response {
                    let tile = decode(&bytes)
                        .map_err(|_| Error::Scene(format!("{} 타일 {id:?} 디코딩 실패", src.id)))?;
                    map.insert(id, tile);
                }
            }
            Ok(())
        })?;
    }
    Ok(map)
}

/// src의 디스크 캐시에서 ids를 읽고 누락된 타일 수를 알린다.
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
                "위성 사진 타일을 읽을 수 없다 {}: {e}",
                p.display()
            ))
        })?;
        map.insert(id, pm);
    }
    if let Some(p) = first_missing {
        return Err(Error::Scene(format!(
            "위성 사진 타일 {missing}개가 없다(예: {}). 먼저 `vengine data imagery <episode.json>`을 실행하라",
            p.display()
        )));
    }
    Ok(map)
}

impl Tiles {
    /// 카메라 cam의 확대 수준에 맞춰 타일 불투명도를 구한다.
    pub fn alpha(&self, cam: &Cam) -> f32 {
        alpha(cam.s, self.from, self.full)
    }

    /// 카메라 화면에 타일을 붙인다(불투명도 `a`). 이음매가 비치지 않게 타일을 0.6px 키워 겹친다.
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
