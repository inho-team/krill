use serde::Deserialize;
use serde_json::Value;
use vengine_core::{TimeRef, ValidationError};

use crate::annot;
use crate::gantt;
use crate::icon;
use crate::morph;
use crate::ready::fmt_num;
use crate::{DIVERGE_MAX_ROWS, TILES_MAX};
use vengine_core::draw::parse_hex;

#[derive(Deserialize)]
pub(crate) struct Datum {
    pub(crate) label: String,
    pub(crate) value: f64,
    /// hemicycle and waffle only: cell color ("#RRGGBB"). The accent or muted color when absent
    #[serde(default)]
    pub(crate) color: Option<String>,
    /// hemicycle, waffle, share, donut: draws only the outline (empty places such as absent, abstained or undecided)
    #[serde(default)]
    pub(crate) empty: bool,
    /// donut only: sub-items that appear when `drill` splits this slice
    #[serde(default)]
    pub(crate) children: Vec<Child>,
    /// table, tiles: change value (signed, in the up/down color)
    #[serde(default)]
    pub(crate) change: Option<f64>,
    /// table, tiles: change unit and decimals for this item only (the chart's change_unit and change_decimals when absent)
    #[serde(default)]
    pub(crate) change_unit: Option<String>,
    #[serde(default)]
    pub(crate) change_decimals: Option<Value>,
    /// waffle only: cell shape of this group (takes priority over the chart's `icon`)
    #[serde(default)]
    pub(crate) icon: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct Child {
    pub(crate) label: String,
    pub(crate) value: f64,
    /// Text shown instead of the value (e.g. a share among negative answers, "19%"). value+unit when absent
    #[serde(default)]
    pub(crate) text: Option<String>,
}

/// donut drill-down: the children of the `slice` slice appear one by one at the steps[k] times.
#[derive(Deserialize)]
pub(crate) struct Drill {
    pub(crate) slice: String,
    #[serde(default)]
    pub(crate) steps: Vec<TimeRef>,
}

/// line, bar zoom: narrows the x range over `dur` seconds from `at` so that items from..=to fill the plot width.
#[derive(Deserialize)]
pub(crate) struct Zoom {
    pub(crate) at: TimeRef,
    pub(crate) from: usize,
    pub(crate) to: usize,
    #[serde(default = "zoom_dur")]
    pub(crate) dur: f32,
}

pub(crate) fn zoom_dur() -> f32 {
    1.2
}

/// line reference line (e.g. previous close): a horizontal dashed line with a small name at the right end
#[derive(Deserialize)]
pub(crate) struct Baseline {
    pub(crate) value: f64,
    #[serde(default)]
    pub(crate) label: String,
}

#[derive(Deserialize)]
pub(crate) struct Reveal {
    pub(crate) at: TimeRef,
    pub(crate) upto: usize,
}

#[derive(Deserialize)]
pub(crate) struct Event {
    pub(crate) date: String,
    pub(crate) label: String,
    pub(crate) at: TimeRef,
}

/// One of several line series. The x names (label) must be the same in every series (those of the first series are used).
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SeriesSpec {
    pub(crate) name: String,
    /// Line color ("#RRGGBB"). Theme colors in turn when absent (ink, accent, muted, highlight)
    #[serde(default)]
    pub(crate) color: Option<String>,
    #[serde(default)]
    pub(crate) data: Vec<Datum>,
    #[serde(default)]
    pub(crate) data_file: Option<String>,
    /// Time when this series starts to be drawn (with the first series when absent). It is then drawn in order from its start.
    #[serde(default)]
    pub(crate) at: Option<TimeRef>,
}

#[derive(Deserialize)]
pub(crate) struct Body {
    #[serde(rename = "type")]
    pub(crate) ty: String,
    #[serde(default)]
    pub(crate) data: Vec<Datum>,
    #[serde(default)]
    pub(crate) data_file: Option<String>,
    #[serde(default)]
    pub(crate) unit: String,
    #[serde(default)]
    pub(crate) source: String,
    #[serde(default)]
    pub(crate) highlight: Option<String>,
    #[serde(default)]
    pub(crate) reveal: Vec<Reveal>,
    #[serde(default)]
    pub(crate) events: Vec<Event>,
    /// hemicycle: large text at the bottom center of the half circle (e.g. "가결")
    #[serde(default)]
    pub(crate) center: Option<String>,
    /// waffle: number of columns (default 20)
    #[serde(default)]
    pub(crate) cols: Option<usize>,
    /// line: points that get value text. "last" (default, only the highlighted point), "all", or an array of point numbers
    #[serde(default)]
    pub(crate) labels: Option<Value>,
    /// line, bar: baseline value (default 0)
    #[serde(default)]
    pub(crate) y_min: Option<Value>,
    /// line, bar: write one name for every this many items
    #[serde(default)]
    pub(crate) x_every: Option<Value>,
    /// line, bar: zoom
    #[serde(default)]
    pub(crate) zoom: Option<Zoom>,
    /// donut: drill-down
    #[serde(default)]
    pub(crate) drill: Option<Drill>,
    /// diverge: colors of rising (positive) and falling (negative) bars ("#RRGGBB")
    #[serde(default)]
    pub(crate) up_color: Option<String>,
    #[serde(default)]
    pub(crate) down_color: Option<String>,
    /// Every type: title at the top left (64px bold) with a subtitle below it (36px, muted color). The plot area shrinks to below them.
    #[serde(default)]
    pub(crate) title: Option<String>,
    /// diverge, table, tiles, line: decimals of the value text (0–4). When absent, uses up to two decimals and drops trailing zeros.
    #[serde(default)]
    pub(crate) decimals: Option<Value>,
    /// table, tiles: change unit (e.g. "%", "bp"). Default "%" for tiles, none for table
    #[serde(default)]
    pub(crate) change_unit: Option<String>,
    /// table, tiles: decimals of the change (0–4). Follows decimals when absent
    #[serde(default)]
    pub(crate) change_decimals: Option<Value>,
    /// table, tiles: puts ▲/▼ before the change text
    #[serde(default)]
    pub(crate) arrows: Option<bool>,
    /// line: reference line
    #[serde(default)]
    pub(crate) baseline: Option<Baseline>,
    /// line: lines and points above the reference line use the up color, those below the down color
    #[serde(default)]
    pub(crate) color_by_baseline: Option<bool>,
    #[serde(default)]
    pub(crate) subtitle: Option<String>,
    /// line: several series (the first series plays the role of data: the basis for highlight, labels, zoom, baseline, reveal). Not used together with data or data_file.
    #[serde(default)]
    pub(crate) series: Option<Vec<SeriesSpec>>,
    /// line, bar: annotations (event, delta, badge; the `annot` module)
    #[serde(default)]
    pub(crate) annotations: Vec<Value>,
    /// waffle: cell shape (square by default, circle, person, house, car)
    #[serde(default)]
    pub(crate) icon: Option<String>,
    /// gantt: milestones `[{at_value, label, at?}]` (resolved by the `gantt` module)
    #[serde(default)]
    pub(crate) milestones: Vec<Value>,
    /// gantt: today marker (a value or `{at_value, label?, at?}`)
    #[serde(default)]
    pub(crate) today: Option<Value>,
    /// bar, diverge, line, share: morph steps `[{at, data, title?, subtitle?, highlight?}]` (the `morph` module)
    #[serde(default)]
    pub(crate) steps: Vec<Value>,
}

/// Number of series (1 without series)
pub(crate) fn series_count(b: &Body) -> usize {
    b.series.as_ref().map_or(1, |s| s.len().max(1))
}

/// Checks the format of series (independent of the data): type, empty list, use together with data, name and color, both data and data_file
pub(crate) fn series_meta_errors(b: &Body) -> Vec<String> {
    let Some(series) = &b.series else {
        return Vec::new();
    };
    let mut e = Vec::new();
    if b.ty != "line" {
        e.push(format!("series is only for line (type here: {})", b.ty));
    }
    if series.is_empty() {
        e.push("series is empty (at least one series)".to_string());
    }
    if !b.data.is_empty() || b.data_file.is_some() {
        e.push("use only one of data (data_file) and series (with several series, give each its own data)".to_string());
    }
    for (k, sp) in series.iter().enumerate() {
        if sp.name.trim().is_empty() {
            e.push(format!("series[{k}].name is empty (the legend name)"));
        }
        if let Some(c) = &sp.color {
            if parse_hex(c).is_none() {
                e.push(format!("series[{k}].color \"{c}\" must be #RRGGBB"));
            }
        }
        if sp.data_file.is_some() && !sp.data.is_empty() {
            e.push(format!("series[{k}]: use only one of data and data_file"));
        }
        if sp.data_file.is_none() && sp.data.is_empty() {
            e.push(format!("series[{k}]: data is empty"));
        }
    }
    e
}

/// Checks series data: the number of items and the x names (label) must match the first series. Skips when `all[k]` is empty (data_file not read yet).
pub(crate) fn series_data_errors(all: &[&[Datum]]) -> Vec<String> {
    let mut e = Vec::new();
    let Some(first) = all.first().filter(|d| !d.is_empty()) else {
        return e;
    };
    for (k, d) in all.iter().enumerate().skip(1) {
        if d.is_empty() {
            continue;
        }
        if d.len() != first.len() {
            e.push(format!(
                "series[{k}]: has {} items but series[0] has {} (they share the x names)",
                d.len(),
                first.len()
            ));
            continue;
        }
        if let Some((i, (a, b))) = first
            .iter()
            .zip(d.iter())
            .enumerate()
            .find(|(_, (a, b))| a.label != b.label)
        {
            e.push(format!(
                "series[{k}]: the label \"{}\" of item {i} differs from \"{}\" in series[0]",
                b.label, a.label
            ));
        }
        for (i, x) in d.iter().enumerate() {
            if !x.value.is_finite() || x.value < 0.0 {
                e.push(format!(
                    "series[{k}] item {i}({}): value must be a number of at least 0",
                    x.label
                ));
            }
        }
    }
    e
}

/// Points of a line that get value text
pub(crate) enum Labels {
    Last,
    All,
    Pick(Vec<usize>),
}

/// Parses `labels`. When `n` is 0 (not known yet, for example with data_file), the range is not checked.
pub(crate) fn parse_labels(v: &Value, n: usize) -> std::result::Result<Labels, String> {
    match v {
        Value::String(s) if s == "last" => Ok(Labels::Last),
        Value::String(s) if s == "all" => Ok(Labels::All),
        Value::Array(a) => {
            let mut out = Vec::new();
            for (k, x) in a.iter().enumerate() {
                match x.as_u64() {
                    Some(i) if n == 0 || (i as usize) < n => out.push(i as usize),
                    _ => {
                        let range = if n == 0 {
                            String::new()
                        } else {
                            format!(" 0..={}", n - 1)
                        };
                        return Err(format!(
                            "labels[{k}] {x} must be a point number (from 0) in range{range}"
                        ));
                    }
                }
            }
            Ok(Labels::Pick(out))
        }
        other => Err(format!(
            "labels must be \"last\", \"all\" or an array of point numbers (now: {other})"
        )),
    }
}

/// Checks the newer fields (labels, y_min, x_every, zoom, drill) and donut data. When `data` is empty (data_file), checks that need the data are skipped.
/// Shared by validate_body and prepare.
pub(crate) fn highlight_error(b: &Body, data: &[Datum]) -> Option<String> {
    let h = b.highlight.as_ref()?;
    match b.ty.as_str() {
        "gantt" => None,
        "timeline" => (!b.events.is_empty() && !b.events.iter().any(|e| &e.label == h))
            .then(|| format!("no event has the label of highlight \"{h}\"")),
        _ => (!data.is_empty() && !data.iter().any(|d| &d.label == h))
            .then(|| format!("no item has the label of highlight \"{h}\"")),
    }
}

pub(crate) fn check_body(b: &Body, data: &[Datum]) -> Vec<String> {
    let mut e = Vec::new();
    let ty = b.ty.as_str();
    let line_bar = matches!(ty, "line" | "bar");
    let n = data.len();
    if let Some(v) = &b.labels {
        if ty != "line" {
            e.push(format!("labels is only for line (type here: {ty})"));
        } else if let Err(m) = parse_labels(v, n) {
            e.push(m);
        }
    }
    if let Some(v) = &b.y_min {
        match v.as_f64().filter(|y| y.is_finite()) {
            None => e.push(format!("y_min must be a number (now: {v})")),
            Some(_) if !line_bar => {
                e.push(format!("y_min is only for line and bar (type here: {ty})"))
            }
            Some(y) if n > 0 => {
                let max = data
                    .iter()
                    .map(|d| d.value)
                    .fold(f64::NEG_INFINITY, f64::max);
                if y >= max {
                    e.push(format!(
                        "y_min {} must be less than the largest value {}",
                        fmt_num(y),
                        fmt_num(max)
                    ));
                }
            }
            Some(_) => {}
        }
    }
    if let Some(v) = &b.x_every {
        if v.as_u64().is_none_or(|k| k < 1) {
            e.push(format!(
                "x_every must be an integer of at least 1 (now: {v})"
            ));
        } else if !line_bar {
            e.push(format!(
                "x_every is only for line and bar (type here: {ty})"
            ));
        }
    }
    if let Some(z) = &b.zoom {
        if !line_bar {
            e.push(format!("zoom is only for line and bar (type here: {ty})"));
        } else if z.from > z.to {
            e.push(format!(
                "zoom.from {} must be at most zoom.to {}",
                z.from, z.to
            ));
        } else if n > 0 && z.to >= n {
            e.push(format!(
                "zoom.to {} must be in 0..={} (item number, from 0)",
                z.to,
                n - 1
            ));
        }
        if !(z.dur.is_finite() && z.dur > 0.0) {
            e.push(format!("zoom.dur {} must be greater than 0", z.dur));
        }
    }
    if ty == "diverge" {
        if n > DIVERGE_MAX_ROWS {
            e.push(format!(
                "diverge takes up to {DIVERGE_MAX_ROWS} rows (now {n})"
            ));
        }
        if n == 0 && b.data_file.is_none() {
            e.push("diverge data is empty".to_string());
        }
        for (i, d) in data.iter().enumerate() {
            if !d.value.is_finite() {
                e.push(format!("item {i}({}): value must be a number", d.label));
            }
        }
    }
    if let Some(v) = &b.decimals {
        match parse_decimals(v) {
            Some(_) => {
                if !matches!(ty, "diverge" | "table" | "tiles" | "line") {
                    e.push(format!(
                        "decimals is only for diverge, table, tiles and line (type here: {ty})"
                    ));
                }
            }
            None => e.push(format!(
                "decimals must be an integer from 0 to 4 (now: {v})"
            )),
        }
    }
    let change_decs = b
        .change_decimals
        .iter()
        .map(|v| ("change_decimals".to_string(), v))
        .chain(data.iter().enumerate().filter_map(|(i, d)| {
            d.change_decimals
                .as_ref()
                .map(|v| (format!("item {i}({}): change_decimals", d.label), v))
        }));
    for (key, v) in change_decs {
        if parse_decimals(v).is_none() {
            e.push(format!("{key} must be an integer from 0 to 4 (now: {v})"));
        } else if !matches!(ty, "table" | "tiles") {
            e.push(format!(
                "change_decimals is only for table and tiles (type here: {ty})"
            ));
        }
    }
    if let Some(bl) = &b.baseline {
        if ty != "line" {
            e.push(format!("baseline is only for line (type here: {ty})"));
        } else if !bl.value.is_finite() {
            e.push("baseline.value must be a number".to_string());
        } else {
            let floor = b.y_min.as_ref().and_then(Value::as_f64).unwrap_or(0.0);
            if bl.value < floor {
                e.push(format!(
                    "baseline.value {} must be at least y_min (0 when absent) {}",
                    fmt_num(bl.value),
                    fmt_num(floor)
                ));
            }
        }
    }
    if b.color_by_baseline == Some(true) && (ty != "line" || b.baseline.is_none()) {
        e.push(format!(
            "color_by_baseline is only for line with a baseline (type here: {ty})"
        ));
    }
    let table_tiles = matches!(ty, "table" | "tiles");
    if !table_tiles {
        if data
            .iter()
            .any(|d| d.change.is_some() || d.change_unit.is_some())
        {
            e.push(format!(
                "change and change_unit of an item are only for table and tiles (type here: {ty})"
            ));
        }
        if b.change_unit.is_some() {
            e.push(format!(
                "change_unit is only for table and tiles (type here: {ty})"
            ));
        }
        if b.arrows.is_some() {
            e.push(format!(
                "arrows is only for table and tiles (type here: {ty})"
            ));
        }
    }
    if ty == "tiles" {
        if n > TILES_MAX {
            e.push(format!("tiles takes up to {TILES_MAX} entries (now {n})"));
        }
        if n == 0 && b.data_file.is_none() {
            e.push("tiles data is empty".to_string());
        }
    }
    for (key, v) in [("up_color", &b.up_color), ("down_color", &b.down_color)] {
        if let Some(h) = v {
            if !matches!(ty, "diverge" | "table" | "tiles" | "line") {
                e.push(format!(
                    "{key} is only for diverge, table, tiles and line (type here: {ty})"
                ));
            } else if parse_hex(h).is_none() {
                e.push(format!("{key} \"{h}\" must be #RRGGBB"));
            }
        }
    }
    if ty == "donut" && n > 0 {
        let total: f64 = data.iter().map(|d| d.value).sum();
        if (total).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
            e.push(format!(
                "donut value total {} must be greater than 0",
                fmt_num(total)
            ));
        }
        for (i, d) in data.iter().enumerate() {
            for (k, c) in d.children.iter().enumerate() {
                if !c.value.is_finite() || c.value < 0.0 {
                    e.push(format!(
                        "item {i}({}).children[{k}]({}): value must be a number of at least 0",
                        d.label, c.label
                    ));
                }
            }
        }
    }
    if let Some(d) = &b.drill {
        if ty != "donut" {
            e.push(format!("drill is only for donut (type here: {ty})"));
        } else if n > 0 {
            match data.iter().find(|x| x.label == d.slice) {
                None => e.push(format!(
                    "no item has the label of drill.slice \"{}\"",
                    d.slice
                )),
                Some(p) if p.children.is_empty() => {
                    e.push(format!(
                        "the slice drill.slice \"{}\" has no children",
                        d.slice
                    ));
                }
                Some(p) => {
                    if d.steps.len() != p.children.len() {
                        e.push(format!(
                            "drill.steps must have {} entries (as many as the children of slice \"{}\"; now {})",
                            p.children.len(),
                            d.slice,
                            d.steps.len()
                        ));
                    }
                    let sum: f64 = p.children.iter().map(|c| c.value).sum();
                    if sum > p.value + 1e-9 {
                        e.push(format!(
                            "the total value of the children of drill.slice \"{}\", {}, is larger than the slice value {}",
                            d.slice,
                            fmt_num(sum),
                            fmt_num(p.value)
                        ));
                    }
                }
            }
        }
    }
    if let Some(name) = &b.icon {
        if ty != "waffle" {
            e.push(format!("icon is only for waffle (type here: {ty})"));
        } else if icon::Icon::parse(name).is_none() {
            e.push(format!("icon \"{name}\" must be one of {}", icon::NAMES));
        }
    }
    for (i, d) in data.iter().enumerate() {
        if let Some(name) = &d.icon {
            if ty != "waffle" {
                e.push(format!(
                    "item {i}({}): icon is only for waffle (type here: {ty})",
                    d.label
                ));
            } else if icon::Icon::parse(name).is_none() {
                e.push(format!(
                    "item {i}({}): icon \"{name}\" must be one of {}",
                    d.label,
                    icon::NAMES
                ));
            }
        }
    }
    if ty != "gantt" {
        if !b.milestones.is_empty() {
            e.push(format!("milestones is only for gantt (type here: {ty})"));
        }
        if b.today.is_some() {
            e.push(format!("today is only for gantt (type here: {ty})"));
        }
    }
    e.extend(morph::check(b, data));
    if !b.annotations.is_empty() {
        if !line_bar {
            e.push(format!(
                "annotations is only for line and bar (type here: {ty})"
            ));
        } else {
            let labels: Vec<String> = data.iter().map(|d| d.label.clone()).collect();
            if let Err(errs) = annot::parse(&b.annotations, &labels, series_count(b)) {
                e.extend(errs);
            }
        }
    }
    e
}

/// Decimals value: only integers from 0 to 4
pub(crate) fn parse_decimals(v: &Value) -> Option<usize> {
    v.as_u64().filter(|d| *d <= 4).map(|d| d as usize)
}

/// For a gantt body, the body without `data` (the start/end rows) and the list of those rows. Otherwise the body as it is.
pub(crate) fn split_gantt(body: &Value) -> (Value, Option<Value>) {
    let mut v = body.clone();
    if v.get("type").and_then(Value::as_str) == Some("gantt") {
        let rows = v.as_object_mut().and_then(|o| o.remove("data"));
        return (v, rows);
    }
    (v, None)
}

/// Checks the body for each scene kind. An error when `source` is missing or empty. The core fills in the scene number.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "chart" {
        return Vec::new();
    }
    let blank = body
        .get("source")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty());
    if blank {
        return vec![ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg: "a chart needs source (the source of the data)".to_string(),
        }];
    }
    let mut errors = crate::media::validate(body);
    errors.extend(crate::moves::validate(body));
    let extra = crate::extra::Extra::kind(body);
    if let Some(renderer) = extra {
        errors.extend(renderer.validate(body));
    } else if body["type"] == "waffle" {
        errors.extend(crate::shape_extra::validate(body));
    }
    if extra.is_some() || !errors.is_empty() {
        return errors
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.into(),
                msg,
            })
            .collect();
    }
    let (body_v, gantt_rows) = split_gantt(body);
    let Ok(b) = serde_json::from_value::<Body>(body_v) else {
        let mut out = Vec::new();
        if let Some(Err(e)) = body
            .get("series")
            .map(|v| serde_json::from_value::<Vec<SeriesSpec>>(v.clone()))
        {
            out.push(format!("invalid series: {e}"));
        }
        return out
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.to_string(),
                msg,
            })
            .collect();
    };
    let first: &[Datum] = b
        .series
        .as_ref()
        .and_then(|s| s.first())
        .map_or(&b.data, |s| &s.data);
    let mut msgs = check_body(&b, first);
    msgs.extend(highlight_error(&b, first));
    if b.ty == "gantt" {
        if let Err(errs) = gantt::parse(gantt_rows.as_ref(), &b) {
            msgs.extend(errs);
        }
    }
    msgs.extend(series_meta_errors(&b));
    if let Some(series) = &b.series {
        msgs.extend(series_data_errors(
            &series.iter().map(|s| &s.data[..]).collect::<Vec<_>>(),
        ));
    }
    msgs.into_iter()
        .map(|msg| ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect()
}
