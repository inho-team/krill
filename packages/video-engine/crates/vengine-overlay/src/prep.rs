use std::sync::Arc;

use tiny_skia::Pixmap;
use vengine_core::draw::{Strokes, arrow_paths, box_path, ellipse_path, with_alpha};
use vengine_core::effects::{ease, prog};
use vengine_core::{Ink, Theme, TimeRef, Timeline};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

use crate::MIN_PX;
use crate::geo::{CAPTION_CLEAR, Geo};
use crate::receipt::Receipt;
use crate::search::Search;
use crate::spec::{AlignJ, Corner, Ease, Fx, KEY_DUR, Position, Spec, TYPE_CPS, em_runs};

/// 기본 등장 시간(초)
pub(crate) const FADE_IN: f32 = 0.4;
/// 선(상자·원·화살표)이 그어지는 기본 시간(초)
const STROKE_DUR: f32 = 0.8;
/// 숫자 세기 기본 시간(초)과 그동안의 등장 페이드
const COUNT_DUR: f32 = 1.0;
const COUNT_FADE: f32 = 0.2;
/// 판(글자 뒤 배경) 불투명도
const PANEL_ALPHA: f32 = 0.88;
/// 콜아웃 판 면: 바탕색에서 잉크색 쪽으로 옮기는 비율과 테두리(차분한 색) 불투명도
/// 이름표·콜아웃·구석 표지의 반투명 어두운 판(모든 테마 공통)과 보조 글자 진하기
const GLASS: [u8; 4] = [14, 18, 30, 190];
const SUB_ALPHA: f32 = 0.78;
/// 판 테두리(기본 글자색) 진하기
const GLASS_EDGE_ALPHA: f32 = 0.22;
/// 9:16 화면 가장자리 항목의 자리
const TALL_LOWER_TOP: f32 = 0.70;
const TALL_TAG_TOP: f32 = 0.08;
const RED: [u8; 4] = [0xD6, 0x34, 0x3C, 255];

pub(crate) enum Piece {
    /// 둥근 사각 판(색 알파 포함)
    Fill {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        color: [u8; 4],
    },
    /// 둥근 사각 테두리
    Edge {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        width: f32,
        color: [u8; 4],
    },
    Text {
        layout: Layout,
        x: f32,
        y: f32,
        align: Align,
        outline: f32,
    },
    /// 등장 효과가 걸린 글자
    FxText(Box<FxText>),
    Stroke(Strokes),
    Pic {
        pm: Pixmap,
        x: f32,
        y: f32,
    },
    /// 움직임 키가 있는 그림
    Moving(Box<MovingPic>),
    Count(Box<Counter>),
    Receipt(Box<Receipt>),
    Search(Box<Search>),
}

pub(crate) struct FxText {
    pub(crate) layout: Layout,
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) align: Align,
    pub(crate) outline: f32,
    pub(crate) kind: FxKind,
}

pub(crate) enum FxKind {
    /// `prefixes[n]`은 앞 n글자(줄바꿈 유지). `at`부터 `cps`로 늘어난다.
    Type {
        at: f32,
        cps: f32,
        prefixes: Vec<Layout>,
    },
    /// `at`부터 `GLITCH_DUR` 동안 빨강·청록 그림자가 흔들린다.
    Glitch { at: f32, red: Layout, cyan: Layout },
}

/// 그림 상태(화면 px): 상자 가운데, 상자 크기, 회전(도), 불투명도
#[derive(Clone, Copy)]
pub(crate) struct PicState {
    pub(crate) cx: f32,
    pub(crate) cy: f32,
    pub(crate) w: f32,
    pub(crate) h: f32,
    pub(crate) rotate: f32,
    pub(crate) opacity: f32,
}

pub(crate) struct PicKey {
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) ease: Ease,
    pub(crate) to: PicState,
}

/// 키 중 가장 큰 상자로 미리 준비한 그림과 시각을 푼 키
pub(crate) struct MovingPic {
    /// 처음 상자에 맞춘 그림을 `prep_scale`배 크게 준비한 것
    pub(crate) pm: Pixmap,
    pub(crate) prep_scale: f32,
    pub(crate) start: PicState,
    pub(crate) keys: Vec<PicKey>,
}

fn bounce(u: f32) -> f32 {
    let (n, d) = (7.5625, 2.75);
    if u < 1.0 / d {
        n * u * u
    } else if u < 2.0 / d {
        let u = u - 1.5 / d;
        n * u * u + 0.75
    } else if u < 2.5 / d {
        let u = u - 2.25 / d;
        n * u * u + 0.9375
    } else {
        let u = u - 2.625 / d;
        n * u * u + 0.984375
    }
}

fn eased(e: Ease, u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    match e {
        Ease::Inout => ease(u),
        Ease::Linear => u,
        Ease::In => u * u,
        Ease::Out => 1.0 - (1.0 - u) * (1.0 - u),
        Ease::Bounce => bounce(u),
    }
}

impl MovingPic {
    /// 시각 `t`의 상태. 각 키는 그 시각의 현재 상태에서 출발한다(앞 이동이 덜 끝나도 튀지 않는다).
    pub(crate) fn state(&self, t: f32) -> PicState {
        let eval = |seg: &Option<(PicState, usize)>, t: f32| match seg {
            None => self.start,
            Some((from, i)) => {
                let k = &self.keys[*i];
                let u = eased(k.ease, prog(t, k.at, k.at + k.dur));
                let l = |a: f32, b: f32| a + (b - a) * u;
                PicState {
                    cx: l(from.cx, k.to.cx),
                    cy: l(from.cy, k.to.cy),
                    w: l(from.w, k.to.w),
                    h: l(from.h, k.to.h),
                    rotate: l(from.rotate, k.to.rotate),
                    opacity: l(from.opacity, k.to.opacity),
                }
            }
        };
        let mut cur: Option<(PicState, usize)> = None;
        for (i, k) in self.keys.iter().enumerate() {
            if t < k.at {
                break;
            }
            cur = Some((eval(&cur, k.at), i));
        }
        eval(&cur, t)
    }
}

pub(crate) struct Counter {
    pub(crate) roll: bool,
    pub(crate) from: f64,
    pub(crate) to: f64,
    pub(crate) decimals: u32,
    pub(crate) prefix: String,
    pub(crate) unit: String,
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) px: f32,
    pub(crate) color: [u8; 4],
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) align: Align,
    pub(crate) panel: Option<[u8; 4]>,
}

pub(crate) struct Item {
    pub(crate) follow_camera: bool,
    pub(crate) at: f32,
    pub(crate) fade_in: f32,
    pub(crate) until: Option<f32>,
    pub(crate) pieces: Vec<Piece>,
}

pub(crate) struct Ready {
    pub(crate) te: Arc<TextEngine>,
    pub(crate) items: Vec<Item>,
    pub(crate) credit: Option<Layout>,
}

pub(crate) fn ink_color(theme: &Theme, ink: Ink) -> [u8; 4] {
    match ink {
        Ink::W => theme.color.ink,
        Ink::Y => theme.color.accent,
        Ink::R => RED,
        Ink::G => theme.color.muted,
    }
}

/// 32비트 정수 섞기(글리치 흔들림 무늬)
pub(crate) fn mix32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7FEB_352D);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846C_A68B);
    x ^ (x >> 16)
}

pub(crate) fn align_of(a: AlignJ) -> Align {
    match a {
        AlignJ::Left => Align::Left,
        AlignJ::Center => Align::Center,
        AlignJ::Right => Align::Right,
    }
}

/// 정렬 기준 x에서 글자 상자 왼쪽 끝
pub(crate) fn left_of(x: f32, w: f32, a: Align) -> f32 {
    match a {
        Align::Left => x,
        Align::Center => x - w / 2.0,
        Align::Right => x - w,
    }
}

/// 사진·영상 위 글자 외곽선 두께(px)
pub(crate) fn outline_for(px: f32) -> f32 {
    (px / 64.0 * 3.0).clamp(2.0, 4.0)
}

pub(crate) struct Prep<'a> {
    pub(crate) te: &'a TextEngine,
    pub(crate) theme: &'a Theme,
    pub(crate) g: Geo,
    pub(crate) dir: &'a std::path::Path,
    pub(crate) tl: &'a Timeline,
    /// 장면 끝(초). 장면에 달린 층만 안다.
    pub(crate) scene_end: Option<f32>,
}

impl Prep<'_> {
    pub(crate) fn layout(
        &self,
        text: &str,
        px: f32,
        weight: Weight,
        color: [u8; 4],
        max_w: f32,
    ) -> Layout {
        self.te.layout(
            &[Run {
                text: text.to_string(),
                color,
            }],
            px,
            weight,
            max_w.max(px * 2.0),
        )
    }

    pub(crate) fn panel_color(&self) -> [u8; 4] {
        with_alpha(self.theme.color.bg, PANEL_ALPHA)
    }

    /// 판 왼쪽 가장자리의 가는 강조색 막대(위아래 모서리 둥근 곳을 피해 안쪽으로 줄인다)
    pub(crate) fn side_bar(
        &self,
        x: f32,
        y: f32,
        h: f32,
        w: f32,
        inset: f32,
        out: &mut Vec<Piece>,
    ) {
        out.push(Piece::Fill {
            x,
            y: y + inset,
            w,
            h: (h - 2.0 * inset).max(w),
            r: 0.0,
            color: self.theme.color.accent,
        });
    }

    /// 보조 글자색(이름표 직함·콜아웃 설명): 기본 글자색을 조금 옅게
    pub(crate) fn sub_color(&self) -> [u8; 4] {
        with_alpha(self.theme.color.ink, SUB_ALPHA)
    }

    /// 정렬 기준 x에서 쓸 수 있는 최대 폭(가상 캔버스 안, 가장자리 4% 여백)
    pub(crate) fn max_w(&self, x: f32, a: Align) -> f32 {
        let g = self.g;
        let (l, r) = (g.ox + 0.04 * g.vw, g.ox + 0.96 * g.vw);
        match a {
            Align::Left => r - x,
            Align::Right => x - l,
            Align::Center => 2.0 * (x - l).min(r - x),
        }
    }

    /// 여러 글자 덩어리를 세로로 쌓은 조각들. 판이 있으면 그 뒤에 판을 깐다.
    pub(crate) fn stack(
        &self,
        layouts: Vec<Layout>,
        (x, y): (f32, f32),
        align: Align,
        gap: f32,
        panel: bool,
        out: &mut Vec<Piece>,
    ) {
        let lead = layouts
            .first()
            .map_or(MIN_PX, |l| l.height / l.lines.max(1) as f32 / 1.3);
        let wmax = layouts.iter().map(|l| l.width).fold(0.0, f32::max);
        let total: f32 = layouts.iter().map(|l| l.height).sum::<f32>()
            + gap * layouts.len().saturating_sub(1) as f32;
        if panel {
            let pad = lead * 0.35;
            out.push(Piece::Fill {
                x: left_of(x, wmax, align) - pad,
                y: y - pad,
                w: wmax + 2.0 * pad,
                h: total + 2.0 * pad,
                r: lead * 0.2,
                color: self.panel_color(),
            });
        }
        let outline = if panel { 0.0 } else { outline_for(lead) };
        let mut cy = y;
        for l in layouts {
            let h = l.height;
            out.push(Piece::Text {
                layout: l,
                x,
                y: cy,
                align,
                outline,
            });
            cy += h + gap;
        }
    }

    /// `stack`이 만든 글자 조각을 효과 조각으로 바꾸고 항목의 등장 페이드 길이를 돌려준다.
    /// 타자는 줄(조각)마다 이어서 찍는다. 첫 조각의 굵기는 `first`, 나머지는 `rest`(slate 첫 줄이 더 굵다).
    pub(crate) fn apply_fx(
        &self,
        p: &mut [Piece],
        fx: Fx,
        cps: Option<f32>,
        at: f32,
        first: Weight,
        rest: Weight,
    ) -> f32 {
        let cps = cps.unwrap_or(TYPE_CPS);
        let mut start = at;
        let mut n = 0;
        for piece in p.iter_mut() {
            let Piece::Text {
                layout,
                x,
                y,
                align,
                outline,
            } = piece
            else {
                continue;
            };
            let weight = if n == 0 { first } else { rest };
            n += 1;
            let px = layout.px();
            let color = layout.first_color().unwrap_or(self.theme.color.ink);
            let kind = match fx {
                Fx::Type => {
                    let chars: Vec<char> = layout.text().chars().collect();
                    let prefixes = (0..=chars.len())
                        .map(|k| {
                            let t: String = chars[..k].iter().collect();
                            self.te.layout(&[Run { text: t, color }], px, weight, 1.0e6)
                        })
                        .collect::<Vec<_>>();
                    let typed = chars.iter().filter(|c| **c != '\n').count() as f32;
                    let k = FxKind::Type {
                        at: start,
                        cps,
                        prefixes,
                    };
                    start += typed / cps;
                    k
                }
                Fx::Glitch => {
                    let red = self.te.layout(
                        &[Run {
                            text: layout.text().to_string(),
                            color: [255, 42, 74, 255],
                        }],
                        px,
                        weight,
                        1.0e6,
                    );
                    let cyan = self.te.layout(
                        &[Run {
                            text: layout.text().to_string(),
                            color: [34, 230, 255, 255],
                        }],
                        px,
                        weight,
                        1.0e6,
                    );
                    FxKind::Glitch { at, red, cyan }
                }
            };
            let full = self.te.layout(
                &[Run {
                    text: layout.text().to_string(),
                    color,
                }],
                px,
                weight,
                1.0e6,
            );
            *piece = Piece::FxText(Box::new(FxText {
                layout: full,
                x: *x,
                y: *y,
                align: *align,
                outline: *outline,
                kind,
            }));
        }
        match fx {
            Fx::Type => 0.12,
            Fx::Glitch => 0.0,
        }
    }

    pub(crate) fn build(
        &self,
        spec: &Spec,
        at: f32,
    ) -> std::result::Result<(f32, Vec<Piece>), String> {
        let g = self.g;
        let th = self.theme;
        let mut p = Vec::new();
        let fade = |d: Option<f32>| d.unwrap_or(FADE_IN);
        let fade_in = match spec {
            Spec::Text(s) => {
                let (x, y) = g.pt(s.x, s.y);
                let a = align_of(s.align);
                let l = self.layout(
                    &s.text,
                    g.vpx(s.px),
                    Weight::Bold,
                    ink_color(th, s.ink),
                    self.max_w(x, a),
                );
                self.stack(vec![l], (x, y), a, 0.0, s.panel, &mut p);
                match s.fx {
                    Some(fx) => self.apply_fx(&mut p, fx, s.cps, at, Weight::Bold, Weight::Bold),
                    None => fade(s.dur),
                }
            }
            Spec::Slate(s) => {
                let (x, y) = g.pt(s.x, s.y);
                let a = align_of(s.align);
                let color = ink_color(th, s.ink);
                let mw = self.max_w(x, a);
                let first = g.vpx(s.px);
                let rest = g.vpx((s.px * 0.66).max(MIN_PX));
                let ls: Vec<Layout> = s
                    .lines
                    .iter()
                    .enumerate()
                    .map(|(i, t)| {
                        if i == 0 {
                            self.layout(t, first, Weight::ExtraBold, color, mw)
                        } else {
                            self.layout(t, rest, Weight::Bold, color, mw)
                        }
                    })
                    .collect();
                self.stack(ls, (x, y), a, first * 0.12, s.panel, &mut p);
                match s.fx {
                    Some(fx) => {
                        self.apply_fx(&mut p, fx, s.cps, at, Weight::ExtraBold, Weight::Bold)
                    }
                    None => s.dur.unwrap_or(0.6),
                }
            }
            Spec::Callout(s) => {
                let (x, y) = g.pt(s.x, s.y);
                let bw = s.w * g.vw;
                let (pad, bar) = (g.vlen(32.0).max(14.0), g.vlen(6.0).max(3.0));
                let inner = bw - 2.0 * pad - bar;
                let runs = em_runs(
                    &s.title,
                    &s.em.list(),
                    ink_color(th, s.ink),
                    th.color.accent,
                );
                let title = self.te.layout(
                    &runs,
                    g.vpx(s.px),
                    Weight::Bold,
                    inner.max(g.vpx(s.px) * 2.0),
                );
                let sub = s.sub.as_deref().filter(|t| !t.trim().is_empty()).map(|t| {
                    self.layout(t, g.vpx(s.sub_px), Weight::Medium, self.sub_color(), inner)
                });
                let gap = g.vlen(14.0);
                let bh = pad + title.height + sub.as_ref().map_or(0.0, |l| gap + l.height) + pad;
                let r = g.vlen(12.0);
                p.push(Piece::Fill {
                    x,
                    y,
                    w: bw,
                    h: bh,
                    r,
                    color: GLASS,
                });
                p.push(Piece::Edge {
                    x,
                    y,
                    w: bw,
                    h: bh,
                    r,
                    width: g.vlen(2.0).max(1.5),
                    color: with_alpha(th.color.ink, GLASS_EDGE_ALPHA),
                });
                self.side_bar(x, y, bh, bar, g.vlen(14.0), &mut p);
                let tx = x + bar + pad;
                let sub_y = y + pad + title.height + gap;
                p.push(Piece::Text {
                    layout: title,
                    x: tx,
                    y: y + pad,
                    align: Align::Left,
                    outline: 0.0,
                });
                if let Some(l) = sub {
                    p.push(Piece::Text {
                        layout: l,
                        x: tx,
                        y: sub_y,
                        align: Align::Left,
                        outline: 0.0,
                    });
                }
                fade(s.dur)
            }
            Spec::LowerThird(s) => {
                let sc = g.s;
                let (pad, bar, gap) = (30.0 * sc, 6.0 * sc, 8.0 * sc);
                let mw = if g.tall {
                    g.w - 2.0 * 80.0 * sc
                } else {
                    g.w * 0.5
                } - 2.0 * pad
                    - bar;
                let name = self.layout(&s.name, 56.0 * sc, Weight::Bold, th.color.ink, mw);
                let role = s
                    .role
                    .as_deref()
                    .filter(|t| !t.trim().is_empty())
                    .map(|t| self.layout(t, 36.0 * sc, Weight::Medium, self.sub_color(), mw));
                let bw = name.width.max(role.as_ref().map_or(0.0, |l| l.width)) + 2.0 * pad + bar;
                let bh = pad + name.height + role.as_ref().map_or(0.0, |l| gap + l.height) + pad;
                let x0 = if g.tall { 80.0 * sc } else { g.side_margin() };
                let y0 = if g.tall {
                    g.h * TALL_LOWER_TOP
                } else {
                    g.h - CAPTION_CLEAR * sc - bh
                };
                p.push(Piece::Fill {
                    x: x0,
                    y: y0,
                    w: bw,
                    h: bh,
                    r: 12.0 * sc,
                    color: GLASS,
                });
                self.side_bar(x0, y0, bh, bar, 14.0 * sc, &mut p);
                let tx = x0 + bar + pad;
                let ry = y0 + pad + name.height + gap;
                p.push(Piece::Text {
                    layout: name,
                    x: tx,
                    y: y0 + pad,
                    align: Align::Left,
                    outline: 0.0,
                });
                if let Some(l) = role {
                    p.push(Piece::Text {
                        layout: l,
                        x: tx,
                        y: ry,
                        align: Align::Left,
                        outline: 0.0,
                    });
                }
                fade(s.dur)
            }
            Spec::Tag(s) => {
                let sc = g.s;
                let runs = tag_runs(&s.text, th.color.ink, th.color.accent);
                let l = self.te.layout(
                    &runs,
                    32.0 * sc,
                    Weight::SemiBold,
                    (g.w * 0.4).max(64.0 * sc),
                );
                let (px_, py_) = (22.0 * sc, 10.0 * sc);
                let (bw, bh) = (l.width + 2.0 * px_, l.height + 2.0 * py_);
                let m = g.side_margin();
                let right = matches!(s.corner, Corner::Tr | Corner::Br);
                let x0 = if right { g.w - m - bw } else { m };
                let y0 = match (s.corner, g.tall) {
                    (Corner::Tl | Corner::Tr, true) => g.h * TALL_TAG_TOP,
                    (Corner::Tr, false) => 100.0 * sc,
                    (Corner::Tl, false) => 48.0 * sc,
                    (Corner::Bl | Corner::Br, _) => g.bottom_edge() - bh,
                };
                let r = if l.lines <= 1 { bh / 2.0 } else { 12.0 * sc };
                p.push(Piece::Fill {
                    x: x0,
                    y: y0,
                    w: bw,
                    h: bh,
                    r,
                    color: GLASS,
                });
                p.push(Piece::Text {
                    layout: l,
                    x: x0 + px_,
                    y: y0 + py_,
                    align: Align::Left,
                    outline: 0.0,
                });
                s.dur.unwrap_or(0.3)
            }
            Spec::Band(s) => {
                let sc = g.s;
                let m = if g.tall { 80.0 * sc } else { 120.0 * sc };
                let l = self.layout(
                    &s.text,
                    s.px * sc,
                    Weight::ExtraBold,
                    ink_color(th, s.ink),
                    g.w - 2.0 * m,
                );
                let (outer, inner) = if g.tall {
                    (40.0 * sc, 24.0 * sc)
                } else {
                    (28.0 * sc, 28.0 * sc)
                };
                let line = 6.0 * sc;
                let ch = l.height;
                let (y0, bh, ty, ly) = match (s.position, g.tall) {
                    (Position::Top, _) => {
                        (0.0, outer + ch + inner, outer, outer + ch + inner - line)
                    }
                    (Position::Bottom, true) => (
                        g.h - (inner + ch + outer),
                        inner + ch + outer,
                        g.h - (ch + outer),
                        g.h - (inner + ch + outer),
                    ),
                    (Position::Bottom, false) => {
                        let bh = 2.0 * inner + ch;
                        let y0 = g.bottom_edge() - bh;
                        (y0, bh, y0 + inner, y0)
                    }
                };
                p.push(Piece::Fill {
                    x: 0.0,
                    y: y0,
                    w: g.w,
                    h: bh,
                    r: 0.0,
                    color: with_alpha(th.color.bg, 0.94),
                });
                p.push(Piece::Fill {
                    x: 0.0,
                    y: ly,
                    w: g.w,
                    h: line,
                    r: 0.0,
                    color: th.color.accent,
                });
                p.push(Piece::Text {
                    layout: l,
                    x: g.w / 2.0,
                    y: ty,
                    align: Align::Center,
                    outline: 0.0,
                });
                fade(s.dur)
            }
            Spec::Box(s) | Spec::Circle(s) | Spec::Strike(s) | Spec::Cross(s) => {
                let (x, y) = g.pt(s.x, s.y);
                let (w, h) = (s.w * g.vw, s.h * g.vh);
                use vengine_core::draw::Correction;
                let paths = match spec {
                    Spec::Strike(_) => Correction::Strike.paths([x, y, w, h]),
                    Spec::Cross(_) => Correction::Cross.paths([x, y, w, h]),
                    Spec::Box(_) => vec![box_path(x, y, w, h)],
                    _ => vec![ellipse_path(x, y, w, h)],
                };
                p.push(Piece::Stroke(Strokes::new(
                    paths,
                    ink_color(th, s.ink),
                    g.vlen(7.0).max(3.0),
                    at,
                    s.dur.unwrap_or(STROKE_DUR),
                )));
                0.0
            }
            Spec::Arrow(s) => {
                let (a, b) = (g.pt(s.from[0], s.from[1]), g.pt(s.to[0], s.to[1]));
                p.push(Piece::Stroke(Strokes::new(
                    arrow_paths(a, b, g.vlen(34.0).max(14.0)),
                    ink_color(th, s.ink),
                    g.vlen(7.0).max(3.0),
                    at,
                    s.dur.unwrap_or(STROKE_DUR),
                )));
                0.0
            }
            Spec::Image(s) => {
                let (x, y) = g.pt(s.x, s.y);
                let (bw, bh) = (s.w * g.vw, s.h * g.vh);
                let path = self.dir.join(&s.file);
                if !path.is_file() {
                    return Err(format!("file 그림이 없다: {}", path.display()));
                }
                let keys: Vec<_> = s
                    .keys
                    .iter()
                    .enumerate()
                    .filter(|(_, k)| k.applies(g.tall))
                    .collect();
                if keys.is_empty() {
                    let pm = vengine_image::load_fitted(
                        &path,
                        bw.round().max(1.0) as u32,
                        bh.round().max(1.0) as u32,
                        vengine_image::Fit::Contain,
                    )?;
                    let (px_, py_) = (
                        x + (bw - pm.width() as f32) / 2.0,
                        y + (bh - pm.height() as f32) / 2.0,
                    );
                    p.push(Piece::Pic {
                        pm,
                        x: px_.round(),
                        y: py_.round(),
                    });
                } else {
                    let start = PicState {
                        cx: x + bw / 2.0,
                        cy: y + bh / 2.0,
                        w: bw,
                        h: bh,
                        rotate: 0.0,
                        opacity: 1.0,
                    };
                    let mut cur = start;
                    let mut rk: Vec<PicKey> = Vec::new();
                    for (i, k) in keys {
                        let kat = self.tl.resolve(&k.at);
                        if let Some(end) = self.scene_end.filter(|e| kat > e + 1e-3) {
                            return Err(format!(
                                "keys[{i}]: 장면 끝({end:.2}초) 뒤의 키({kat:.2}초)"
                            ));
                        }
                        if let Some(prev) = rk.last().filter(|pk| kat < pk.at) {
                            return Err(format!(
                                "keys[{i}]: at({kat:.2}초)이 앞 키({:.2}초)보다 이릅니다(키는 시각 순서로)",
                                prev.at
                            ));
                        }
                        let (kx, ky) = g.pt(
                            k.x.unwrap_or((cur.cx - cur.w / 2.0 - g.ox) / g.vw),
                            k.y.unwrap_or((cur.cy - cur.h / 2.0 - g.oy) / g.vh),
                        );
                        let (kw, kh) = (
                            k.w.map_or(cur.w, |w| w * g.vw),
                            k.h.map_or(cur.h, |h| h * g.vh),
                        );
                        cur = PicState {
                            cx: kx + kw / 2.0,
                            cy: ky + kh / 2.0,
                            w: kw,
                            h: kh,
                            rotate: k.rotate.unwrap_or(cur.rotate),
                            opacity: k.opacity.unwrap_or(cur.opacity),
                        };
                        rk.push(PicKey {
                            at: kat,
                            dur: k.dur.unwrap_or(KEY_DUR),
                            ease: k.ease.unwrap_or_default(),
                            to: cur,
                        });
                    }
                    let m = rk
                        .iter()
                        .map(|k| (k.to.w / start.w).max(k.to.h / start.h))
                        .fold(1.0, f32::max)
                        .min(4096.0 / bw.max(bh).max(1.0))
                        .max(1.0);
                    let pm = vengine_image::load_fitted(
                        &path,
                        (bw * m).round().max(1.0) as u32,
                        (bh * m).round().max(1.0) as u32,
                        vengine_image::Fit::Contain,
                    )?;
                    p.push(Piece::Moving(Box::new(MovingPic {
                        pm,
                        prep_scale: m,
                        start,
                        keys: rk,
                    })));
                }
                fade(s.dur)
            }
            Spec::Count(s) => {
                let (x, y) = g.pt(s.x, s.y);
                p.push(Piece::Count(Box::new(Counter {
                    roll: s.style == crate::spec::CountStyle::Roll,
                    from: s.from,
                    to: s.to,
                    decimals: s.decimals,
                    prefix: s.prefix.clone(),
                    unit: s.unit.clone(),
                    at,
                    dur: s.dur.unwrap_or(COUNT_DUR),
                    px: g.vpx(s.px),
                    color: ink_color(th, s.ink),
                    x,
                    y,
                    align: align_of(s.align),
                    panel: s.panel.then(|| self.panel_color()),
                })));
                COUNT_FADE
            }
            Spec::Receipt(s) => {
                p.push(Piece::Receipt(Box::new(Receipt::new(self, s, at)?)));
                fade(s.dur)
            }
            Spec::Search(s) => {
                p.push(Piece::Search(Box::new(Search::new(self, s, at)?)));
                fade(s.dur)
            }
        };
        Ok((fade_in, p))
    }
}

/// 구석 표지 글자 조각: 첫 어절이 원 숫자(①–⑳, ❶–❿ 등)이거나 숫자로 시작하면 그 어절만 강조색
pub(crate) fn tag_runs(text: &str, ink: [u8; 4], accent: [u8; 4]) -> Vec<Run> {
    let first = text.split(' ').next().unwrap_or("");
    let numbered = first.chars().next().is_some_and(|c| {
        c.is_ascii_digit()
            || ('\u{2460}'..='\u{24FF}').contains(&c)
            || ('\u{2776}'..='\u{2793}').contains(&c)
    });
    if numbered && first.len() < text.len() && first.chars().count() <= 4 {
        vec![
            Run {
                text: first.to_string(),
                color: accent,
            },
            Run {
                text: text[first.len()..].to_string(),
                color: ink,
            },
        ]
    } else {
        vec![Run {
            text: text.to_string(),
            color: ink,
        }]
    }
}

pub(crate) fn resolve(
    tl: &Timeline,
    at: &TimeRef,
    until: Option<&TimeRef>,
) -> std::result::Result<(f32, Option<f32>), String> {
    let a = tl.resolve(at);
    let u = until.map(|u| tl.resolve(u));
    match u {
        Some(u) if u <= a => Err(format!("until({u:.2}초)은 at({a:.2}초)보다 늦어야 한다")),
        _ => Ok((a, u)),
    }
}
