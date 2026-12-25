//! 장면 JSON의 형식과 입력 검사

use super::*;

/// 노드 최대 수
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

/// 본문 형식·값 검사. 오류는 사람이 읽는 문장 목록.
pub(super) fn check(v: &Value) -> std::result::Result<Body, Vec<String>> {
    let b: Body =
        serde_json::from_value(v.clone()).map_err(|e| vec![format!("본문 형식 오류: {e}")])?;
    let mut out = Vec::new();
    out.extend(vengine_backdrop::validate(v));
    if b.nodes.is_empty() {
        out.push("nodes가 비어 있습니다(노드 1개 이상)".to_string());
    }
    if b.nodes.len() > MAX_NODES {
        out.push(format!(
            "nodes가 {}개입니다. {MAX_NODES}개 이하로 둡니다",
            b.nodes.len()
        ));
    }
    let mut ids: Vec<&str> = Vec::new();
    for (i, n) in b.nodes.iter().enumerate() {
        let place = format!("nodes[{i}]");
        if n.id.trim().is_empty() {
            out.push(format!("{place}.id가 비어 있습니다"));
        } else if ids.contains(&n.id.as_str()) {
            out.push(format!("{place}: 노드 id {}가 겹칩니다", n.id));
        }
        ids.push(&n.id);
        if let Some(ic) = &n.icon {
            if !ICONS.contains(&ic.as_str()) {
                out.push(format!(
                    "{place}.icon \"{ic}\"는 {} 가운데 하나여야 합니다",
                    ICONS.join("|")
                ));
            }
            if n.image.is_some() {
                out.push(format!("{place}: icon과 image 중 하나만 둡니다"));
            }
        }
        if let Some(img) = &n.image {
            if img.trim().is_empty() {
                out.push(format!("{place}.image가 비어 있습니다"));
            }
            if blank(n.rights.as_deref()) {
                out.push(format!("{place}: image에는 rights(사용 근거)가 필요합니다"));
            }
        }
        for (k, v) in [("x", n.x), ("y", n.y)] {
            if let Some(v) = v {
                if !(0.0..=1.0).contains(&v) {
                    out.push(format!("{place}.{k} {v}는 0–1 범위여야 합니다"));
                }
            }
        }
        if n.x.is_some() != n.y.is_some() {
            out.push(format!("{place}: x·y는 함께 줍니다"));
        }
    }
    let manual = b
        .nodes
        .iter()
        .filter(|n| n.x.is_some() && n.y.is_some())
        .count();
    if manual > 0 && manual < b.nodes.len() {
        out.push("x·y는 모든 노드에 주거나(직접 배치) 모두 뺍니다(자동 배치)".to_string());
    }
    if b.bidirectional
        && (b.nodes.len() != 2
            || b.edges.len() != 2
            || b.edges[0].from != b.edges[1].to
            || b.edges[0].to != b.edges[1].from
            || b.edges.iter().any(|e| e.value.is_some()))
    {
        out.push(
            "bidirectional에는 노드 두 개와 방향이 서로 반대인 화살표 두 개가 필요합니다".into(),
        );
    }
    let weighted = b.edges.iter().any(|e| e.value.is_some());
    for (i, e) in b.edges.iter().enumerate() {
        let place = format!("edges[{i}]");
        for (k, id) in [("from", &e.from), ("to", &e.to)] {
            if !ids.contains(&id.as_str()) {
                out.push(format!("{place}.{k}: 노드 id {id}가 nodes에 없습니다"));
            }
        }
        if e.from == e.to {
            out.push(format!("{place}: from과 to가 같습니다"));
        }
        if let Some(s) = &e.style {
            if s != "solid" && s != "dashed" {
                out.push(format!(
                    "{place}.style \"{s}\"는 solid|dashed 가운데 하나여야 합니다"
                ));
            }
        }
        if weighted
            && (!e.value.is_some_and(|v| v.is_finite() && v > 0.0)
                || e.style.as_deref() == Some("dashed"))
        {
            out.push(format!("{place}: 양을 표시하는 모든 간선에는 양수 value가 필요하고 style은 solid여야 합니다"));
        }
        if !(e.dur > 0.0 && e.dur <= 10.0) {
            out.push(format!(
                "{place}.dur {}는 0보다 크고 10 이하여야 합니다",
                e.dur
            ));
        }
    }
    for (i, h) in b.highlight.iter().enumerate() {
        if !ids.contains(&h.id()) {
            out.push(format!(
                "highlight[{i}]: 노드 id {}가 nodes에 없습니다",
                h.id()
            ));
        }
    }
    if out.is_empty() { Ok(b) } else { Err(out) }
}

/// flow 본문 검사(레지스트리 `validate_body` 훅). 장면 번호는 코어가 채운다.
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
