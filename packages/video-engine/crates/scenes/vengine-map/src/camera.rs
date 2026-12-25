use std::f64::consts::PI;

use vengine_core::effects::{ease, prog, shake};

/// 경위도(도) → 메르카토르(라디안). 위도는 ±85°로 자른다.
pub fn merc(lon: f64, lat: f64) -> (f64, f64) {
    let lat = lat.clamp(-85.0, 85.0).to_radians();
    (lon.to_radians(), lat.tan().asinh())
}

/// 메르카토르 y → 위도(도)
pub fn inv_lat(my: f64) -> f64 {
    my.sinh().atan().to_degrees()
}

/// 카메라 중심 (cx, cy)는 메르카토르 좌표, s는 라디안당 픽셀. w·h는 그리는 대상(화면 또는 판)의 크기.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cam {
    pub cx: f64,
    pub cy: f64,
    pub s: f64,
    pub w: f64,
    pub h: f64,
}

impl Cam {
    /// 화면 폭 w와 높이 h에 맞춰 지도 카메라를 설정한다.
    pub fn sized(self, w: f64, h: f64) -> Cam {
        Cam { w, h, ..self }
    }

    /// 투영 좌표 mx와 my를 화면의 픽셀 위치로 변환한다.
    pub fn scr(&self, mx: f64, my: f64) -> (f32, f32) {
        (
            (self.w / 2.0 + self.s * (mx - self.cx)) as f32,
            (self.h / 2.0 - self.s * (my - self.cy)) as f32,
        )
    }

    /// 경도 lon과 위도 lat를 화면 위치로 변환한다.
    pub fn geo(&self, lon: f64, lat: f64) -> (f32, f32) {
        let (x, y) = merc(lon, lat);
        self.scr(x, y)
    }

    /// 경도 ±360° 복제 가운데 카메라 중심에 가장 가까운 화면 좌표
    pub fn geo_near(&self, lon: f64, lat: f64) -> (f32, f32) {
        let (x, y) = merc(lon, lat);
        let k = ((self.cx - x) / (2.0 * PI)).round();
        self.scr(x + k * 2.0 * PI, y)
    }

    /// 화면 픽셀 단위 흔들림(약 ±2.4, ±1.8px)을 줌과 관계없이 더한다.
    pub fn shaken(self, t: f32) -> Cam {
        let (dx, dy) = shake(t);
        Cam {
            cx: self.cx + dx as f64 / self.s,
            cy: self.cy - dy as f64 / self.s,
            ..self
        }
    }
}

/// 초 단위로 풀린 카메라 키. ease는 이 키로 들어오는 구간에 in-out cubic을 쓸지 여부다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CamKey {
    pub t: f32,
    pub lon: f64,
    pub lat: f64,
    pub zoom: f64,
    pub ease: bool,
}

/// 키 사이를 보간한다. 중심은 메르카토르에서 선형, 줌은 로그 공간에서 보간한다. 이웃 키의 경도 차이가 180°를 넘으면 ±360° 보정해 짧은 쪽으로 간다. 반환값의 w·h는 0이다(`Cam::sized`로 정한다). 키가 없으면 세계 지도.
pub fn interpolate(keys: &[CamKey], t: f32) -> Cam {
    let Some(first) = keys.first() else {
        return Cam {
            cx: 0.0,
            cy: merc(0.0, 20.0).1,
            s: 330.0,
            w: 0.0,
            h: 0.0,
        };
    };
    let mut lons = Vec::with_capacity(keys.len());
    for (k, key) in keys.iter().enumerate() {
        let lon = if k == 0 {
            key.lon
        } else {
            let prev: f64 = lons[k - 1];
            key.lon + ((prev - key.lon) / 360.0).round() * 360.0
        };
        lons.push(lon);
    }
    let (ka, la, kb, lb) = if keys.len() == 1 {
        (*first, lons[0], *first, lons[0])
    } else {
        let mut i = 0;
        while i + 2 < keys.len() && t > keys[i + 1].t {
            i += 1;
        }
        (keys[i], lons[i], keys[i + 1], lons[i + 1])
    };
    let mut u = if kb.t > ka.t {
        prog(t, ka.t, kb.t)
    } else if t >= kb.t {
        1.0
    } else {
        0.0
    };
    if kb.ease {
        u = ease(u);
    }
    let u = u as f64;
    let (ax, ay) = merc(la, ka.lat);
    let (bx, by) = merc(lb, kb.lat);
    Cam {
        cx: ax + (bx - ax) * u,
        cy: ay + (by - ay) * u,
        s: (ka.zoom.ln() + (kb.zoom.ln() - ka.zoom.ln()) * u).exp(),
        w: 0.0,
        h: 0.0,
    }
}
