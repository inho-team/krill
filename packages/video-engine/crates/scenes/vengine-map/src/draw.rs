use std::path::Path;
use std::sync::Arc;
use tiny_skia::{
    Color, FillRule, GradientStop, Paint, PathBuilder, Pixmap, Point, RadialGradient, Rect,
    SpreadMode, Transform,
};
use vengine_core::effects::{ease_out_back, grain, prog};
use vengine_core::{DrawCtx, Error, PrepareCtx, SceneRenderer, TextBox, TimeRef, Timeline};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

use crate::body::{EndJson, LabelSide, PinStyle, Projection, blank, camera_keys};
use crate::camera::{Cam, interpolate, merc};
use crate::countries::{WRAPS, shared_countries};
use crate::globe::{GlobeCountry, GlobeStyle, Ortho};
use crate::plates::{HighlightPlate, MapStyle, build_plates_with_latitude, paint, stroke};
use crate::prepared::{
    CALLOUT_SUB_PX, CALLOUT_TITLE_PX, CalloutR, HlR, LINK_LABEL_PX, LabelR, LinkR, MapScene,
    MarkerR, PIN_CONTRAST, PinR, Prepared, Proj, RouteR, TravelR, circle, contains, data_path,
    globe_relief, require, rgb_dist,
};
use crate::shade::load_shade_cached;
use crate::{COUNTRIES_FILE, Result, SHADE_FILE, globe, imagery, labels, marks};
use vengine_core::draw::{mix, parse_hex};

// 경도를 앞 점 기준으로 이어 붙여 메르카토르로
pub(crate) fn route_points(points: &[[f64; 2]]) -> Vec<(f64, f64)> {
    let mut prev = points[0][0];
    points
        .iter()
        .map(|p| {
            let lon = p[0] + ((prev - p[0]) / 360.0).round() * 360.0;
            prev = lon;
            merc(lon, p[1])
        })
        .collect()
}

impl SceneRenderer for MapScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let b = &self.body;
        let tl: &Timeline = ctx.timeline;
        let r = |t: &TimeRef| tl.resolve(t);
        let c = &ctx.theme.color;

        let countries_path =
            data_path(b.data.countries.as_deref(), ctx.episode_dir, COUNTRIES_FILE)?;
        if let Some(period) = &b.territory_period {
            if period != "현대"
                && (b.data.countries.is_none()
                    || countries_path.canonicalize().ok()
                        == crate::cache_dir()?.join(COUNTRIES_FILE).canonicalize().ok())
            {
                return Err(Error::Scene(
                    "역사 영토에 현대 기본 국경을 사용할 수 없습니다".into(),
                ));
            }
        }
        require(&countries_path)?;
        let shade_path = data_path(b.data.shade.as_deref(), ctx.episode_dir, SHADE_FILE)?;
        let is_globe = b.projection == Projection::Globe;
        if b.shade > 0.0 && !is_globe {
            require(&shade_path)?;
        }
        let countries = shared_countries(&countries_path)?;

        let keys = camera_keys(b, tl, ctx.size, tl.scene_span(&self.scene));
        if let Some(w) = keys.windows(2).find(|w| w[1].t < w[0].t) {
            return Err(Error::Scene(format!(
                "map 장면: camera 키의 시각이 거꾸로다({}초 다음 {}초)",
                w[0].t, w[1].t
            )));
        }

        let mut hl_plates: Vec<HighlightPlate> = Vec::new();
        let mut hls = Vec::new();
        let scene_name = format!("map 장면({})", self.scene.lines.join(","));
        let scale_colors = b
            .color_scale
            .as_ref()
            .map(|scale| scale.colors())
            .transpose()?;
        let automatic = if b.latitude_scale.is_some() {
            Vec::new()
        } else {
            crate::overview::fills(b)
        };
        for h in b.highlight.iter().chain(&automatic) {
            if let Some(u) = &h.until {
                if r(u) <= r(&h.at) {
                    return Err(Error::Scene(format!(
                        "{scene_name}: highlight {}의 until({u})이 at({})보다 늦어야 한다",
                        h.iso, h.at
                    )));
                }
            }
            let color = if let (Some(value), Some(scale), Some(colors)) =
                (h.value, &b.color_scale, &scale_colors)
            {
                scale.color(colors, value)
            } else {
                match &h.color {
                    Some(s) => parse_hex(s).ok_or_else(|| {
                        Error::Scene(format!("map 장면: 강조색이 #RRGGBB가 아니다: {s}"))
                    })?,
                    None => c.highlight,
                }
            };
            let country_idx = countries
                .iter()
                .position(|k| k.iso == h.iso)
                .ok_or_else(|| {
                    Error::Scene(format!(
                        "map 장면: 나라 코드 {}(ADM0_A3)를 찾을 수 없다",
                        h.iso
                    ))
                })?;
            let country = &countries[country_idx];
            let hp = HighlightPlate {
                iso: h.iso.clone(),
                color,
            };
            let plate = match hl_plates.iter().position(|p| *p == hp) {
                Some(i) => i,
                None => {
                    hl_plates.push(hp);
                    hl_plates.len() - 1
                }
            };
            hls.push(HlR {
                plate,
                at: r(&h.at),
                until: h.until.as_ref().map(r),
                rings: country.rings().cloned().collect(),
                bbox: country.bbox,
                color,
                edge: mix(color, [255, 255, 255, 255], 0.4),
                country: country_idx,
            });
        }

        let (w, h) = (ctx.size.0 as f64, ctx.size.1 as f64);
        let span = tl.scene_span(&self.scene);
        let n = (((span.1 - span.0) * 30.0).ceil() as usize).max(1);
        let cams: Vec<Cam> = (0..=n)
            .map(|i| {
                interpolate(&keys, span.0 + (span.1 - span.0) * i as f32 / n as f32).sized(w, h)
            })
            .collect();
        let style = MapStyle {
            sea: mix(c.bg, [0, 0, 0, 255], 0.35),
            land: mix(c.bg, c.muted, 0.45),
            border: [c.ink[0], c.ink[1], c.ink[2], (255.0 * 0.35) as u8],
            grid: [c.ink[0], c.ink[1], c.ink[2], (255.0 * 0.045) as u8],
        };
        let relief = if is_globe {
            globe_relief(b, &shade_path, &keys, ctx.size)
        } else {
            None
        };
        let shade = if b.shade > 0.0 && !is_globe {
            Some(load_shade_cached(&shade_path)?)
        } else {
            None
        };
        let shade = shade.as_deref().map(|sh| (sh, b.shade));
        let latitude = b
            .latitude_scale
            .as_ref()
            .and_then(|_| b.color_scale.as_ref().zip(scale_colors.as_deref()));
        let plates = if is_globe {
            Vec::new()
        } else {
            build_plates_with_latitude(&countries, shade, &cams, &style, &hl_plates, latitude)?
        };
        let mut inset = b
            .inset
            .as_ref()
            .map(|spec| spec.prepare(ctx, &self.scene, &keys))
            .transpose()?;
        if let Some(inset) = inset.as_mut().filter(|i| i.map()) {
            inset.plates = build_plates_with_latitude(
                &countries,
                shade,
                &[inset.cam],
                &style,
                &hl_plates,
                latitude,
            )?;
        }
        let circles = b
            .circles
            .iter()
            .map(|circle| circle.prepare(tl, c.accent))
            .collect::<Result<Vec<_>>>()?;

        let need_text = b.color_scale.is_some()
            || !b.labels.is_empty()
            || b.pins.iter().any(|p| !p.label.is_empty())
            || b.markers.iter().any(|m| !m.label.trim().is_empty())
            || !b.callouts.is_empty()
            || b.links.iter().any(|l| !blank(l.label.as_deref()));
        let text = if need_text {
            let f = &ctx.theme.font;
            let te = TextEngine::new(&[f.medium.clone(), f.bold.clone(), f.extrabold.clone()])
                .map_err(|e| Error::Scene(e.to_string()))?;
            Some(Arc::new(te))
        } else {
            None
        };
        let legend = match (&b.color_scale, &scale_colors, &text) {
            (Some(scale), Some(colors), Some(te)) => {
                Some(scale.legend(colors, te, c.ink, ctx.size.0))
            }
            _ => None,
        };
        let lay = |s: &str| -> Option<Layout> {
            text.as_ref().map(|te| {
                te.layout(
                    &[Run {
                        text: s.to_string(),
                        color: c.ink,
                    }],
                    34.0,
                    Weight::Bold,
                    ctx.size.0 as f32 * 0.6,
                )
            })
        };
        let pins = b
            .pins
            .iter()
            .map(|p| PinR {
                lon: p.lon,
                lat: p.lat,
                at: r(&p.at),
                pulse: p.style == PinStyle::Pulse,
                label: if p.label.is_empty() {
                    None
                } else {
                    lay(&p.label)
                },
                under: {
                    let (x, y) = merc(p.lon, p.lat);
                    (0..hls.len())
                        .filter(|&i| {
                            WRAPS
                                .iter()
                                .any(|off| contains(&hls[i].rings, (x - off, y)))
                        })
                        .collect()
                },
            })
            .collect();
        let mut labels = Vec::new();
        for l in &b.labels {
            let (lon, lat) = match (&l.iso, l.lon, l.lat) {
                (_, Some(lon), Some(lat)) => (lon, lat),
                (Some(iso), _, _) => {
                    let k = countries.iter().find(|k| &k.iso == iso).ok_or_else(|| {
                        Error::Scene(format!("map 장면: 라벨 나라 코드 {iso}를 찾을 수 없다"))
                    })?;
                    labels::anchor(k)
                }
                _ => {
                    return Err(Error::Scene(format!(
                        "map 장면: 라벨 '{}'에 iso 또는 lon·lat이 필요하다",
                        l.text
                    )));
                }
            };
            let layout = lay(&l.text).ok_or_else(|| Error::Scene("글자 엔진이 없다".into()))?;
            labels.push(LabelR {
                lon,
                lat,
                at: r(&l.at),
                until: l.until.as_ref().map(r),
                layout,
            });
        }
        let color_of = |c: &Option<String>, what: &str, def: [u8; 4]| -> Result<[u8; 4]> {
            match c {
                Some(x) => parse_hex(x).ok_or_else(|| {
                    Error::Scene(format!("{scene_name}: {what}이 #RRGGBB가 아니다: {x}"))
                }),
                None => Ok(def),
            }
        };
        let order = |at: f32, until: Option<f32>, what: &str| -> Result<()> {
            match until {
                Some(u) if u <= at => Err(Error::Scene(format!(
                    "{scene_name}: {what}의 until이 at보다 늦어야 한다"
                ))),
                _ => Ok(()),
            }
        };
        let asset = |f: &Path| {
            if f.is_absolute() {
                f.to_path_buf()
            } else {
                ctx.episode_dir.join(f)
            }
        };
        let mut routes = Vec::new();
        for (i, rt) in b.routes.iter().enumerate() {
            if rt.points.len() < 2 {
                return Err(Error::Scene(
                    "map 장면: route points는 2개 이상이어야 한다".into(),
                ));
            }
            let what = format!("routes[{i}]");
            let until = rt.until.as_ref().map(r);
            order(r(&rt.from), until, &what)?;
            let motion = rt.travel.as_ref().and_then(|tr| {
                crate::movement::classify(tr.cue.as_deref()?)
                    .map(|(icon, action)| (tr.icon.unwrap_or(icon), action))
            });
            let color = color_of(
                &rt.color,
                &format!("{what}.color"),
                motion.map_or(c.accent, |m| m.0.color()),
            )?;
            let travel = match &rt.travel {
                None => None,
                Some(tr) => {
                    let badge = match &tr.image {
                        Some(f) => Some(
                            marks::make_badge(&asset(f), tr.size.round().max(8.0) as u32, c.ink)
                                .map_err(|e| {
                                    Error::Scene(format!("{scene_name}: {what}.travel: {e}"))
                                })?,
                        ),
                        None => motion
                            .map(|m| {
                                crate::movement::badge(m.0, tr.size.clamp(16., 200.) as u32, color)
                                    .ok_or_else(|| {
                                        Error::Scene(format!(
                                            "{scene_name}: {what}.travel: 표식을 만들지 못했습니다"
                                        ))
                                    })
                            })
                            .transpose()?,
                    };
                    let rr = if badge.is_some() {
                        tr.size / 2.0 + marks::BADGE_RING
                    } else {
                        (7.0 + rt.width * 1.2).max(12.0)
                    };
                    let dur = if tr.cue.is_some() {
                        let (start, end) = tl.scene_span(&self.scene);
                        let (from, to) = (r(&rt.from), r(&rt.to));
                        if motion.is_none()
                            || from < start - 0.01
                            || to > until.unwrap_or(end).min(end) + 0.01
                            || to - from < 0.5
                        {
                            return Err(Error::Scene(format!(
                                "{scene_name}: {what} 이동은 장면 안에서 0.5초 이상 표시해야 합니다."
                            )));
                        }
                        to - from
                    } else {
                        tr.dur.unwrap_or_else(crate::body::travel_dur).max(0.05)
                    };
                    Some(TravelR {
                        at: r(&tr.at),
                        dur,
                        badge,
                        r: rr,
                        movement: motion.is_some(),
                    })
                }
            };
            routes.push(RouteR {
                pts: marks::bend(&route_points(&rt.points), rt.curve),
                arc: globe::arc_curved(&rt.points, rt.curve),
                from: r(&rt.from),
                to: r(&rt.to),
                until,
                style: match motion {
                    Some((_, action)) if self.scene.body["routes"][i].get("style").is_none() => {
                        action.style()
                    }
                    _ => rt.style,
                },
                arrow: rt.arrow,
                width: rt.width,
                color,
                travel,
            });
        }

        let mut markers = Vec::new();
        for (i, m) in b.markers.iter().enumerate() {
            let what = format!("markers[{i}]");
            if m.rights.trim().is_empty() {
                return Err(Error::Scene(format!(
                    "{scene_name}: {what}: image에는 rights(사용 근거)가 필요하다"
                )));
            }
            let ring = color_of(&m.ring, &format!("{what}.ring"), c.ink)?;
            let badge = marks::make_badge(&asset(&m.image), m.size.round().max(8.0) as u32, ring)
                .map_err(|e| Error::Scene(format!("{scene_name}: {what}: {e}")))?;
            let (at, until) = (r(&m.at), m.until.as_ref().map(r));
            order(at, until, &what)?;
            let label = if m.label.trim().is_empty() {
                None
            } else {
                lay(&m.label).map(|l| (l, m.label_side))
            };
            let cross = if let Some(spec) = &m.cross {
                let start = r(&spec.at);
                let dur = spec.dur.unwrap_or(0.8);
                if start < at || dur <= 0.0 || until.is_some_and(|end| start + dur > end) {
                    return Err(Error::Scene(format!(
                        "{scene_name}: {what}.cross는 배지가 표시되는 구간 안에서 그려야 한다"
                    )));
                }
                let color = color_of(
                    &spec.color,
                    &format!("{what}.cross.color"),
                    [220, 38, 38, 255],
                )?;
                Some(crate::prepared::MarkerCrossR {
                    at: start,
                    dur,
                    color,
                })
            } else {
                None
            };
            markers.push(MarkerR {
                cross,
                id: m.id.clone(),
                lon: m.lon,
                lat: m.lat,
                at,
                until,
                badge,
                r: m.size / 2.0 + marks::BADGE_RING,
                label,
            });
        }

        let mut callouts = Vec::new();
        if let Some(te) = &text {
            let max_w = if ctx.size.0 < ctx.size.1 {
                ctx.size.0 as f32 * 0.62
            } else {
                560.0
            };
            for (i, co) in b.callouts.iter().enumerate() {
                let (at, until) = (r(&co.at), co.until.as_ref().map(r));
                order(at, until, &format!("callouts[{i}]"))?;
                let title = te.layout(
                    &[Run {
                        text: co.title.clone(),
                        color: c.ink,
                    }],
                    CALLOUT_TITLE_PX,
                    Weight::ExtraBold,
                    max_w,
                );
                let sub = co.sub.as_deref().filter(|t| !t.trim().is_empty()).map(|t| {
                    te.layout(
                        &[Run {
                            text: t.to_string(),
                            color: mix(c.ink, c.muted, 0.25),
                        }],
                        CALLOUT_SUB_PX,
                        Weight::Medium,
                        max_w,
                    )
                });
                let photo = co
                    .image
                    .as_ref()
                    .map(|f| {
                        let w = (ctx.size.0 as f32 * 0.22).clamp(2.0, 420.0) as u32;
                        let h = (w * 9 / 16).max(2);
                        vengine_image::load_fitted(&asset(f), w, h, vengine_image::Fit::Cover)
                            .map_err(|e| {
                                Error::Scene(format!("{scene_name}: callouts[{i}].image: {e}"))
                            })
                    })
                    .transpose()?;
                callouts.push(CalloutR {
                    lon: co.lon,
                    lat: co.lat,
                    at,
                    until,
                    side: co.side,
                    title,
                    sub,
                    photo,
                    offset_y: co.offset_y,
                });
            }
        }

        let mut links = Vec::new();
        for (i, l) in b.links.iter().enumerate() {
            let what = format!("links[{i}]");
            let end = |e: &EndJson| -> Result<([f64; 2], f32)> {
                match e {
                    EndJson::Point(p) => Ok((*p, 0.0)),
                    EndJson::Marker(id) => markers
                        .iter()
                        .find(|m| m.id.as_deref() == Some(id.as_str()))
                        .map(|m| ([m.lon, m.lat], m.r + 6.0))
                        .ok_or_else(|| {
                            Error::Scene(format!(
                                "{scene_name}: {what}: 마커 id {id}가 markers에 없다"
                            ))
                        }),
                }
            };
            let (a, ta) = end(&l.from)?;
            let (z, tz) = end(&l.to)?;
            let (at, until) = (r(&l.at), l.until.as_ref().map(r));
            order(at, until, &what)?;
            let label = l
                .label
                .as_deref()
                .filter(|t| !t.trim().is_empty())
                .and_then(|t| {
                    text.as_ref().map(|te| {
                        te.layout(
                            &[Run {
                                text: t.to_string(),
                                color: c.ink,
                            }],
                            LINK_LABEL_PX,
                            Weight::Bold,
                            520.0,
                        )
                    })
                });
            links.push(LinkR {
                pts: marks::bend(&route_points(&[a, z]), l.curve),
                arc: globe::arc_curved(&[a, z], l.curve),
                trim: (ta, tz),
                style: l.style,
                arrow: l.arrow,
                width: l.width,
                color: color_of(&l.color, &format!("{what}.color"), c.ink)?,
                at,
                dur: l.dur.max(0.05),
                until,
                label,
            });
        }

        let imagery = if is_globe {
            None
        } else {
            imagery::load(&self.scene, tl, ctx.size)?
        };

        let equator = b
            .latitude_scale
            .as_ref()
            .and_then(|spec| lay(spec.equator_label.as_deref().unwrap_or("적도")));
        self.prepared = Some(Prepared {
            background: Default::default(),
            equator,
            circles,
            inset,
            legend,
            imagery,
            keys,
            plates,
            hls,
            pins,
            labels,
            routes,
            markers,
            callouts,
            links,
            text,
            accent: c.accent,
            ink: c.ink,
            bg: c.bg,
            relief,
            globe: is_globe.then(|| {
                let gs = GlobeStyle {
                    space: mix(c.bg, [0, 0, 0, 255], 0.55),
                    sea: mix(mix(c.bg, [0, 0, 0, 255], 0.2), [36, 78, 128, 255], 0.45),
                    land: mix(c.bg, c.muted, 0.45),
                    border: [c.ink[0], c.ink[1], c.ink[2], (255.0 * 0.35) as u8],
                    grid: [c.ink[0], c.ink[1], c.ink[2], (255.0 * 0.07) as u8],
                    air: [120, 180, 255, 255],
                };
                (
                    countries.iter().map(GlobeCountry::from_country).collect(),
                    gs,
                )
            }),
        });
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(p) = &self.prepared else { return };
        let t = ctx.t;
        let id = Transform::identity();
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let shake = if self.body.shake {
            vengine_core::effects::shake(t)
        } else {
            (0.0, 0.0)
        };
        let proj = if p.globe.is_some() {
            Proj::Globe(Ortho::at(
                &p.keys,
                t,
                (w as f64, h as f64),
                shake,
                self.body.globe_center,
            ))
        } else {
            let mut cam = interpolate(&p.keys, t).sized(w as f64, h as f64);
            if self.body.shake {
                cam = cam.shaken(t);
            }
            Proj::Flat(cam)
        };
        let link_labels = match &proj {
            Proj::Flat(cam) => self.flat_layers(pm, p, cam, t, (w, h)),
            Proj::Globe(o) => self.globe_layers(pm, p, o, t, (w, h)),
        };
        if let Some(te) = &p.text {
            for (lab, (x, y), a) in link_labels {
                let (pw, ph) = (lab.width + 28.0, lab.height + 12.0);
                if let Some(pill) =
                    vengine_core::draw::rounded_rect(x - pw / 2.0, y - ph / 2.0, pw, ph, ph / 2.0)
                {
                    pm.fill_path(&pill, &paint(p.bg, 0.88 * a), FillRule::Winding, id, None);
                    pm.stroke_path(&pill, &paint(p.ink, 0.5 * a), &stroke(2.0), id, None);
                }
                log.push(te.draw_subpixel(pm, lab, x, y - lab.height / 2.0, Align::Center, a, 0.0));
            }
        }

        for circle in &p.circles {
            circle.draw(pm, &proj, t);
        }

        if let Some(te) = &p.text {
            for l in &p.labels {
                let a = vengine_core::effects::presence(
                    t,
                    l.at,
                    0.4,
                    l.until,
                    vengine_core::effects::EXIT_FADE,
                );
                if a <= 0.0 {
                    continue;
                }
                let Some(((x, y), vis)) = proj.place(l.lon, l.lat) else {
                    continue;
                };
                let a = a * vis;
                log.push(te.draw_subpixel(
                    pm,
                    &l.layout,
                    x,
                    y - l.layout.height / 2.0,
                    Align::Center,
                    a,
                    3.0,
                ));
            }
        }

        for m in &p.markers {
            if t < m.at {
                continue;
            }
            let alpha = prog(t, m.at, m.at + 0.15)
                * vengine_core::effects::exit_alpha(t, m.until, vengine_core::effects::EXIT_FADE);
            if alpha <= 0.0 {
                continue;
            }
            let Some(((x, y), vis)) = proj.place(m.lon, m.lat) else {
                continue;
            };
            let alpha = alpha * vis;
            let scale = ease_out_back(prog(t, m.at, m.at + 0.5));
            let cross = m.cross.as_ref().filter(|c| t > c.at);
            let dim = cross.map_or(0.0, |c| prog(t, c.at + c.dur, c.at + c.dur + 0.25));
            marks::draw_badge(pm, &m.badge, x, y, scale, alpha * (1.0 - 0.65 * dim));
            if let Some(c) = cross {
                use vengine_core::draw::{Correction, Strokes};
                let radius = m.r * scale * 0.85;
                let paths =
                    Correction::Cross.paths([x - radius, y - radius, radius * 2.0, radius * 2.0]);
                Strokes::new(paths, c.color, (radius * 0.22).max(3.0), c.at, c.dur)
                    .draw(pm, t, alpha);
            }
            if let (Some(te), Some((l, side))) = (&p.text, &m.label) {
                let la = prog(t, m.at + 0.3, m.at + 0.7) * alpha;
                if la > 0.0 {
                    let gap = m.r + 12.0;
                    let at_side = |sd: LabelSide| match sd {
                        LabelSide::Right => (x + gap, y - l.height / 2.0, Align::Left),
                        LabelSide::Left => (x - gap, y - l.height / 2.0, Align::Right),
                        LabelSide::Above => (x, y - gap - l.height, Align::Center),
                        LabelSide::Below => (x, y + gap, Align::Center),
                    };
                    let screen = (w, h);
                    let (lx, ly, al) = std::iter::once(*side)
                        .chain([
                            LabelSide::Right,
                            LabelSide::Left,
                            LabelSide::Above,
                            LabelSide::Below,
                        ])
                        .map(at_side)
                        .find(|&(_, ly, _)| !marks::in_caption_band(ly, l.height, screen))
                        .unwrap_or_else(|| at_side(*side));
                    log.push(te.draw_subpixel(pm, l, lx, ly, al, la, 3.0));
                }
            }
        }

        for pin in &p.pins {
            if t < pin.at {
                continue;
            }
            let Some(((lx, ly), vis)) = proj.place(pin.lon, pin.lat) else {
                continue;
            };
            let clash = pin.under.iter().any(|&i| {
                p.hls[i].weight(t) > 0.5 && rgb_dist(p.hls[i].color, p.accent) < PIN_CONTRAST
            });
            let body = if clash { p.ink } else { p.accent };
            if pin.pulse && t > pin.at + 0.5 {
                let (start, period) = (pin.at + 0.5, 1.6);
                for k in 0..3 {
                    if t - start < k as f32 * period / 3.0 {
                        continue;
                    }
                    let ph = ((t - start) / period - k as f32 / 3.0).rem_euclid(1.0);
                    let a = (1.0 - ph).powf(1.6) * 0.8 * vis;
                    if let Some(c) = circle(lx, ly, 20.0 + ph * 300.0) {
                        pm.stroke_path(&c, &paint(body, a), &stroke(3.0), id, None);
                    }
                }
            }
            let u = prog(t, pin.at, pin.at + 0.6);
            let a = prog(t, pin.at, pin.at + 0.2) * vis;
            let py = ly - (1.0 - ease_out_back(u)) * 80.0;
            if let Some(c) = circle(lx, ly, 10.0 * u) {
                pm.fill_path(
                    &c,
                    &paint([0, 0, 0, 255], 0.4 * a),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            let mut pb = PathBuilder::new();
            pb.move_to(lx, py);
            pb.cubic_to(
                lx - 10.0,
                py - 22.0,
                lx - 26.0,
                py - 34.0,
                lx - 26.0,
                py - 52.0,
            );
            pb.cubic_to(lx - 26.0, py - 68.0, lx - 14.0, py - 80.0, lx, py - 80.0);
            pb.cubic_to(
                lx + 14.0,
                py - 80.0,
                lx + 26.0,
                py - 68.0,
                lx + 26.0,
                py - 52.0,
            );
            pb.cubic_to(lx + 26.0, py - 34.0, lx + 10.0, py - 22.0, lx, py);
            pb.close();
            if let Some(shape) = pb.finish() {
                if clash {
                    pm.stroke_path(
                        &shape,
                        &paint([0, 0, 0, 255], 0.8 * a),
                        &stroke(8.0),
                        id,
                        None,
                    );
                    pm.stroke_path(&shape, &paint(p.accent, a), &stroke(4.0), id, None);
                } else {
                    pm.stroke_path(
                        &shape,
                        &paint([0, 0, 0, 255], 0.8 * a),
                        &stroke(5.0),
                        id,
                        None,
                    );
                }
                pm.fill_path(&shape, &paint(body, a), FillRule::Winding, id, None);
            }
            if let Some(c) = circle(lx, py - 52.0, 9.0) {
                pm.fill_path(
                    &c,
                    &paint(mix(p.accent, [0, 0, 0, 255], 0.85), a),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            if let (Some(te), Some(l)) = (&p.text, &pin.label) {
                let la = prog(t, pin.at + 0.3, pin.at + 0.7) * vis;
                if la > 0.0 {
                    log.push(te.draw_subpixel(
                        pm,
                        l,
                        lx + 36.0,
                        ly - 52.0 - l.height / 2.0,
                        Align::Left,
                        la,
                        3.0,
                    ));
                }
            }
        }

        vignette(pm, ctx.size);

        if let (Proj::Flat(cam), Some(te), Some(label)) = (&proj, &p.text, &p.equator) {
            crate::extras::draw_equator(pm, cam, te, label, p.ink, p.bg, log);
        }
        if let Some(inset) = &p.inset {
            inset.draw(pm, self, p, &proj, ctx);
        }
        if let (Some(legend), Some(te)) = (&p.legend, &p.text) {
            legend.draw(pm, te, p.bg, log);
        }

        if let Some(te) = &p.text {
            for co in &p.callouts {
                if let Some((anchor, vis)) = proj.place(co.lon, co.lat) {
                    self.draw_callout(pm, p, te, co, anchor, vis, (w, h), t, log);
                }
            }
        }

        if self.body.grain > 0.0 {
            grain(pm, ctx.frame, self.body.grain);
        }
    }
}

/// 화면 size에 맞는 고정 음영을 pm에 입힌다. 표준 가로와 세로만 프로세스에서 공유한다.
fn vignette(pm: &mut Pixmap, size: (u32, u32)) {
    use std::sync::OnceLock;
    static WIDE: OnceLock<Vec<u8>> = OnceLock::new();
    static TALL: OnceLock<Vec<u8>> = OnceLock::new();
    let slot = match size {
        (1920, 1080) => &WIDE,
        (1080, 1920) => &TALL,
        _ => return paint_vignette(pm, size),
    };
    if size != (pm.width(), pm.height()) {
        return paint_vignette(pm, size);
    }
    let mask = slot.get_or_init(|| {
        let mut layer = pm.clone();
        layer.fill(Color::TRANSPARENT);
        paint_vignette(&mut layer, size);
        layer.pixels().iter().map(|p| p.alpha()).collect()
    });
    vengine_core::draw::apply_black_mask(pm, mask);
}

/// 기준 화면 size의 가장자리 검정 그라데이션을 pm에 직접 그린다.
fn paint_vignette(pm: &mut Pixmap, size: (u32, u32)) {
    let (w, h) = (size.0 as f32, size.1 as f32);
    let id = Transform::identity();
    let r = (w * w + h * h).sqrt() * 0.52;
    if let Some(sh) = RadialGradient::new(
        Point::from_xy(w / 2.0, h / 2.0),
        Point::from_xy(w / 2.0, h / 2.0),
        r,
        vec![
            GradientStop::new(0.45, Color::from_rgba8(0, 0, 0, 0)),
            GradientStop::new(1.0, Color::from_rgba8(0, 0, 0, 170)),
        ],
        SpreadMode::Pad,
        id,
    ) {
        let vp = Paint {
            shader: sh,
            ..Paint::default()
        };
        if let Some(rect) = Rect::from_xywh(0.0, 0.0, w, h) {
            pm.fill_rect(rect, &vp, id, None);
        }
    }
}

/// 표준 가로와 세로에서 가장자리 마스크가 원래 그라데이션과 같은지 검사한다.
#[test]
fn vignette_matches_direct_gradient() {
    for size in [(1920, 1080), (1080, 1920)] {
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        pm.fill(Color::from_rgba8(123, 220, 71, 191));
        let mut expected = pm.clone();
        paint_vignette(&mut expected, size);
        vignette(&mut pm, size);
        assert!(pm.data() == expected.data());
    }
}
