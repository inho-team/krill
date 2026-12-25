use crate::audit::MapFinding;
use crate::body::{Body, HighlightJson, Projection};
use crate::camera::{CamKey, interpolate};
use vengine_core::Timeline;

fn close(b: &Body, size: (u32, u32), zoom: f64) -> bool {
    b.projection != Projection::Globe
        && b.imagery.is_none()
        && zoom >= f64::from(size.0.min(size.1)) * 3.4
}

pub(crate) fn expand(
    b: &Body,
    keys: Vec<CamKey>,
    size: (u32, u32),
    span: (f32, f32),
) -> Vec<CamKey> {
    let [target] = keys.as_slice() else {
        return keys;
    };
    let (start, end) = span;
    let duration = end - start;
    if !b.overview || duration < 4. || !close(b, size, target.zoom) {
        return keys;
    }
    let wide = CamKey {
        t: start,
        zoom: f64::from(size.0.min(size.1)) * 1.03,
        ease: false,
        ..*target
    };
    let hold = (duration * 0.23).min(2.4);
    let travel = (duration * 0.35).min(3.1);
    vec![
        wide,
        CamKey {
            t: start + hold,
            ..wide
        },
        CamKey {
            t: start + hold + travel,
            ease: true,
            ..*target
        },
    ]
}

pub(crate) fn fills(b: &Body) -> Vec<HighlightJson> {
    b.labels
        .iter()
        .filter(|l| l.territory != Some(false))
        .filter_map(|l| {
            let iso = l.iso.as_ref()?;
            if b.highlight.iter().any(|h| &h.iso == iso) {
                return None;
            }
            Some(HighlightJson {
                value: None,
                iso: iso.clone(),
                at: l.at.clone(),
                until: None,
                color: None,
            })
        })
        .collect()
}

pub(crate) fn audit(
    b: &Body,
    tl: &Timeline,
    keys: &[CamKey],
    size: (u32, u32),
    span: (f32, f32),
    out: &mut Vec<MapFinding>,
) {
    let (start, end) = span;
    let target = interpolate(keys, end).s;
    if end - start >= 4. && close(b, size, target) {
        let scale = |t| interpolate(keys, t).s;
        let initial = scale(start);
        if initial > target * 0.6 || initial > f64::from(size.0.min(size.1)) * 1.8 {
            out.push(MapFinding{code:"overview_missing", t:start,message:"근접 지도 전에 주변 지형을 넓게 보여 주세요. 고정 키 하나라면 overview를 켜세요.".into()});
        } else if scale(start + 0.8) > initial * 1.05
            || scale(end - 1.2) < target * 0.95
            || keys.windows(2).any(|p| {
                p[1].t >= start
                    && p[0].t < end
                    && p[1].zoom > p[0].zoom * 1.5
                    && p[1].t - p[0].t < 1.0
            })
        {
            out.push(MapFinding {
                code: "overview_timing",
                t: start,
                message: "광역 지도와 확대 후의 위치를 읽을 시간을 확보하고 확대 속도를 낮추세요."
                    .into(),
            });
        }
    }
    if target > interpolate(keys, start).s * 1.05 {
        for h in &b.highlight {
            let Some(until) = &h.until else { continue };
            let exit = tl.resolve(until);
            if exit <= start || exit >= end || tl.resolve(&h.at) >= exit {
                continue;
            }
            let continued = b.highlight.iter().any(|next| {
                next.iso == h.iso
                    && tl.resolve(&next.at) <= exit
                    && next.until.as_ref().is_none_or(|u| tl.resolve(u) > exit)
            });
            if !continued {
                out.push(MapFinding {
                    code: "territory_ends_early",
                    t: exit,
                    message: format!("{} 영토가 확대 장면 도중 사라집니다. 장면 끝까지 유지하려면 highlight.until을 제거하세요.", h.iso),
                });
            }
        }
    }
    let automatic = fills(b);
    for l in &b.labels {
        let Some(iso) = l.iso.as_ref() else { continue };
        if l.territory == Some(false) {
            continue;
        }
        let from = start.max(tl.resolve(&l.at));
        let to = end.min(l.until.as_ref().map_or(end, |u| tl.resolve(u)));
        let visible = b.highlight.iter().chain(&automatic).any(|h| {
            &h.iso == iso
                && to.min(h.until.as_ref().map_or(end, |u| tl.resolve(u)))
                    - from.max(tl.resolve(&h.at))
                    >= 0.8
        });
        if !visible {
            out.push(MapFinding {
                code: "territory_missing",
                t: from,
                message: format!(
                    "{}({iso})의 라벨과 영토가 함께 보이는 시간이 0.8초 미만입니다.",
                    l.text
                ),
            });
        }
    }
}

/// Screen catalog constraints count the same country layers the renderer creates.
/// Do not mutate the authored JSON or its hash.
pub fn catalog_episode(ep: &vengine_core::Episode) -> std::borrow::Cow<'_, vengine_core::Episode> {
    let mut view = std::borrow::Cow::Borrowed(ep);
    for (i, scene) in ep
        .scenes
        .iter()
        .enumerate()
        .filter(|(_, s)| s.kind == "map")
    {
        let Ok(b) = serde_json::from_value::<Body>(scene.body.clone()) else {
            continue;
        };
        for fill in fills(&b) {
            let body = &mut view.to_mut().scenes[i].body;
            if body.get("highlight").is_none() {
                body["highlight"] = serde_json::json!([]);
            }
            if let Some(highlights) = body["highlight"].as_array_mut() {
                highlights
                    .push(serde_json::json!({"iso":fill.iso,"at":fill.at,"until":fill.until}));
            }
        }
    }
    view
}
