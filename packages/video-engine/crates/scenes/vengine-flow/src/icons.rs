//! Built-in icons drawn with lines

use super::*;

/// Icon pieces: fills (ink), holes (filled with the node background color), strokes (ink, width in unit coordinates)
pub(super) enum Piece {
    Fill(tiny_skia::Path),
    Cut(tiny_skia::Path),
    Line(tiny_skia::Path, f32),
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> Option<tiny_skia::Path> {
    tiny_skia::Rect::from_xywh(x, y, w, h).map(PathBuilder::from_rect)
}

fn poly(pts: &[(f32, f32)], close: bool) -> Option<tiny_skia::Path> {
    let mut pb = PathBuilder::new();
    pb.move_to(pts[0].0, pts[0].1);
    for p in &pts[1..] {
        pb.line_to(p.0, p.1);
    }
    if close {
        pb.close();
    }
    pb.finish()
}

fn ellipse(cx: f32, cy: f32, rx: f32, ry: f32) -> Option<tiny_skia::Path> {
    tiny_skia::Rect::from_xywh(cx - rx, cy - ry, 2.0 * rx, 2.0 * ry)
        .and_then(PathBuilder::from_oval)
}

/// Icon pieces in unit coordinates (-1..1, y down)
pub(super) fn icon_pieces(name: &str) -> Vec<Piece> {
    use Piece::*;
    let mut v: Vec<Option<Piece>> = Vec::new();
    match name {
        "person" => {
            v.push(ellipse(0.0, -0.42, 0.32, 0.32).map(Fill));
            let mut pb = PathBuilder::new();
            pb.move_to(-0.72, 0.9);
            pb.line_to(-0.72, 0.42);
            pb.cubic_to(-0.72, 0.1, -0.4, -0.02, 0.0, -0.02);
            pb.cubic_to(0.4, -0.02, 0.72, 0.1, 0.72, 0.42);
            pb.line_to(0.72, 0.9);
            pb.close();
            v.push(pb.finish().map(Fill));
        }
        "building" => {
            v.push(rect(-0.55, -0.88, 1.1, 1.78).map(Fill));
            for row in 0..4 {
                for col in 0..3 {
                    v.push(
                        rect(
                            -0.4 + col as f32 * 0.3,
                            -0.72 + row as f32 * 0.3,
                            0.18,
                            0.18,
                        )
                        .map(Cut),
                    );
                }
            }
            v.push(rect(-0.12, 0.52, 0.24, 0.38).map(Cut));
        }
        "factory" => {
            v.push(
                poly(
                    &[
                        (-0.9, 0.9),
                        (-0.9, -0.15),
                        (-0.45, 0.15),
                        (-0.45, -0.15),
                        (0.0, 0.15),
                        (0.0, -0.15),
                        (0.45, 0.15),
                        (0.45, -0.85),
                        (0.8, -0.85),
                        (0.8, 0.9),
                    ],
                    true,
                )
                .map(Fill),
            );
            for k in 0..3 {
                v.push(rect(-0.75 + k as f32 * 0.42, 0.38, 0.22, 0.22).map(Cut));
            }
        }
        "money" => {
            v.push(rounded_rect(-0.92, -0.55, 1.84, 1.1, 0.12).map(|p| Line(p, 0.13)));
            v.push(ellipse(0.0, 0.0, 0.28, 0.28).map(Fill));
            v.push(ellipse(-0.62, 0.0, 0.08, 0.08).map(Fill));
            v.push(ellipse(0.62, 0.0, 0.08, 0.08).map(Fill));
        }
        "document" => {
            v.push(
                poly(
                    &[
                        (-0.62, -0.9),
                        (0.28, -0.9),
                        (0.62, -0.56),
                        (0.62, 0.9),
                        (-0.62, 0.9),
                    ],
                    true,
                )
                .map(|p| Line(p, 0.12)),
            );
            v.push(
                poly(&[(0.28, -0.9), (0.28, -0.56), (0.62, -0.56)], false).map(|p| Line(p, 0.1)),
            );
            for k in 0..3 {
                let y = -0.2 + k as f32 * 0.32;
                v.push(poly(&[(-0.38, y), (0.38, y)], false).map(|p| Line(p, 0.1)));
            }
        }
        "globe" => {
            v.push(ellipse(0.0, 0.0, 0.86, 0.86).map(|p| Line(p, 0.12)));
            v.push(ellipse(0.0, 0.0, 0.36, 0.86).map(|p| Line(p, 0.09)));
            v.push(poly(&[(-0.86, 0.0), (0.86, 0.0)], false).map(|p| Line(p, 0.09)));
            v.push(poly(&[(-0.72, -0.44), (0.72, -0.44)], false).map(|p| Line(p, 0.08)));
            v.push(poly(&[(-0.72, 0.44), (0.72, 0.44)], false).map(|p| Line(p, 0.08)));
        }
        "ship" => {
            v.push(
                poly(
                    &[(-0.95, 0.2), (0.95, 0.2), (0.62, 0.72), (-0.62, 0.72)],
                    true,
                )
                .map(Fill),
            );
            v.push(rect(-0.5, -0.26, 0.66, 0.46).map(Fill));
            v.push(rect(0.24, -0.66, 0.22, 0.46).map(Fill));
            for k in 0..3 {
                v.push(rect(-0.4 + k as f32 * 0.2, -0.14, 0.1, 0.12).map(Cut));
            }
            let mut pb = PathBuilder::new();
            pb.move_to(-0.9, 0.9);
            pb.quad_to(-0.68, 0.8, -0.45, 0.9);
            pb.quad_to(-0.22, 1.0, 0.0, 0.9);
            pb.quad_to(0.22, 0.8, 0.45, 0.9);
            pb.quad_to(0.68, 1.0, 0.9, 0.9);
            v.push(pb.finish().map(|p| Line(p, 0.07)));
        }
        "oil" => {
            let mut pb = PathBuilder::new();
            pb.move_to(0.0, -0.92);
            pb.cubic_to(0.15, -0.6, 0.66, -0.12, 0.66, 0.3);
            pb.cubic_to(0.66, 0.7, 0.36, 0.95, 0.0, 0.95);
            pb.cubic_to(-0.36, 0.95, -0.66, 0.7, -0.66, 0.3);
            pb.cubic_to(-0.66, -0.12, -0.15, -0.6, 0.0, -0.92);
            pb.close();
            v.push(pb.finish().map(Fill));
            let mut hl = PathBuilder::new();
            hl.move_to(-0.36, 0.3);
            hl.quad_to(-0.36, 0.6, -0.1, 0.7);
            v.push(hl.finish().map(|p| Line(p, 0.0)));
        }
        "chip" => {
            v.push(rounded_rect(-0.52, -0.52, 1.04, 1.04, 0.08).map(Fill));
            v.push(rect(-0.26, -0.26, 0.52, 0.52).map(Cut));
            for k in 0..3 {
                let o = -0.3 + k as f32 * 0.3;
                v.push(poly(&[(o, -0.52), (o, -0.86)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(o, 0.52), (o, 0.86)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(-0.52, o), (-0.86, o)], false).map(|p| Line(p, 0.1)));
                v.push(poly(&[(0.52, o), (0.86, o)], false).map(|p| Line(p, 0.1)));
            }
        }
        "bank" => {
            v.push(poly(&[(-0.92, -0.32), (0.0, -0.9), (0.92, -0.32)], true).map(Fill));
            v.push(rect(-0.92, 0.68, 1.84, 0.22).map(Fill));
            v.push(rect(-0.8, -0.24, 1.6, 0.12).map(Fill));
            for k in 0..4 {
                v.push(rect(-0.7 + k as f32 * 0.44, -0.1, 0.16, 0.74).map(Fill));
            }
        }
        _ => {}
    }
    v.into_iter()
        .flatten()
        .filter(|p| !matches!(p, Line(_, w) if *w <= 0.0))
        .collect()
}
