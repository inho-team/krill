//! Lays out the text and images of the items in advance

use super::*;

pub(super) struct Ctx<'a> {
    pub(super) scene: &'a Scene,
    pub(super) size: (u32, u32),
    pub(super) s: f32,
    pub(super) style: Style,
    pub(super) theme: &'a Theme,
    pub(super) te: &'a TextEngine,
    pub(super) tl: &'a vengine_core::Timeline,
    /// Lower limit of the layout font size. Keeps text at MIN_PX or more even after it is scaled down for 9:16.
    pub(super) min_px: f32,
    /// Base folder for photo file paths (`base_dir`)
    pub(super) dir: &'a Path,
}

impl Ctx<'_> {
    fn err(&self, idx: usize, msg: impl std::fmt::Display) -> Error {
        Error::Scene(format!(
            "board scene [{}] item {idx}: {msg}",
            self.scene.lines.join(", ")
        ))
    }

    pub(super) fn parse<T: for<'de> Deserialize<'de>>(
        &self,
        idx: usize,
        ty: &str,
        v: &Value,
    ) -> Result<T> {
        serde_json::from_value(v.clone()).map_err(|e| self.err(idx, format!("{ty}: {e}")))
    }

    /// Converts an item's px (at 1080p) to layout px: multiplies by the screen scale and applies the lower limit.
    fn layout_px(&self, px: f32) -> f32 {
        (px * self.s).max(self.min_px)
    }

    /// Error when the px given by the user is below the minimum font size
    fn check_px(&self, idx: usize, px: f32) -> Result<()> {
        if px >= MIN_PX {
            Ok(())
        } else {
            Err(self.err(
                idx,
                format!("px {px} must be at least {MIN_PX} (minimum font size at 1080p)"),
            ))
        }
    }

    /// Places the body text at (x, y) with size px, color and maximum width max_w. at, dur and until are the start, duration and end time (seconds).
    fn text_block(
        &self,
        text: &str,
        (x, y): (f32, f32),
        px: f32,
        color: [u8; 4],
        max_w: f32,
        (at, dur, until): (f32, f32, Option<f32>),
    ) -> Result<Block> {
        let px = self.layout_px(px);
        let runs = [Run {
            text: text.to_string(),
            color,
        }];
        let wrapped = self.te.layout(&runs, px, Weight::Bold, max_w.max(px));
        let mut lines = Vec::new();
        for l in wrapped.text().split('\n') {
            let lay = self.te.layout(
                &[Run {
                    text: l.to_string(),
                    color,
                }],
                px,
                Weight::Bold,
                1.0e6,
            );
            let (w, h) = (
                (lay.width + 2.0 * PAD).ceil() as u32,
                (lay.height + 2.0 * PAD).ceil() as u32,
            );
            let mut bitmap = Pixmap::new(w.max(1), h.max(1))
                .ok_or_else(|| Error::Scene("board scene: font size is 0".into()))?;
            self.te
                .draw(&mut bitmap, &lay, PAD, PAD, Align::Left, 1.0, 0.0);
            lines.push(Line {
                bitmap,
                width: lay.width,
            });
        }
        Ok(Block {
            lines,
            x: x * self.size.0 as f32,
            y: y * self.size.1 as f32,
            px,
            line_h: px * LINE_HEIGHT,
            at,
            dur,
            until,
        })
    }

    pub(super) fn strokes(
        &self,
        subpaths: Vec<Vec<(f32, f32)>>,
        ink: Ink,
        at: f32,
        dur: f32,
        until: Option<f32>,
    ) -> Prepared {
        let width = if !self.style.light() { 9.0 } else { 7.0 } * self.s;
        Prepared::Stroke(
            Strokes::new(
                subpaths,
                ink_color(self.style, self.theme, ink),
                width,
                at,
                dur,
            ),
            until,
        )
    }

    /// Resolves `at` and `until` to times and checks that `until` is later than `at`.
    pub(super) fn times(
        &self,
        idx: usize,
        at: &TimeRef,
        until: &Option<TimeRef>,
    ) -> Result<(f32, Option<f32>)> {
        let a = self.tl.resolve(at);
        let u = until.as_ref().map(|u| self.tl.resolve(u));
        match u {
            Some(u) if u <= a => Err(self.err(
                idx,
                format!("until ({u:.2}s) must be later than at ({a:.2}s)"),
            )),
            _ => Ok((a, u)),
        }
    }
}

fn require_dur(c: &Ctx, idx: usize, dur: f32) -> Result<()> {
    if dur > 0.0 {
        Ok(())
    } else {
        Err(c.err(idx, "dur must be greater than 0"))
    }
}

pub(super) fn prepare_item(
    c: &Ctx,
    idx: usize,
    v: &Value,
    done: &[Prepared],
    kinds: &[&'static str],
) -> Result<(Prepared, &'static str)> {
    let ty = v
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| c.err(idx, "the type field is missing"))?;
    let (w, h) = (c.size.0 as f32, c.size.1 as f32);
    match ty {
        "text" => {
            let it: TextItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            c.check_px(idx, it.px)?;
            let color = ink_color(c.style, c.theme, it.ink);
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            let b = c.text_block(&it.text, (it.x, it.y), it.px, color, w * (1.0 - it.x) - 0.05 * w, (at, it.dur, until))?;
            Ok((Prepared::Text(b), "text"))
        }
        "arrow" => {
            let it: ArrowItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let (a, b) = ((it.from[0] * w, it.from[1] * h), (it.to[0] * w, it.to[1] * h));
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(arrow_paths(a, b, 34.0 * c.s), it.ink, at, it.dur, until), "arrow"))
        }
        "line" => {
            let spec = line::LineSpec::parse(v).map_err(|e| c.err(idx, e))?;
            Ok((spec.prepare(c, idx, w, h)?, "line"))
        }
        "box" | "circle" => {
            let it: RectItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let (x, y, rw, rh) = (it.x * w, it.y * h, it.w * w, it.h * h);
            let pts = if ty == "box" { box_path(x, y, rw, rh) } else { ellipse_path(x, y, rw, rh) };
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(vec![pts], it.ink, at, it.dur, until), if ty == "box" { "box" } else { "circle" }))
        }
        "underline" | "strike" | "cross" => {
            let it: TextMarkItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            let Some(Prepared::Text(t)) = (it.target < idx).then(|| done.get(it.target)).flatten().filter(|_| kinds[it.target] == "text") else {
                return Err(c.err(idx, format!("target {} is not an earlier text item", it.target)));
            };
            if ty != "underline" {
                use vengine_core::draw::Correction;
                let (mark, kind) = if ty == "cross" { (Correction::Cross, "cross") } else { (Correction::Strike, "strike") };
                let (at, until) = c.times(idx, &it.at, &it.until)?;
                if at < t.at || t.until.is_some_and(|end| at >= end) {
                    return Err(c.err(idx, "a proofreading mark must start while its target text is visible"));
                }
                let until = until.into_iter().chain(t.until).reduce(f32::min);
                let paths = t.lines.iter().enumerate().filter(|(_, l)| l.width > 0.0).flat_map(|(i, l)| {
                    let y = t.y + i as f32 * t.line_h + 0.1 * t.px;
                    mark.paths([t.x, y, l.width, t.px])
                }).collect();
                return Ok((c.strokes(paths, it.ink, at, it.dur, until), kind));
            }
            let width = t.lines.iter().map(|l| l.width).fold(0.0, f32::max);
            let px = t.line_h / LINE_HEIGHT;
            let y = t.y + (t.lines.len() - 1) as f32 * t.line_h + 1.12 * px;
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            Ok((c.strokes(vec![vec![(t.x, y), (t.x + width, y)]], it.ink, at, it.dur, until), "underline"))
        }
        "list" => {
            let it: ListItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            c.check_px(idx, it.px)?;
            if it.items.is_empty() {
                return Err(c.err(idx, "list: items is empty"));
            }
            if it.step_at.len() != it.items.len() {
                return Err(c.err(idx, format!("list: step_at has {} entries but items has {}", it.step_at.len(), it.items.len())));
            }
            let px = c.layout_px(it.px);
            let color = ink_color(c.style, c.theme, it.ink);
            let indent = px * 0.9;
            let mut y = it.y * h;
            let mut entries = Vec::new();
            for (text, step) in it.items.iter().zip(&it.step_at) {
                let at = c.tl.resolve(step) + 0.2;
                let max_w = w * (1.0 - it.x) - indent - 0.05 * w;
                let mut b = c.text_block(text, (it.x, 0.0), it.px, color, max_w, (at, it.dur, None))?;
                b.x += indent;
                b.y = y;
                let bullet = (it.x * w + px * 0.25, y + px * LINE_HEIGHT * 0.5, px * 0.14);
                y += b.line_h * b.lines.len() as f32 + 0.2 * px;
                entries.push(Entry { block: b, bullet });
            }
            Ok((Prepared::List { entries, bullet_color: for_style_highlight(c) }, "list"))
        }
        "image" => {
            let it: ImageItem = c.parse(idx, ty, v)?;
            require_dur(c, idx, it.dur)?;
            if it.rights.trim().is_empty() {
                return Err(c.err(idx, "image: rights (the basis for use) is required"));
            }
            if it.w <= 0.0 || it.h <= 0.0 {
                return Err(c.err(idx, "image: w and h must be greater than 0"));
            }
            let path = c.dir.join(&it.file);
            if !path.is_file() {
                return Err(c.err(idx, format!("image: file image not found: {}", path.display())));
            }
            let (bw, bh) = ((it.w * w).round().max(1.0) as u32, (it.h * h).round().max(1.0) as u32);
            let border = if it.frame { (PHOTO_FRAME * c.s).round() as u32 } else { 0 };
            if 2 * border >= bw.min(bh) {
                return Err(c.err(idx, "image: the box is smaller than the frame border"));
            }
            let pic = vengine_image::load_fitted(&path, bw - 2 * border, bh - 2 * border, vengine_image::Fit::Cover)
                .map_err(|e| c.err(idx, format!("image: {e}")))?;
            let mut bitmap = Pixmap::new(bw, bh).ok_or_else(|| c.err(idx, "image: size is 0"))?;
            if border > 0 {
                let ink = ink_color(c.style, c.theme, Ink::W);
                bitmap.fill(Color::from_rgba8(ink[0], ink[1], ink[2], 255));
            }
            bitmap.draw_pixmap(border as i32, border as i32, pic.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
            let (at, until) = c.times(idx, &it.at, &it.until)?;
            let photo = Photo { bitmap, cx: (it.x + it.w / 2.0) * w, cy: (it.y + it.h / 2.0) * h, rotate: it.rotate, at, dur: it.dur, until };
            Ok((Prepared::Photo(photo), "image"))
        }
        "stamp" => {
            let it: StampItem = c.parse(idx, ty, v)?;
            c.check_px(idx, it.px)?;
            if it.text.trim().is_empty() {
                return Err(c.err(idx, "stamp: text is empty"));
            }
            Ok((Prepared::Stamp(stamp(c, idx, &it)?), "stamp"))
        }
        other => Err(c.err(idx, format!("unknown type \"{other}\" (one of text, line, arrow, box, underline, strike, cross, circle, list, image, stamp)"))),
    }
}

/// Makes a stamp bitmap with text inside a rounded border.
fn stamp(c: &Ctx, idx: usize, it: &StampItem) -> Result<Stamp> {
    let px = c.layout_px(it.px);
    let color = ink_color(c.style, c.theme, it.ink);
    let lay = c.te.layout(
        &[Run {
            text: it.text.clone(),
            color,
        }],
        px,
        Weight::ExtraBold,
        c.size.0 as f32 * 0.8,
    );
    let line = (STAMP_LINE * c.s).max(2.0);
    let (pad_x, pad_y) = (px * 0.42, px * 0.22);
    let (rw, rh) = (lay.width + 2.0 * pad_x, lay.height + 2.0 * pad_y);
    let (bw, bh) = (
        (rw + 2.0 * line).ceil() as u32,
        (rh + 2.0 * line).ceil() as u32,
    );
    let mut bitmap = Pixmap::new(bw, bh).ok_or_else(|| c.err(idx, "stamp: size is 0"))?;
    let (ox, oy) = ((bw as f32 - rw) / 2.0, (bh as f32 - rh) / 2.0);
    if let Some(path) = rounded_rect(ox, oy, rw, rh, px * 0.22) {
        let st = Stroke {
            width: line,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        bitmap.stroke_path(&path, &paint(color), &st, Transform::identity(), None);
    }
    let (tx, ty) = (ox + pad_x, oy + pad_y);
    c.te.draw(&mut bitmap, &lay, tx, ty, Align::Left, 1.0, 0.0);
    let (w, h) = (c.size.0 as f32, c.size.1 as f32);
    let (at, until) = c.times(idx, &it.at, &it.until)?;
    Ok(Stamp {
        cx: it.x * w,
        cy: it.y * h,
        rotate: it.rotate,
        at,
        until,
        text_box: (
            tx - bw as f32 / 2.0,
            ty - bh as f32 / 2.0,
            lay.width,
            lay.height,
        ),
        px,
        lines: lay.lines,
        bitmap,
    })
}
