use serde::Deserialize;
use std::path::PathBuf;
use vengine_core::{TimeRef, Timeline};

use crate::camera::{CamKey, inv_lat, merc};
use crate::marks::{LineStyle, Side};
use crate::{globe, imagery};
use vengine_core::draw::parse_hex;

/// Camera zoom factor on portrait screens (9:16)
pub(crate) const TALL_ZOOM: f64 = 0.75;
/// Latitude range shown by a flat map on portrait screens (9:16) (north, south). A zoom floor keeps the screen height from exceeding this range,
/// and when it goes past the range, only the vertical center is moved inward (prevents an empty bottom or top with only the Antarctic or Arctic sea).
pub(crate) const TALL_LAT_RANGE: (f64, f64) = (85.0, -70.0);

/// Adjusts one camera key of a flat map on portrait screens (9:16): the zoom is multiplied by `TALL_ZOOM`, and when that is less than the zoom at which `TALL_LAT_RANGE`
/// fills the screen height, it is raised to that zoom; when the visible vertical range leaves that latitude range, only the vertical center (latitude) is moved inward.
pub(crate) fn tall_key(lon: f64, lat: f64, zoom: f64, h: f64) -> (f64, f64, f64) {
    let (top, bottom) = (merc(0.0, TALL_LAT_RANGE.0).1, merc(0.0, TALL_LAT_RANGE.1).1);
    let zoom = (zoom * TALL_ZOOM).max(h / (top - bottom));
    let half = h / 2.0 / zoom;
    let target = merc(lon, lat).1;
    let cy = target.clamp(bottom + half, (top - half).max(bottom + half));
    let (hi_frac, lo_frac) = TALL_TARGET_BAND;
    let cy = cy.clamp(
        target - (0.5 - hi_frac) * h / zoom,
        target + (lo_frac - 0.5) * h / zoom,
    );
    (lon, inv_lat(cy), zoom)
}

/// Vertical screen range (top and bottom ratios) where the point aimed at by a camera key stays on a flat map on portrait screens.
/// The bottom end is the middle of the screen, so the 9:16 subtitle band (0.55–0.70h) does not hide the aimed point (pin). When a southern city (Sydney, Cape Town) is viewed at a low zoom, moving the center north to avoid empty sea would push the pin down into the subtitle band, so the aimed point is kept before avoiding empty sea.
pub(crate) const TALL_TARGET_BAND: (f64, f64) = (0.10, 0.50);

pub(crate) fn yes() -> bool {
    true
}
pub(crate) fn grain_default() -> f32 {
    4.5
}
pub(crate) fn shade_default() -> f32 {
    0.9
}

#[derive(Deserialize)]
pub(crate) struct KeyJson {
    pub(crate) at: TimeRef,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) zoom: f64,
    #[serde(default = "yes")]
    pub(crate) ease: bool,
}

#[derive(Deserialize)]
pub(crate) struct HighlightJson {
    pub(crate) value: Option<f64>,
    pub(crate) iso: String,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) color: Option<String>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum PinStyle {
    #[default]
    Pin,
    Pulse,
}

#[derive(Deserialize)]
pub(crate) struct PinJson {
    #[serde(default)]
    pub(crate) label: String,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) style: PinStyle,
}

#[derive(Deserialize)]
pub(crate) struct LabelJson {
    #[serde(default)]
    pub(crate) territory: Option<bool>,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) iso: Option<String>,
    #[serde(default)]
    pub(crate) lon: Option<f64>,
    #[serde(default)]
    pub(crate) lat: Option<f64>,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

pub(crate) fn route_width() -> f32 {
    6.0
}
pub(crate) fn link_width() -> f32 {
    4.0
}
pub(crate) fn travel_dur() -> f32 {
    3.0
}
pub(crate) fn travel_size() -> f32 {
    56.0
}
pub(crate) fn marker_size() -> f32 {
    88.0
}
pub(crate) fn link_dur() -> f32 {
    0.6
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TravelJson {
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) cue: Option<String>,
    #[serde(default)]
    pub(crate) icon: Option<crate::movement::Icon>,
    /// Round image used instead of the token (such as a ship icon)
    #[serde(default)]
    pub(crate) image: Option<PathBuf>,
    #[serde(default)]
    pub(crate) rights: Option<String>,
    #[serde(default = "travel_size")]
    pub(crate) size: f32,
}

#[derive(Deserialize)]
pub(crate) struct RouteJson {
    pub(crate) points: Vec<[f64; 2]>,
    pub(crate) from: TimeRef,
    pub(crate) to: TimeRef,
    #[serde(default)]
    pub(crate) style: LineStyle,
    #[serde(default = "yes")]
    pub(crate) arrow: bool,
    #[serde(default)]
    pub(crate) curve: f64,
    #[serde(default = "route_width")]
    pub(crate) width: f32,
    #[serde(default)]
    pub(crate) color: Option<String>,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) travel: Option<TravelJson>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum LabelSide {
    #[default]
    Right,
    Left,
    Above,
    Below,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MarkerCross {
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) color: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MarkerJson {
    #[serde(default)]
    pub(crate) cross: Option<MarkerCross>,
    #[serde(default)]
    pub(crate) id: Option<String>,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    pub(crate) image: PathBuf,
    #[serde(default)]
    pub(crate) rights: String,
    #[serde(default)]
    pub(crate) label: String,
    #[serde(default)]
    pub(crate) label_side: LabelSide,
    #[serde(default = "marker_size")]
    pub(crate) size: f32,
    /// Border color (default: theme ink)
    #[serde(default)]
    pub(crate) ring: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CalloutJson {
    pub(crate) image: Option<PathBuf>,
    pub(crate) rights: Option<String>,
    #[serde(default)]
    pub(crate) offset_y: f32,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) sub: Option<String>,
    #[serde(default)]
    pub(crate) side: Side,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

#[derive(Deserialize, Clone)]
#[serde(untagged)]
pub(crate) enum EndJson {
    Point([f64; 2]),
    Marker(String),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LinkJson {
    pub(crate) from: EndJson,
    pub(crate) to: EndJson,
    #[serde(default)]
    pub(crate) label: Option<String>,
    #[serde(default)]
    pub(crate) style: LineStyle,
    #[serde(default = "yes")]
    pub(crate) arrow: bool,
    #[serde(default)]
    pub(crate) curve: f64,
    #[serde(default = "link_width")]
    pub(crate) width: f32,
    #[serde(default)]
    pub(crate) color: Option<String>,
    pub(crate) at: TimeRef,
    #[serde(default = "link_dur")]
    pub(crate) dur: f32,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

/// Projection: a flat Mercator map by default, `globe` for an orthographic globe
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Projection {
    #[default]
    Mercator,
    Globe,
}

#[derive(Deserialize, Default)]
pub(crate) struct DataJson {
    #[serde(default)]
    pub(crate) countries: Option<PathBuf>,
    #[serde(default)]
    pub(crate) shade: Option<PathBuf>,
}

#[derive(Deserialize)]
pub(crate) struct Body {
    pub(crate) color_scale: Option<crate::extras::Scale>,
    pub(crate) latitude_scale: Option<crate::extras::LatitudeScale>,
    #[serde(default)]
    pub(crate) circles: Vec<crate::extras::Circle>,
    pub(crate) inset: Option<crate::extras::Inset>,
    #[serde(default = "yes")]
    pub(crate) overview: bool,
    #[serde(default)]
    pub(crate) territory_period: Option<String>,
    pub(crate) camera: Vec<KeyJson>,
    #[serde(default)]
    pub(crate) highlight: Vec<HighlightJson>,
    #[serde(default)]
    pub(crate) pins: Vec<PinJson>,
    #[serde(default)]
    pub(crate) labels: Vec<LabelJson>,
    #[serde(default)]
    pub(crate) routes: Vec<RouteJson>,
    #[serde(default)]
    pub(crate) markers: Vec<MarkerJson>,
    #[serde(default)]
    pub(crate) callouts: Vec<CalloutJson>,
    #[serde(default)]
    pub(crate) links: Vec<LinkJson>,
    #[serde(default = "grain_default")]
    pub(crate) grain: f32,
    #[serde(default = "shade_default")]
    pub(crate) shade: f32,
    #[serde(default = "yes")]
    pub(crate) shake: bool,
    #[serde(default)]
    pub(crate) data: DataJson,
    #[serde(default)]
    pub(crate) projection: Projection,
    /// Center of the globe disc (screen ratios [x, y]). Default [0.5, 0.44] at 16:9, [0.5, 0.28] at 9:16
    #[serde(default)]
    pub(crate) globe_center: Option<[f64; 2]>,
    /// Terrain shading of the globe (shaded relief raster). On by default for the globe, not used on flat maps (those use `shade`)
    #[serde(default)]
    pub(crate) relief: Option<bool>,
    /// Strength of the globe's terrain shading, 0–1 (default 0.55)
    #[serde(default)]
    pub(crate) relief_strength: Option<f32>,
    /// Satellite imagery layer (flat maps only). Fades in over the map plate when zooming in
    #[serde(default)]
    pub(crate) imagery: Option<imagery::ImageryJson>,
}

/// Resolves the scene's camera keys to seconds. 9:16 flat maps are adjusted with `tall_key`. Shared by rendering, the audit and the satellite tile calculation.
pub(crate) fn camera_keys(
    b: &Body,
    tl: &Timeline,
    size: (u32, u32),
    span: (f32, f32),
) -> Vec<CamKey> {
    let tall_flat = size.0 < size.1 && b.projection != Projection::Globe;
    let keys: Vec<_> = b
        .camera
        .iter()
        .map(|k| {
            let (lon, lat, zoom) = if tall_flat {
                tall_key(k.lon, k.lat, k.zoom, size.1 as f64)
            } else {
                (k.lon, k.lat, k.zoom)
            };
            CamKey {
                t: tl.resolve(&k.at),
                lon,
                lat,
                zoom,
                ease: k.ease,
            }
        })
        .collect();
    crate::overview::expand(b, keys, size, span)
}

pub(crate) fn blank(s: Option<&str>) -> bool {
    s.is_none_or(|x| x.trim().is_empty())
}

/// Whether the value of a string enum field is in the allowed list (checked separately because serde errors have no field name)
pub(crate) fn enum_field(
    v: &serde_json::Value,
    key: &str,
    allowed: &[&str],
    place: &str,
    out: &mut Vec<String>,
) -> bool {
    match v.get(key) {
        None => true,
        Some(x) => match x.as_str() {
            Some(s) if allowed.contains(&s) => true,
            _ => {
                out.push(format!(
                    "{place}.{key} {x} must be one of {}",
                    allowed.join("|")
                ));
                false
            }
        },
    }
}

pub(crate) fn check_line(
    place: &str,
    curve: f64,
    width: f32,
    color: Option<&str>,
    out: &mut Vec<String>,
) {
    if !(-1.0..=1.0).contains(&curve) {
        out.push(format!(
            "{place}.curve {curve} must be between -1 and 1 (0 = straight)"
        ));
    }
    if !(width > 0.0 && width <= 40.0) {
        out.push(format!(
            "{place}.width {width} must be greater than 0 and at most 40"
        ));
    }
    if let Some(c) = color {
        if parse_hex(c).is_none() {
            out.push(format!("{place}.color is not #RRGGBB: {c}"));
        }
    }
}

/// Checks a map body (the registry's `validate_body` hook): the format and value ranges of route shapes and travel, markers, callouts and links
pub fn validate_body(kind: &str, body: &serde_json::Value) -> Vec<vengine_core::ValidationError> {
    if kind != "map" {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    let items = |k: &str| {
        body.get(k)
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    };
    for (i, label) in items("labels").iter().enumerate() {
        if label["territory"] == true && blank(label["iso"].as_str()) {
            out.push(format!("labels[{i}].territory needs iso, the border code"));
        }
    }
    if let Some(period) = body.get("territory_period") {
        let period = period.as_str().unwrap_or_default().trim();
        if period.is_empty()
            || (period != "현대" && blank(body["data"]["countries"].as_str()))
            || !body["credit"].as_str().is_some_and(|c| c.contains(period))
        {
            out.push("a historical territory needs a data.countries border file for its period and a credit that names the territory_period".into());
        }
    }
    if enum_field(body, "projection", &["mercator", "globe"], "map", &mut out)
        && body.get("projection").and_then(|v| v.as_str()) == Some("globe")
    {
        for (i, k) in items("camera").iter().enumerate() {
            if let Some(z) = k.get("zoom").and_then(|v| v.as_f64()) {
                if !(globe::ZOOM_MIN..=globe::ZOOM_MAX).contains(&z) {
                    out.push(format!(
                        "camera[{i}].zoom {z}: the zoom of a globe (projection: globe) must be {}–{} (1 = the whole Earth)",
                        globe::ZOOM_MIN, globe::ZOOM_MAX
                    ));
                }
            }
        }
    }
    if let Some(c) = body.get("globe_center") {
        let ok = c.as_array().is_some_and(|a| {
            a.len() == 2
                && a.iter()
                    .all(|v| v.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)))
        });
        if !ok {
            out.push(format!("globe_center {c} must be [x, y] (each 0–1)"));
        }
    }
    if let Some(v) = body.get("relief") {
        if !v.is_boolean() {
            out.push(format!("relief {v} must be true or false"));
        }
    }
    if let Some(v) = body.get("relief_strength") {
        if !v.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)) {
            out.push(format!("relief_strength {v} must be between 0 and 1"));
        }
    }
    if let Some(im) = body.get("imagery") {
        match serde_json::from_value::<imagery::ImageryJson>(im.clone()) {
            Err(e) => out.push(format!("imagery: {e}")),
            Ok(im) => match imagery::source(&im.source) {
                None => out.push(format!(
                    "imagery.source {} must be one of {}",
                    im.source,
                    imagery::source_ids()
                )),
                Some(src) => {
                    if body.get("projection").and_then(|v| v.as_str()) == Some("globe") {
                        out.push("imagery is only for flat maps (projection: mercator)".into());
                    }
                    if !(im.from_zoom > 0.0 && im.full_zoom >= im.from_zoom) {
                        out.push(format!(
                            "imagery: from_zoom {} must be greater than 0 and at most full_zoom {}",
                            im.from_zoom, im.full_zoom
                        ));
                    }
                    let min_from = imagery::min_from_zoom(src);
                    if im.from_zoom <= min_from {
                        out.push(format!(
                            "imagery {}: tiles start at z{}, so from_zoom {} must be greater than {:.0}",
                            src.id,
                            src.min_z,
                            im.from_zoom,
                            min_from.ceil()
                        ));
                    }
                    let credit = body.get("credit").and_then(|v| v.as_str()).unwrap_or("");
                    if !credit.contains(src.credit_needs) {
                        out.push(format!(
                            "imagery {}: the scene credit must include the attribution ({}). Example: \"{}\"",
                            src.id, src.credit_needs, src.credit
                        ));
                    }
                }
            },
        }
    }
    const STYLES: [&str; 3] = ["solid", "dashed", "dotted"];
    for (i, v) in items("routes").iter().enumerate() {
        let place = format!("routes[{i}]");
        if !enum_field(v, "style", &STYLES, &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<RouteJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(r) => {
                if r.points.len() < 2 {
                    out.push(format!("{place}.points must have 2 or more points"));
                }
                check_line(&place, r.curve, r.width, r.color.as_deref(), &mut out);
                if let Some(tr) = &r.travel {
                    if tr.dur.is_some_and(|d| d <= 0.) {
                        out.push(format!("{place}.travel.dur must be greater than 0"));
                    }
                    if let Some(cue) = &tr.cue {
                        if crate::movement::classify(cue).is_none() {
                            out.push(format!(
                                "no movement expression was found in {place}.travel.cue."
                            ));
                        }
                        if tr.image.is_some() || !r.arrow || tr.dur.is_some() || tr.at != r.from {
                            out.push(format!("{place}: a travel icon needs arrow=true and travel.at=from, without image or dur."));
                        }
                        if r.points.windows(2).all(|w| w[0] == w[1])
                            || r.points
                                .iter()
                                .any(|[x, y]| x.abs() > 180. || y.abs() > 90.)
                        {
                            out.push(format!(
                                "{place}: check the coordinates of the start and destination of the route."
                            ));
                        }
                    } else if tr.icon.is_some() {
                        out.push(format!("{place}.travel.icon needs a cue."));
                    }
                    if tr.image.is_some() && blank(tr.rights.as_deref()) {
                        out.push(format!(
                            "{place}.travel: image needs rights (the basis for use)"
                        ));
                    }
                    if !(16.0..=200.0).contains(&tr.size) {
                        out.push(format!(
                            "{place}.travel.size {} must be between 16 and 200",
                            tr.size
                        ));
                    }
                }
            }
        }
    }
    let mut ids: Vec<String> = Vec::new();
    for (i, v) in items("markers").iter().enumerate() {
        let place = format!("markers[{i}]");
        if !enum_field(
            v,
            "label_side",
            &["right", "left", "above", "below"],
            &place,
            &mut out,
        ) {
            continue;
        }
        match serde_json::from_value::<MarkerJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(m) => {
                if m.rights.trim().is_empty() {
                    out.push(format!("{place}: image needs rights (the basis for use)"));
                }
                if !(24.0..=240.0).contains(&m.size) {
                    out.push(format!(
                        "{place}.size {} must be between 24 and 240",
                        m.size
                    ));
                }
                if let Some(cross) = &m.cross {
                    if cross.dur.is_some_and(|d| d <= 0.0) {
                        out.push(format!("{place}.cross.dur must be greater than 0"));
                    }
                    if cross
                        .color
                        .as_deref()
                        .is_some_and(|c| parse_hex(c).is_none())
                    {
                        out.push(format!("{place}.cross.color must be #RRGGBB"));
                    }
                }
                if let Some(c) = &m.ring {
                    if parse_hex(c).is_none() {
                        out.push(format!("{place}.ring is not #RRGGBB: {c}"));
                    }
                }
                if let Some(id) = m.id {
                    if ids.contains(&id) {
                        out.push(format!("{place}.id {id} is a duplicate"));
                    }
                    ids.push(id);
                }
            }
        }
    }
    for (i, v) in items("callouts").iter().enumerate() {
        let place = format!("callouts[{i}]");
        if !enum_field(v, "side", &["auto", "left", "right"], &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<CalloutJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(c) => {
                if let Some(e) = c.error() {
                    out.push(format!("{place}: {e}"));
                }
            }
        }
    }
    for (i, v) in items("links").iter().enumerate() {
        let place = format!("links[{i}]");
        if !enum_field(v, "style", &STYLES, &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<LinkJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(l) => {
                for (k, end) in [("from", &l.from), ("to", &l.to)] {
                    if let EndJson::Marker(id) = end {
                        if !ids.contains(id) {
                            out.push(format!(
                                "{place}.{k}: marker id {id} is not in markers (an id or [lon, lat])"
                            ));
                        }
                    }
                }
                check_line(&place, l.curve, l.width, l.color.as_deref(), &mut out);
                if (l.dur).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
                    out.push(format!("{place}.dur {} must be greater than 0", l.dur));
                }
            }
        }
    }
    if out.is_empty() {
        match serde_json::from_value::<Body>(body.clone()) {
            Ok(body) => out.extend(body.extra_errors()),
            Err(e) => out.push(format!("invalid body: {e}")),
        }
    }
    out.into_iter()
        .map(|msg| vengine_core::ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect()
}

impl CalloutJson {
    pub(crate) fn error(&self) -> Option<&'static str> {
        if self.title.trim().is_empty() {
            Some("title is empty.")
        } else if self
            .image
            .as_ref()
            .is_some_and(|p| p.as_os_str().is_empty() || blank(self.rights.as_deref()))
        {
            Some("image needs rights, the basis for use.")
        } else if !crate::extras::geo_ok(self.lon, self.lat)
            || !(-1000.0..=1000.0).contains(&self.offset_y)
        {
            Some("check the longitude, latitude and offset_y (-1000 to 1000).")
        } else {
            None
        }
    }
}

impl Body {
    pub(crate) fn extra_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if let Some(latitude) = &self.latitude_scale {
            if self.projection != Projection::Mercator || self.imagery.is_some() {
                errors.push(
                    "use latitude_scale on a flat map without a satellite imagery layer.".into(),
                );
            }
            if self
                .color_scale
                .as_ref()
                .is_none_or(|s| !s.latitude_stops_valid())
            {
                errors.push(
                    "latitude_scale needs color_scale stops at latitudes from -90 to 90 degrees."
                        .into(),
                );
            }
            if !self.highlight.is_empty() {
                errors.push("leave out highlight when using latitude_scale.".into());
            }
            if latitude
                .equator_label
                .as_ref()
                .is_some_and(|label| label.trim().is_empty())
            {
                errors.push("latitude_scale.equator_label cannot be an empty string.".into());
            }
        }
        if let Some(scale) = &self.color_scale {
            if let Err(e) = scale.colors() {
                errors.push(e.to_string());
            }
            if self.latitude_scale.is_none() && !self.highlight.iter().any(|h| h.value.is_some()) {
                errors.push("color_scale needs a highlight with a value.".into());
            }
        }
        for (i, h) in self.highlight.iter().enumerate() {
            if h.value.is_some() && (self.color_scale.is_none() || h.color.is_some()) {
                errors.push(format!(
                    "use highlight[{i}].value together with color_scale and leave out color."
                ));
            }
        }
        if let Some(inset) = &self.inset {
            if let Err(e) = inset.validate(self.projection) {
                errors.push(e.to_string());
            }
        }
        for (i, circle) in self.circles.iter().enumerate() {
            errors.extend(
                circle
                    .validate()
                    .into_iter()
                    .map(|e| format!("circles[{i}]: {e}")),
            );
        }
        errors
    }
}
