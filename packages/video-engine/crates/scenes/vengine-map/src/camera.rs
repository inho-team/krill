use std::f64::consts::PI;

use vengine_core::effects::{ease, prog, shake};

/// Longitude and latitude (degrees) → Mercator (radians). Latitude is cut off at ±85°.
pub fn merc(lon: f64, lat: f64) -> (f64, f64) {
    let lat = lat.clamp(-85.0, 85.0).to_radians();
    (lon.to_radians(), lat.tan().asinh())
}

/// Mercator y → latitude (degrees)
pub fn inv_lat(my: f64) -> f64 {
    my.sinh().atan().to_degrees()
}

/// The camera center (cx, cy) is in Mercator coordinates and s is pixels per radian. w and h are the size of the target (the screen or a plate).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cam {
    pub cx: f64,
    pub cy: f64,
    pub s: f64,
    pub w: f64,
    pub h: f64,
}

impl Cam {
    /// Sets the map camera for the screen width w and height h.
    pub fn sized(self, w: f64, h: f64) -> Cam {
        Cam { w, h, ..self }
    }

    /// Converts the projected coordinates mx and my to a pixel position on the screen.
    pub fn scr(&self, mx: f64, my: f64) -> (f32, f32) {
        (
            (self.w / 2.0 + self.s * (mx - self.cx)) as f32,
            (self.h / 2.0 - self.s * (my - self.cy)) as f32,
        )
    }

    /// Converts the longitude lon and latitude lat to a screen position.
    pub fn geo(&self, lon: f64, lat: f64) -> (f32, f32) {
        let (x, y) = merc(lon, lat);
        self.scr(x, y)
    }

    /// Screen coordinates of the ±360° longitude copy closest to the camera center
    pub fn geo_near(&self, lon: f64, lat: f64) -> (f32, f32) {
        let (x, y) = merc(lon, lat);
        let k = ((self.cx - x) / (2.0 * PI)).round();
        self.scr(x + k * 2.0 * PI, y)
    }

    /// Adds shake in screen pixels (about ±2.4, ±1.8px) regardless of the zoom.
    pub fn shaken(self, t: f32) -> Cam {
        let (dx, dy) = shake(t);
        Cam {
            cx: self.cx + dx as f64 / self.s,
            cy: self.cy - dy as f64 / self.s,
            ..self
        }
    }
}

/// Camera key resolved to seconds. ease is whether to use in-out cubic on the segment leading into this key.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CamKey {
    pub t: f32,
    pub lon: f64,
    pub lat: f64,
    pub zoom: f64,
    pub ease: bool,
}

/// Interpolates between keys. The center is interpolated linearly in Mercator and the zoom in log space. When the longitudes of neighboring keys differ by more than 180°, corrects by ±360° to go the short way. w and h of the result are 0 (set with `Cam::sized`). A world map when there are no keys.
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
