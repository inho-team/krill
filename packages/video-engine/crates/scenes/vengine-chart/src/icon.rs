use tiny_skia::{FillRule, LineJoin, Path, PathBuilder, Pixmap, Stroke, Transform};

use crate::paint::{fill_rect, paint, round_rect_path, stroke_rect};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Icon {
    Square,
    Circle,
    Person,
    House,
    Car,
}

pub(crate) const NAMES: &str = "square·circle·person·house·car";

impl Icon {
    pub(crate) fn parse(s: &str) -> Option<Icon> {
        Some(match s {
            "square" => Icon::Square,
            "circle" => Icon::Circle,
            "person" => Icon::Person,
            "house" => Icon::House,
            "car" => Icon::Car,
            _ => return None,
        })
    }
}

/// 둥근 사각형을 경로 묶음에 더한다.
fn push_round_rect(pb: &mut PathBuilder, x: f32, y: f32, w: f32, h: f32, r: f32) {
    if let Some(p) = round_rect_path(x, y, w, h, r) {
        pb.push_path(&p);
    }
}

/// 아이콘 경로와 채우기 규칙(집은 문을 구멍으로 뚫으려고 EvenOdd). 네모는 None(기존 사각형 그리기를 그대로 쓴다).
fn path(icon: Icon, cx: f32, cy: f32, sz: f32) -> Option<(Path, FillRule)> {
    let h = sz / 2.0;
    let mut pb = PathBuilder::new();
    let rule = match icon {
        Icon::Square => return None,
        Icon::Circle => {
            pb.push_circle(cx, cy, h);
            FillRule::Winding
        }
        Icon::Person => {
            pb.push_circle(cx, cy - 0.29 * sz, 0.19 * sz);
            push_round_rect(
                &mut pb,
                cx - 0.32 * sz,
                cy - 0.04 * sz,
                0.64 * sz,
                0.54 * sz,
                0.26 * sz,
            );
            FillRule::Winding
        }
        Icon::House => {
            let (eave, wall) = (cy - 0.06 * sz, 0.36 * sz);
            pb.move_to(cx, cy - h);
            pb.line_to(cx + h, eave);
            pb.line_to(cx + wall, eave);
            pb.line_to(cx + wall, cy + h);
            pb.line_to(cx - wall, cy + h);
            pb.line_to(cx - wall, eave);
            pb.line_to(cx - h, eave);
            pb.close();
            pb.push_rect(tiny_skia::Rect::from_ltrb(
                cx - 0.11 * sz,
                cy + 0.14 * sz,
                cx + 0.11 * sz,
                cy + 0.42 * sz,
            )?);
            FillRule::EvenOdd
        }
        Icon::Car => {
            push_round_rect(&mut pb, cx - h, cy - 0.06 * sz, sz, 0.3 * sz, 0.08 * sz);
            pb.move_to(cx - 0.32 * sz, cy - 0.05 * sz);
            pb.line_to(cx - 0.19 * sz, cy - 0.32 * sz);
            pb.line_to(cx + 0.2 * sz, cy - 0.32 * sz);
            pb.line_to(cx + 0.35 * sz, cy - 0.05 * sz);
            pb.close();
            pb.push_circle(cx - 0.27 * sz, cy + 0.27 * sz, 0.14 * sz);
            pb.push_circle(cx + 0.27 * sz, cy + 0.27 * sz, 0.14 * sz);
            FillRule::Winding
        }
    };
    pb.finish().map(|p| (p, rule))
}

/// 아이콘 하나를 그린다. `empty`면 테두리만(선 두께 `line`).
#[allow(clippy::too_many_arguments)]
pub(crate) fn draw(
    pm: &mut Pixmap,
    icon: Icon,
    cx: f32,
    cy: f32,
    sz: f32,
    c: [u8; 4],
    alpha: f32,
    empty: bool,
    line: f32,
) {
    if sz <= 0.0 {
        return;
    }
    match path(icon, cx, cy, sz) {
        None => {
            if empty {
                stroke_rect(pm, (cx - sz / 2.0, cy - sz / 2.0, sz, sz), line, c, alpha);
            } else {
                fill_rect(pm, cx - sz / 2.0, cy - sz / 2.0, sz, sz, c, alpha);
            }
        }
        Some((p, rule)) => {
            if empty {
                let st = Stroke {
                    width: line,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                pm.stroke_path(&p, &paint(c, alpha), &st, Transform::identity(), None);
            } else {
                pm.fill_path(&p, &paint(c, alpha), rule, Transform::identity(), None);
            }
        }
    }
}
