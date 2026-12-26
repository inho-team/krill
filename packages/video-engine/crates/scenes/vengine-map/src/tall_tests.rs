use crate::body::{TALL_LAT_RANGE, TALL_TARGET_BAND, TALL_ZOOM, tall_key};
use crate::camera::{inv_lat, merc};

/// Latitudes at the top and bottom of the screen (top, bottom)
fn edges(lat: f64, zoom: f64, h: f64) -> (f64, f64) {
    let cy = merc(0.0, lat).1;
    (inv_lat(cy + h / 2.0 / zoom), inv_lat(cy - h / 2.0 / zoom))
}

#[test]
fn low_zoom_is_raised_so_screen_stays_inside_lat_range() {
    let (lon, lat, zoom) = tall_key(92.0, 40.0, 430.0, 1920.0);
    assert_eq!(lon, 92.0, "the horizontal center stays the same");
    assert!(zoom > 430.0 * TALL_ZOOM, "{zoom}");
    let (top, bottom) = edges(lat, zoom, 1920.0);
    assert!(
        top <= TALL_LAT_RANGE.0 + 0.01 && bottom >= TALL_LAT_RANGE.1 - 0.01,
        "{top} {bottom}"
    );
}

/// Screen y of the aimed point (height 1920)
fn target_y(lat_target: f64, lat_center: f64, zoom: f64) -> f64 {
    1920.0 / 2.0 + zoom * (merc(0.0, lat_center).1 - merc(0.0, lat_target).1)
}

#[test]
fn center_is_pulled_in_only_when_view_leaves_lat_range() {
    let (_, lat, zoom) = tall_key(20.0, 40.0, 4000.0, 1920.0);
    assert!(
        (zoom - 3000.0).abs() < 1e-9 && (lat - 40.0).abs() < 1e-9,
        "{lat} {zoom}"
    );
    let (_, lat, zoom) = tall_key(20.0, -68.0, 4000.0, 1920.0);
    assert!((zoom - 3000.0).abs() < 1e-9 && lat >= -68.0, "{lat}");
    assert!(target_y(-68.0, lat, zoom) <= 1920.0 * TALL_TARGET_BAND.1 + 0.5);
}

#[test]
fn southern_city_stays_above_caption_band() {
    for (lat, zoom) in [
        (-33.87, 700.0),
        (-54.8, 700.0),
        (-77.85, 3200.0),
        (-18.1, 430.0),
    ] {
        let (_, c, z) = tall_key(151.2, lat, zoom, 1920.0);
        let y = target_y(lat, c, z);
        assert!(
            y >= 1920.0 * TALL_TARGET_BAND.0 - 0.5 && y <= 1920.0 * TALL_TARGET_BAND.1 + 0.5,
            "{lat}: {y}"
        );
    }
}
