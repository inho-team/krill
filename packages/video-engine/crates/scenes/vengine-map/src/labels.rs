use geo_types::{LineString, Polygon};
use polylabel::polylabel;

use crate::camera::inv_lat;
use crate::countries::Country;

fn to_geo(ring: &[(f64, f64)]) -> LineString<f64> {
    ring.iter()
        .map(|&(x, y)| (x.to_degrees(), inv_lat(y)))
        .collect::<Vec<_>>()
        .into()
}

fn area(ring: &[(f64, f64)]) -> f64 {
    let n = ring.len();
    (0..n)
        .map(|i| {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            a.0 * b.1 - b.0 * a.1
        })
        .sum::<f64>()
        .abs()
        / 2.0
}

/// Returns the point inside the largest polygon that is farthest from its border (polylabel, tolerance 0.1°) as (longitude, latitude).
pub fn anchor(country: &Country) -> (f64, f64) {
    let Some(poly) = country
        .polygons
        .iter()
        .max_by(|a, b| area(&a[0]).total_cmp(&area(&b[0])))
    else {
        return (0.0, 0.0);
    };
    let geo = Polygon::new(
        to_geo(&poly[0]),
        poly[1..].iter().map(|r| to_geo(r)).collect(),
    );
    match polylabel(&geo, &0.1) {
        Ok(p) => (p.x(), p.y()),
        Err(_) => {
            let (x0, y0, x1, y1) = country.bbox;
            (((x0 + x1) / 2.0).to_degrees(), inv_lat((y0 + y1) / 2.0))
        }
    }
}
