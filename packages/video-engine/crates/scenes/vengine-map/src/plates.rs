use tiny_skia::{
    Color, FillRule, FilterQuality, LineCap, LineJoin, Paint, PathBuilder, Pixmap, PixmapPaint,
    Rect, Stroke, Transform,
};
use vengine_core::Error;

use crate::camera::Cam;
use crate::countries::{Country, WRAPS, country_path};
use crate::shade::{Shade, apply_shade};

/// 판을 그리는 색(불투명 RGBA)
#[derive(Debug, Clone, Copy)]
pub struct MapStyle {
    pub sea: [u8; 4],
    pub land: [u8; 4],
    pub border: [u8; 4],
    pub grid: [u8; 4],
}

/// 강조 층 하나: 이 나라를 `color`로 채운다.
#[derive(Debug, Clone, PartialEq)]
pub struct HighlightPlate {
    pub iso: String,
    pub color: [u8; 4],
}

pub struct Plate {
    pub cam: Cam,
    pub base: Pixmap,
    /// 모든 나라를 어둡게 그린 판(강조가 있을 때만)
    pub dim: Option<Pixmap>,
    /// 나라 하나만 그린 투명 강조 층. `HighlightPlate` 목록과 같은 순서
    pub hl: Vec<Pixmap>,
}

/// 색상 c와 투명도 a로 채우기 페인트를 만든다.
pub fn paint(c: [u8; 4], a: f32) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8(c[0], c[1], c[2], (c[3] as f32 * a.clamp(0.0, 1.0)) as u8);
    p.anti_alias = true;
    p
}

/// 선 굵기 w를 적용한 획 설정을 만든다.
pub fn stroke(w: f32) -> Stroke {
    Stroke {
        width: w,
        line_join: LineJoin::Round,
        line_cap: LineCap::Round,
        ..Default::default()
    }
}

fn scale(c: [u8; 4], k: f32) -> [u8; 4] {
    [
        (c[0] as f32 * k) as u8,
        (c[1] as f32 * k) as u8,
        (c[2] as f32 * k) as u8,
        c[3],
    ]
}

/// 벡터 지도(배경, 경위선, 나라)를 그린다. dim이면 모든 나라를 어둡게 그린다(강조가 있을 때 쓰는 판).
pub fn draw_map(pm: &mut Pixmap, cam: &Cam, countries: &[Country], style: &MapStyle, dim: bool) {
    draw_map_with_land(pm, cam, countries, style, dim, None);
}

fn draw_map_with_land(
    pm: &mut Pixmap,
    cam: &Cam,
    countries: &[Country],
    style: &MapStyle,
    dim: bool,
    land_paint: Option<&Paint<'_>>,
) {
    let id = Transform::identity();
    let s = style.sea;
    pm.fill(Color::from_rgba8(s[0], s[1], s[2], 255));
    let grid = paint(style.grid, 1.0);
    for lon in (-540..=540).step_by(10) {
        let (x, _) = cam.geo(lon as f64, 0.0);
        if (-5.0..cam.w as f32 + 5.0).contains(&x) {
            if let Some(r) = Rect::from_xywh(x, 0.0, 1.0, cam.h as f32) {
                pm.fill_path(
                    &PathBuilder::from_rect(r),
                    &grid,
                    FillRule::Winding,
                    id,
                    None,
                );
            }
        }
    }
    for lat in (-80..=80).step_by(10) {
        let (_, y) = cam.geo(0.0, lat as f64);
        if (-5.0..cam.h as f32 + 5.0).contains(&y) {
            if let Some(r) = Rect::from_xywh(0.0, y, cam.w as f32, 1.0) {
                pm.fill_path(
                    &PathBuilder::from_rect(r),
                    &grid,
                    FillRule::Winding,
                    id,
                    None,
                );
            }
        }
    }
    let fallback = paint(
        if dim {
            scale(style.land, 0.65)
        } else {
            style.land
        },
        1.0,
    );
    let land = land_paint.unwrap_or(&fallback);
    for c in countries {
        for off in WRAPS {
            let Some(p) = country_path(c, cam, off) else {
                continue;
            };
            pm.fill_path(&p, land, FillRule::EvenOdd, id, None);
            pm.stroke_path(&p, &paint(style.border, 1.0), &stroke(1.6), id, None);
        }
    }
}

/// 투명한 판 위에 한 나라의 글로(26/14/6px)와 채움만 그린다. 여러 강조를 겹쳐 붙일 수 있다.
pub fn draw_highlight_layer(pm: &mut Pixmap, cam: &Cam, countries: &[Country], h: &HighlightPlate) {
    let id = Transform::identity();
    let paths: Vec<_> = countries
        .iter()
        .filter(|c| c.iso == h.iso)
        .flat_map(|c| {
            WRAPS
                .iter()
                .filter_map(move |&off| country_path(c, cam, off))
        })
        .collect();
    for p in &paths {
        for (w, a) in [(26.0, 0.06), (14.0, 0.12), (6.0, 0.25)] {
            pm.stroke_path(p, &paint(h.color, a), &stroke(w), id, None);
        }
    }
    for p in &paths {
        pm.fill_path(p, &paint(h.color, 1.0), FillRule::EvenOdd, id, None);
    }
}

/// 카메라 목록(키프레임 카메라를 장면 전체에서 고르게 뽑은 것, 크기 포함)으로 판을 만든다. 줌 단계는 최대 줌에서 절반씩 내려가며 최소 줌 이하가 될 때까지 정한다. 단계마다 그 단계를 쓰는 카메라 화면 범위를 합치고 흔들림 여유 40px을 더한다.
pub fn build_plates(
    countries: &[Country],
    shade: Option<(&Shade, f32)>,
    cams: &[Cam],
    style: &MapStyle,
    hls: &[HighlightPlate],
) -> Result<Vec<Plate>, Error> {
    build_plates_with_latitude(countries, shade, cams, style, hls, None)
}

pub(crate) fn build_plates_with_latitude(
    countries: &[Country],
    shade: Option<(&Shade, f32)>,
    cams: &[Cam],
    style: &MapStyle,
    hls: &[HighlightPlate],
    latitude: Option<(&crate::extras::Scale, &[[u8; 4]])>,
) -> Result<Vec<Plate>, Error> {
    let smax = cams.iter().map(|c| c.s).fold(0.0, f64::max);
    let smin = cams.iter().map(|c| c.s).fold(f64::MAX, f64::min);
    if (smax).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
        return Err(Error::Scene("지도 카메라 줌은 0보다 커야 한다".into()));
    }
    let mut levels = vec![smax];
    while levels[levels.len() - 1] > smin {
        let next = levels[levels.len() - 1] / 2.0;
        levels.push(next);
    }
    let mut rects: Vec<Option<(f64, f64, f64, f64)>> = vec![None; levels.len()];
    for c in cams {
        let k = levels.iter().rposition(|&l| l >= c.s * 0.9999).unwrap_or(0);
        let m = 40.0 / c.s;
        let r = (
            c.cx - c.w / 2.0 / c.s - m,
            c.cy - c.h / 2.0 / c.s - m,
            c.cx + c.w / 2.0 / c.s + m,
            c.cy + c.h / 2.0 / c.s + m,
        );
        rects[k] = Some(match rects[k] {
            None => r,
            Some(o) => (o.0.min(r.0), o.1.min(r.1), o.2.max(r.2), o.3.max(r.3)),
        });
    }
    let jobs: Vec<(f64, (f64, f64, f64, f64))> = levels
        .iter()
        .zip(rects)
        .filter_map(|(&s, r)| r.map(|r| (s, r)))
        .collect();
    std::thread::scope(|sc| {
        let hs: Vec<_> = jobs
            .into_iter()
            .map(|(s, r)| {
                sc.spawn(move || -> Result<Plate, Error> {
                    let cam = Cam {
                        cx: (r.0 + r.2) / 2.0,
                        cy: (r.1 + r.3) / 2.0,
                        s,
                        w: ((r.2 - r.0) * s).ceil(),
                        h: ((r.3 - r.1) * s).ceil(),
                    };
                    let blank = || {
                        Pixmap::new(cam.w as u32, cam.h as u32).ok_or_else(|| {
                            Error::Scene(format!(
                                "지도 판을 만들 수 없다({}x{}): 카메라 이동을 줄여라",
                                cam.w, cam.h
                            ))
                        })
                    };
                    let shaded = |mut pm: Pixmap| {
                        if let Some((sh, k)) = shade {
                            apply_shade(&mut pm, &cam, sh, k);
                        }
                        pm
                    };
                    let latitude_paint =
                        latitude.map(|(scale, colors)| scale.latitude_paint(colors, &cam));
                    let mk = |dim: bool| -> Result<Pixmap, Error> {
                        let mut pm = blank()?;
                        draw_map_with_land(
                            &mut pm,
                            &cam,
                            countries,
                            style,
                            dim,
                            latitude_paint.as_ref(),
                        );
                        Ok(shaded(pm))
                    };
                    let base = mk(false)?;
                    let dim = if hls.is_empty() {
                        None
                    } else {
                        Some(mk(true)?)
                    };
                    let hl = hls
                        .iter()
                        .map(|h| {
                            let mut pm = blank()?;
                            draw_highlight_layer(&mut pm, &cam, countries, h);
                            Ok(shaded(pm))
                        })
                        .collect::<Result<Vec<_>, Error>>()?;
                    eprintln!(
                        "지도 판: 줌 {:.0}, {}x{} × {}장",
                        s,
                        cam.w,
                        cam.h,
                        1 + dim.iter().count() + hl.len()
                    );
                    Ok(Plate { cam, base, dim, hl })
                })
            })
            .collect();
        hs.into_iter()
            .map(|h| {
                h.join()
                    .unwrap_or_else(|_| Err(Error::Scene("지도 판 스레드가 멈췄다".into())))
            })
            .collect()
    })
}

/// 현재 줌 이상인 판 가운데 가장 작은 것을 골라 축소해 붙인다. 어두운 판은 강조 가중치 가운데 가장 큰 값으로 한 번만 섞고, 강조 층은 각자 가중치로 차례로 겹친다. `between`은 기본·어두운 판 뒤, 강조 층 앞에 그릴 층(위성 사진)이다.
pub fn draw_plates(
    pm: &mut Pixmap,
    plates: &[Plate],
    cam: &Cam,
    weights: &[f32],
    between: &dyn Fn(&mut Pixmap),
) {
    let Some(p) = plates
        .iter()
        .filter(|p| p.cam.s >= cam.s * 0.9999)
        .min_by(|a, b| a.cam.s.total_cmp(&b.cam.s))
        .or_else(|| plates.iter().max_by(|a, b| a.cam.s.total_cmp(&b.cam.s)))
    else {
        return;
    };
    let r = cam.s / p.cam.s;
    let tx = cam.w / 2.0 + cam.s * (p.cam.cx - cam.cx) - r * p.cam.w / 2.0;
    let ty = cam.h / 2.0 - cam.s * (p.cam.cy - cam.cy) - r * p.cam.h / 2.0;
    let tf = Transform::from_scale(r as f32, r as f32).post_translate(tx as f32, ty as f32);
    let q = PixmapPaint {
        quality: FilterQuality::Bicubic,
        ..Default::default()
    };
    use vengine_core::draw::draw_pixmap_subpixel as blit;
    blit(pm, p.base.as_ref(), &q, tf);
    let dim_w = weights.iter().copied().fold(0.0f32, f32::max);
    if let (Some(dim), true) = (&p.dim, dim_w > 0.0) {
        blit(
            pm,
            dim.as_ref(),
            &PixmapPaint {
                opacity: dim_w.min(1.0),
                ..q
            },
            tf,
        );
    }
    between(pm);
    for (hl, &w) in p.hl.iter().zip(weights) {
        if w > 0.0 {
            blit(
                pm,
                hl.as_ref(),
                &PixmapPaint {
                    opacity: w.min(1.0),
                    ..q
                },
                tf,
            );
        }
    }
}

/// 화면 좌표 경로 도우미
pub fn polyline(pts: &[(f32, f32)]) -> Option<tiny_skia::Path> {
    let mut pb = PathBuilder::new();
    for (i, &(x, y)) in pts.iter().enumerate() {
        if i == 0 {
            pb.move_to(x, y)
        } else {
            pb.line_to(x, y)
        }
    }
    pb.finish()
}
