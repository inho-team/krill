use crate::{Fonts, series_extra, shape_extra};
use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, TextBox};

#[derive(Clone, Copy)]
pub(crate) enum Extra {
    Series,
    Shape,
}

impl Extra {
    pub(crate) fn kind(v: &Value) -> Option<Self> {
        match v["type"].as_str()? {
            "scatter" | "waterfall" | "sankey" | "area" | "race" | "multiples" => {
                Some(Self::Series)
            }
            "scale" | "fill" | "bubble" | "slope" | "dumbbell" => Some(Self::Shape),
            _ => None,
        }
    }

    pub(crate) fn validate(self, v: &Value) -> Vec<String> {
        match self {
            Self::Series => series_extra::validate(v),
            Self::Shape => shape_extra::validate(v),
        }
    }

    pub(crate) fn draw(
        self,
        body: &Value,
        pm: &mut Pixmap,
        ctx: &DrawCtx,
        log: &mut Vec<TextBox>,
        fonts: &Fonts,
    ) {
        match self {
            Self::Series => series_extra::draw(body, pm, ctx, log, fonts),
            Self::Shape => shape_extra::draw(body, pm, ctx, log, fonts),
        }
    }
}

pub(crate) fn shaped_grid(v: &Value) -> bool {
    v["type"] == "waffle"
        && (v.get("mask").is_some() || v.get("layout").is_some_and(|l| l != "grid"))
}
