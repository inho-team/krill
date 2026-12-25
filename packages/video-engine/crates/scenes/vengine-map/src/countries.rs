use std::f64::consts::PI;
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tiny_skia::{Path as SkPath, PathBuilder};
use vengine_core::Error;

use crate::camera::{Cam, merc};

const MAX_GEOJSON_BYTES: usize = 8 * 1024 * 1024;

/// 한 나라. 좌표는 메르카토르(라디안)다.
pub struct Country {
    /// `ADM0_A3` 코드(예: CHN)
    pub iso: String,
    /// 다각형마다 링 목록(첫 링이 외곽, 나머지는 구멍)
    pub polygons: Vec<Vec<Vec<(f64, f64)>>>,
    /// (x0, y0, x1, y1)
    pub bbox: (f64, f64, f64, f64),
}

impl Country {
    /// 국가의 경계를 이루는 고리들을 순회한다.
    pub fn rings(&self) -> impl Iterator<Item = &Vec<(f64, f64)>> {
        self.polygons.iter().flatten()
    }
}

fn bad(m: impl Into<String>) -> Error {
    Error::Scene(format!("나라 경계 GeoJSON: {}", m.into()))
}

/// 파일 path에서 국가 경계 자료를 읽는다.
pub fn load_countries(path: &Path) -> Result<Vec<Country>, Error> {
    let text =
        std::fs::read_to_string(path).map_err(|e| bad(format!("{}: {e}", path.display())))?;
    parse_countries(&text)
}

/// path의 GeoJSON이 직전 원문과 같으면 이미 투영한 나라 경계를 공유한다.
pub(crate) fn shared_countries(path: &Path) -> Result<Arc<Vec<Country>>, Error> {
    type Entry = (String, Arc<Vec<Country>>);
    static LAST: Mutex<Option<Entry>> = Mutex::new(None);
    let text =
        std::fs::read_to_string(path).map_err(|e| bad(format!("{}: {e}", path.display())))?;
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, countries)) = last.as_ref().filter(|(source, _)| *source == text) {
        return Ok(Arc::clone(countries));
    }
    let countries = Arc::new(parse_countries(&text)?);
    if text.len() <= MAX_GEOJSON_BYTES {
        *last = Some((text, Arc::clone(&countries)));
    }
    Ok(countries)
}

/// GeoJSON 원문 text를 국가별 경계 좌표로 변환한다.
pub fn parse_countries(text: &str) -> Result<Vec<Country>, Error> {
    let v: Value = serde_json::from_str(text)?;
    let features = v["features"]
        .as_array()
        .ok_or_else(|| bad("features 배열이 없다"))?;
    let mut out = Vec::new();
    for f in features {
        let iso = f["properties"]["ADM0_A3"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let g = &f["geometry"];
        let polys: Vec<&Value> = match g["type"].as_str() {
            Some("Polygon") => vec![&g["coordinates"]],
            Some("MultiPolygon") => g["coordinates"]
                .as_array()
                .map(|a| a.iter().collect())
                .unwrap_or_default(),
            _ => continue,
        };
        let mut bb = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        let mut polygons = Vec::new();
        for poly in polys {
            let mut rings = Vec::new();
            for ring in poly.as_array().into_iter().flatten() {
                let mut pts = Vec::new();
                for p in ring.as_array().into_iter().flatten() {
                    let (Some(lon), Some(lat)) = (p[0].as_f64(), p[1].as_f64()) else {
                        return Err(bad(format!("{iso}: 좌표가 숫자가 아니다")));
                    };
                    let (x, y) = merc(lon, lat);
                    bb = (bb.0.min(x), bb.1.min(y), bb.2.max(x), bb.3.max(y));
                    pts.push((x, y));
                }
                if pts.len() >= 3 {
                    rings.push(pts);
                }
            }
            if !rings.is_empty() {
                polygons.push(rings);
            }
        }
        if !polygons.is_empty() {
            out.push(Country {
                iso,
                polygons,
                bbox: bb,
            });
        }
    }
    Ok(out)
}

/// 경도 오프셋 `off`(라디안, 날짜변경선 복제용)를 더한 나라 경로. 화면에서 50px 넘게 벗어나면 None.
/// 화면에서 직전 점과 0.8px 미만인 점은 건너뛴다.
pub fn country_path(c: &Country, cam: &Cam, off: f64) -> Option<SkPath> {
    let (x0, y0) = cam.scr(c.bbox.0 + off, c.bbox.3);
    let (x1, y1) = cam.scr(c.bbox.2 + off, c.bbox.1);
    if x1 < -50.0 || x0 > cam.w as f32 + 50.0 || y1 < -50.0 || y0 > cam.h as f32 + 50.0 {
        return None;
    }
    let mut pb = PathBuilder::new();
    for ring in c.rings() {
        let mut last: Option<(f32, f32)> = None;
        for &(mx, my) in ring {
            let (sx, sy) = cam.scr(mx + off, my);
            match last {
                None => pb.move_to(sx, sy),
                Some((lx, ly)) if (sx - lx).abs() + (sy - ly).abs() < 0.8 => continue,
                Some(_) => pb.line_to(sx, sy),
            }
            last = Some((sx, sy));
        }
        pb.close();
    }
    pb.finish()
}

/// 날짜변경선 복제 오프셋(-2π, 0, +2π)
pub const WRAPS: [f64; 3] = [-2.0 * PI, 0.0, 2.0 * PI];

/// 같은 경로의 파일이 바뀌면 기존 경계를 쓰지 않고 잘못된 원문도 거부한다.
#[test]
fn countries_follow_source_changes() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("test.geojson");
    let source = r#"{"features":[{"properties":{"ADM0_A3":"ABC"},"geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}}]}"#;
    std::fs::write(&path, source).unwrap();
    let original = shared_countries(&path).unwrap();
    assert_eq!(original[0].iso, "ABC");
    std::fs::write(&path, source.replace("ABC", "DEF")).unwrap();
    assert_eq!(shared_countries(&path).unwrap()[0].iso, "DEF");
    std::fs::write(&path, "invalid").unwrap();
    assert!(shared_countries(&path).is_err());
}
