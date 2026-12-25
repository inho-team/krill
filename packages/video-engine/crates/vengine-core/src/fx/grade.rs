use serde::Deserialize;
use tiny_skia::Pixmap;

/// 흐림 반지름 상한(1080p 기준 px)
pub const BLUR_MAX: f32 = 60.0;
/// 필름 그레인 세기 상한(픽셀 값 진폭, 0–255 기준). map의 기본 그레인은 4.5다.
pub const GRAIN_MAX: f32 = 30.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GradeMode {
    /// 흑백
    Mono,
    /// 세피아(옛 사진)
    Sepia,
    /// 밝기를 `color`로 물들인다
    Tint,
    /// 검정으로 어둡게
    Dim,
}

fn one() -> f32 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grade {
    /// 색 처리. 없으면 색은 그대로 두고 흐림·질감만 건다.
    #[serde(default)]
    pub mode: Option<GradeMode>,
    /// 0–1. 원본과 처리 결과를 섞는 비율(dim은 어둡게 하는 정도)
    #[serde(default = "one")]
    pub strength: f32,
    /// tint 색 `"#RRGGBB"`
    #[serde(default)]
    pub color: Option<String>,
    /// 흐림 반지름(1080p 기준 px, 0이면 흐리지 않는다)
    #[serde(default)]
    pub blur: f32,
    /// 가장자리 어둡게(0–1). 0.5 안팎이면 "자료 화면" 느낌, 1이면 모서리가 거의 검다.
    #[serde(default)]
    pub vignette: f32,
    /// 필름 그레인 진폭(0–`GRAIN_MAX`, 픽셀 값 단위). 6–12가 옛 필름 정도다.
    #[serde(default)]
    pub grain: f32,
}

/// `"#RRGGBB"`를 RGB로
pub fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let h = s.strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([p(0)?, p(2)?, p(4)?])
}

impl Grade {
    /// 범위·형식 오류(사람이 읽는 문장). 없으면 빈 목록.
    pub fn errors(&self) -> Vec<String> {
        let mut out = Vec::new();
        if !(0.0..=1.0).contains(&self.strength) {
            out.push(format!(
                "grade.strength {}는 0–1 범위여야 합니다",
                self.strength
            ));
        }
        match (&self.color, self.mode) {
            (Some(c), _) if parse_hex(c).is_none() => out.push(format!(
                "grade.color \"{c}\"는 \"#RRGGBB\" 형식이어야 합니다"
            )),
            (None, Some(GradeMode::Tint)) => {
                out.push("grade.color: tint에는 색(\"#RRGGBB\")이 필요합니다".into())
            }
            _ => {}
        }
        if !(0.0..=BLUR_MAX).contains(&self.blur) {
            out.push(format!(
                "grade.blur {}는 0–{BLUR_MAX} 범위여야 합니다",
                self.blur
            ));
        }
        if !(0.0..=1.0).contains(&self.vignette) {
            out.push(format!(
                "grade.vignette {}는 0–1 범위여야 합니다",
                self.vignette
            ));
        }
        if !(0.0..=GRAIN_MAX).contains(&self.grain) {
            out.push(format!(
                "grade.grain {}는 0–{GRAIN_MAX} 범위여야 합니다",
                self.grain
            ));
        }
        out
    }

    /// 화면 질감(비네트·그레인)이 있는지
    pub fn has_screen(&self) -> bool {
        self.vignette > 0.0 || self.grain > 0.0
    }

    /// 화면 크기 그림에 비네트와 그레인을 건다. 프레임마다 부른다(`frame`이 그레인 무늬를 바꾼다).
    pub fn apply_screen(&self, pm: &mut Pixmap, frame: u32) {
        if self.vignette > 0.0 {
            vignette(pm, self.vignette.clamp(0.0, 1.0));
        }
        if self.grain > 0.0 {
            crate::effects::grain(pm, frame, self.grain.min(GRAIN_MAX));
        }
    }

    /// 픽셀에 적용한다. `scale`은 화면 배율(min(w,h)/1080)로 blur 반지름에 곱한다.
    pub fn apply_scaled(&self, pm: &mut Pixmap, scale: f32) {
        let s = self.strength.clamp(0.0, 1.0);
        let tint = self
            .color
            .as_deref()
            .and_then(parse_hex)
            .unwrap_or([255, 255, 255]);
        if let (true, Some(mode)) = (s > 0.0, self.mode) {
            for p in pm.data_mut().chunks_exact_mut(4) {
                let (r, g, b, a) = (p[0] as f32, p[1] as f32, p[2] as f32, p[3] as f32);
                let (tr, tg, tb) = match mode {
                    GradeMode::Mono => {
                        let l = 0.299 * r + 0.587 * g + 0.114 * b;
                        (l, l, l)
                    }
                    GradeMode::Sepia => (
                        0.393 * r + 0.769 * g + 0.189 * b,
                        0.349 * r + 0.686 * g + 0.168 * b,
                        0.272 * r + 0.534 * g + 0.131 * b,
                    ),
                    GradeMode::Tint => {
                        let l = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
                        (l * tint[0] as f32, l * tint[1] as f32, l * tint[2] as f32)
                    }
                    GradeMode::Dim => (0.0, 0.0, 0.0),
                };
                let mix = |o: f32, t: f32| (o + (t - o) * s).round().clamp(0.0, a) as u8;
                p[0] = mix(r, tr);
                p[1] = mix(g, tg);
                p[2] = mix(b, tb);
            }
        }
        let radius = (self.blur * scale).round() as usize;
        if radius > 0 {
            box_blur(pm, radius);
        }
    }

    /// 1080p 기준으로 적용한다.
    pub fn apply(&self, pm: &mut Pixmap) {
        self.apply_scaled(pm, 1.0);
    }
}

/// 가장자리 어둡게. 화면 가운데에서 모서리까지의 타원 거리 r(모서리 1)이 0.5를 넘으면서부터
/// 부드럽게 어두워져 모서리에서 `k`만큼 검정에 가까워진다. 프리멀티플라이드 그대로 곱한다.
pub fn vignette(pm: &mut Pixmap, k: f32) {
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    if w == 0 || h == 0 {
        return;
    }
    let col: Vec<f32> = (0..w)
        .map(|x| ((x as f32 + 0.5) / w as f32 * 2.0 - 1.0).powi(2) / 2.0)
        .collect();
    let data = pm.data_mut();
    for y in 0..h {
        let dy = ((y as f32 + 0.5) / h as f32 * 2.0 - 1.0).powi(2) / 2.0;
        let row = &mut data[y * w * 4..(y + 1) * w * 4];
        for (x, px) in row.chunks_exact_mut(4).enumerate() {
            let r2 = col[x] + dy;
            if r2 <= 0.25 {
                continue;
            }
            let u = ((r2 - 0.25) / 0.75).clamp(0.0, 1.0);
            let u = u * u * (3.0 - 2.0 * u);
            let m = ((1.0 - k * u) * 256.0).round() as u32;
            for c in &mut px[..3] {
                *c = ((*c as u32 * m + 128) >> 8) as u8;
            }
        }
    }
}

/// 가로·세로 상자 흐림을 세 번 겹쳐 가우스에 가깝게 흐린다(가장자리는 끝 픽셀을 늘린다).
pub fn box_blur(pm: &mut Pixmap, radius: usize) {
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    if w == 0 || h == 0 || radius == 0 {
        return;
    }
    let r = ((radius as f32) * 0.8).round().max(1.0) as usize;
    let mut buf = vec![0u8; w.max(h) * 4];
    for _ in 0..3 {
        let data = pm.data_mut();
        for y in 0..h {
            blur_line(data, y * w * 4, 4, w, r, &mut buf);
        }
        for x in 0..w {
            blur_line(data, x * 4, w * 4, h, r, &mut buf);
        }
    }
}

/// `start`부터 `stride` 간격의 `n`개 픽셀 한 줄을 반지름 r 상자 평균으로 바꾼다.
fn blur_line(data: &mut [u8], start: usize, stride: usize, n: usize, r: usize, buf: &mut [u8]) {
    for i in 0..n {
        buf[i * 4..i * 4 + 4].copy_from_slice(&data[start + i * stride..start + i * stride + 4]);
    }
    let at = |i: isize, c: usize| buf[(i.clamp(0, n as isize - 1) as usize) * 4 + c] as u32;
    let win = (2 * r + 1) as u32;
    for c in 0..4 {
        let mut sum: u32 = (-(r as isize)..=r as isize).map(|i| at(i, c)).sum();
        for i in 0..n {
            data[start + i * stride + c] = ((sum + win / 2) / win) as u8;
            sum += at(i as isize + r as isize + 1, c);
            sum -= at(i as isize - r as isize, c);
        }
    }
}

impl Grade {
    /// 본문의 `grade` 값을 풀고 범위를 검사한다. 오류 문장은 모두 `grade`로 시작한다.
    pub fn parse(v: &serde_json::Value) -> Result<Grade, Vec<String>> {
        let g: Grade = serde_json::from_value(v.clone()).map_err(|e| vec![format!("grade: {e} (mode는 mono·sepia·tint·dim 또는 생략, 필드는 mode·strength·color·blur·vignette·grain)")])?;
        let errs = g.errors();
        if errs.is_empty() { Ok(g) } else { Err(errs) }
    }
}
