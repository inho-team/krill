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
            out.push(MapFinding{code:"overview_missing", t:start,message:"Show the surrounding terrain widely before a close map. With a single fixed key, turn on overview.".into()});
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
                message: "Leave time to read the wide map and the position after the zoom, and slow the zoom down."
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
                    message: format!("The territory of {} disappears in the middle of the zoomed scene. Remove highlight.until to keep it until the scene ends.", h.iso),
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
                    "The label and territory of {}({iso}) are shown together for less than 0.8 seconds.",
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
