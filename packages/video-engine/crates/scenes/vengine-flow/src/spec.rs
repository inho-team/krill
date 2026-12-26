//! Format of the scene JSON and input checks

use super::*;

/// Maximum number of nodes
const MAX_NODES: usize = 16;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct NodeJson {
    pub(super) id: String,
    #[serde(default)]
    pub(super) label: String,
    #[serde(default)]
    pub(super) icon: Option<String>,
    #[serde(default)]
    pub(super) image: Option<String>,
    #[serde(default)]
    rights: Option<String>,
    #[serde(default)]
    pub(super) x: Option<f32>,
    #[serde(default)]
    pub(super) y: Option<f32>,
    #[serde(default)]
    pub(super) rank: Option<u32>,
    #[serde(default)]
    pub(super) at: Option<TimeRef>,
}

fn default_dur() -> f32 {
    0.6
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct EdgeJson {
    pub(super) from: String,
    pub(super) to: String,
    #[serde(default)]
    pub(super) label: Option<String>,
    #[serde(default)]
    pub(super) style: Option<String>,
    #[serde(default)]
    pub(super) at: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
    #[serde(default)]
    pub(super) value: Option<f64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct HiObj {
    pub(super) id: String,
    #[serde(default)]
    pub(super) at: Option<TimeRef>,
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(super) enum HiJson {
    Id(String),
    Obj(HiObj),
}

impl HiJson {
    pub(super) fn id(&self) -> &str {
        match self {
            HiJson::Id(s) => s,
            HiJson::Obj(o) => &o.id,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct Body {
    pub(super) nodes: Vec<NodeJson>,
    #[serde(default)]
    pub(super) edges: Vec<EdgeJson>,
    #[serde(default)]
    pub(super) highlight: Vec<HiJson>,
    #[serde(default)]
    pub(super) heading: Option<String>,
    #[serde(default)]
    pub(super) bidirectional: bool,
}

fn blank(s: Option<&str>) -> bool {
    s.is_none_or(|x| x.trim().is_empty())
}

/// Checks the format and values of the body. Errors are a list of human-readable messages.
pub(super) fn check(v: &Value) -> std::result::Result<Body, Vec<String>> {
    let b: Body =
        serde_json::from_value(v.clone()).map_err(|e| vec![format!("invalid body: {e}")])?;
    let mut out = Vec::new();
    out.extend(vengine_backdrop::validate(v));
    if b.nodes.is_empty() {
        out.push("nodes is empty (at least 1 node)".to_string());
    }
    if b.nodes.len() > MAX_NODES {
        out.push(format!(
            "nodes has {} entries. Keep it to {MAX_NODES} or fewer",
            b.nodes.len()
        ));
    }
    let mut ids: Vec<&str> = Vec::new();
    for (i, n) in b.nodes.iter().enumerate() {
        let place = format!("nodes[{i}]");
        if n.id.trim().is_empty() {
            out.push(format!("{place}.id is empty"));
        } else if ids.contains(&n.id.as_str()) {
            out.push(format!("{place}: duplicate node id {}", n.id));
        }
        ids.push(&n.id);
        if let Some(ic) = &n.icon {
            if !ICONS.contains(&ic.as_str()) {
                out.push(format!(
                    "{place}.icon \"{ic}\" must be one of {}",
                    ICONS.join("|")
                ));
            }
            if n.image.is_some() {
                out.push(format!("{place}: use only one of icon and image"));
            }
        }
        if let Some(img) = &n.image {
            if img.trim().is_empty() {
                out.push(format!("{place}.image is empty"));
            }
            if blank(n.rights.as_deref()) {
                out.push(format!("{place}: image needs rights (the basis for use)"));
            }
        }
        for (k, v) in [("x", n.x), ("y", n.y)] {
            if let Some(v) = v {
                if !(0.0..=1.0).contains(&v) {
                    out.push(format!("{place}.{k} {v} must be between 0 and 1"));
                }
            }
        }
        if n.x.is_some() != n.y.is_some() {
            out.push(format!("{place}: give x and y together"));
        }
    }
    let manual = b
        .nodes
        .iter()
        .filter(|n| n.x.is_some() && n.y.is_some())
        .count();
    if manual > 0 && manual < b.nodes.len() {
        out.push(
            "give x and y to every node (manual placement) or to none (automatic placement)"
                .to_string(),
        );
    }
    if b.bidirectional
        && (b.nodes.len() != 2
            || b.edges.len() != 2
            || b.edges[0].from != b.edges[1].to
            || b.edges[0].to != b.edges[1].from
            || b.edges.iter().any(|e| e.value.is_some()))
    {
        out.push("bidirectional needs two nodes and two arrows in opposite directions".into());
    }
    let weighted = b.edges.iter().any(|e| e.value.is_some());
    for (i, e) in b.edges.iter().enumerate() {
        let place = format!("edges[{i}]");
        for (k, id) in [("from", &e.from), ("to", &e.to)] {
            if !ids.contains(&id.as_str()) {
                out.push(format!("{place}.{k}: node id {id} is not in nodes"));
            }
        }
        if e.from == e.to {
            out.push(format!("{place}: from and to are the same"));
        }
        if let Some(s) = &e.style {
            if s != "solid" && s != "dashed" {
                out.push(format!("{place}.style \"{s}\" must be one of solid|dashed"));
            }
        }
        if weighted
            && (!e.value.is_some_and(|v| v.is_finite() && v > 0.0)
                || e.style.as_deref() == Some("dashed"))
        {
            out.push(format!("{place}: when edges show amounts, every edge needs a positive value and style must be solid"));
        }
        if !(e.dur > 0.0 && e.dur <= 10.0) {
            out.push(format!(
                "{place}.dur {} must be greater than 0 and at most 10",
                e.dur
            ));
        }
    }
    for (i, h) in b.highlight.iter().enumerate() {
        if !ids.contains(&h.id()) {
            out.push(format!(
                "highlight[{i}]: node id {} is not in nodes",
                h.id()
            ));
        }
    }
    if out.is_empty() { Ok(b) } else { Err(out) }
}

/// Checks a flow body (the registry's `validate_body` hook). The core fills in the scene number.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "flow" {
        return Vec::new();
    }
    match check(body) {
        Ok(_) => Vec::new(),
        Err(e) => e
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.to_string(),
                msg,
            })
            .collect(),
    }
}
