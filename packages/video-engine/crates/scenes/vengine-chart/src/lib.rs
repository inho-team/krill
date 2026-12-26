use vengine_core::{Error, Scene, SceneRenderer, ValidationError};
use vengine_text::TextEngine;

mod annot;
mod body;
mod draw;
mod extra;
mod gantt;
mod geo;
mod icon;
mod media;
mod morph;
mod moves;
mod paint;
mod ready;
mod scene;
mod series_extra;
mod shape_extra;
#[cfg(test)]
mod tests;

pub use body::validate_body;
pub use geo::{zoom_window, zoom_x};
pub use ready::{format_value, signed_label, signed_value};

use ready::Ready;

type Result<T> = std::result::Result<T, Error>;

/// Time for a bar to grow (seconds)
const GROW: f32 = 0.6;
/// Font size (px at 1080p)
const LABEL_PX: f32 = 32.0;
/// Legend of the grid (waffle) on landscape screens
const WAFFLE_LEGEND_PX: f32 = 44.0;
const VALUE_PX: f32 = 40.0;
/// Chart title and subtitle font sizes (px at 1080p) and the margin above the title (px at 16:9, a ratio of the screen height at 9:16)
const TITLE_PX: f32 = 64.0;
const SUBTITLE_PX: f32 = 36.0;
const TITLE_Y: f32 = 40.0;
const TALL_TITLE_Y: f32 = 0.1;
/// Gap between the title and the plot (px at 1080p)
const TITLE_GAP: f32 = 28.0;
/// Vertical center of the chart composition on portrait screens (9:16) (ratio of the screen height). Slightly above the middle so that it does not overlap the subtitles (at 62%)
const TALL_CENTER_Y: f32 = 0.44;
/// Left and right positions of the time axis (ratio of the frame width). 0.1 for the first event, 0.9 for the last.
const TIMELINE_X0: f32 = 0.1;
const TIMELINE_X1: f32 = 0.9;
/// Seat chart: time for all seats of one group to appear from left to right (seconds)
const SWEEP: f32 = 0.6;
/// Time for one seat or cell to pop out (seconds)
const POP: f32 = 0.18;
/// Inner radius of the seat chart (relative to 1 at the outside)
const HEMI_INNER: f32 = 0.4;
/// Upper limit of the number of seats or cells
const MAX_SEATS: f64 = 1000.0;
const MAX_CELLS: f64 = 2000.0;
/// Grid: gap between cells (px at 1080p), default number of columns, opacity of groups that are not highlighted
const CELL_GAP: f32 = 4.0;
const WAFFLE_COLS: usize = 20;
const DIMMED: f32 = 0.35;
/// Size of the center text (hemicycle `center`)
const CENTER_PX: f32 = 72.0;
/// Donut: outer radius (ratio of the composition box height), inner/outer radius ratio, height of the center (ratio of the composition box height)
const DONUT_R: f32 = 0.28;
const DONUT_HOLE: f32 = 0.65;
const DONUT_CY: f32 = 0.42;
/// Donut drill-down: time for a sub-slice to grow (seconds), distance the split slice is pulled out (ratio of the outer radius)
const DRILL_GROW: f32 = 0.5;
const PULL: f32 = 0.03;
/// Up/down bars (diverge): maximum number of rows, upper limit of the row height (px at 1080p), default up and down colors (Korean market convention: red for up, blue for down)
const DIVERGE_MAX_ROWS: usize = 14;
const DIVERGE_ROW_PX: f32 = 72.0;
/// Largest factor for growing the row height and text when there are few rows and vertical space is left
const DIVERGE_GROW_MAX: f32 = 1.6;
const UP_COLOR: [u8; 4] = [0xD9, 0x48, 0x3B, 255];
const DOWN_COLOR: [u8; 4] = [0x3D, 0x7B, 0xD9, 255];

/// Width of the diverge name column on a tight canvas (ratio of the plot width). Value text is gathered in one column on the right.
const DIVERGE_NAME_TIGHT: f32 = 0.3;

/// Scoreboard (tiles): maximum number, font sizes (px at 1080p), gap between tiles, inner margin, upper limit of the tile height
const TILES_MAX: usize = 6;
const TILE_LABEL_PX: f32 = 36.0;
const TILE_VALUE_PX: f32 = 96.0;
const TILE_VALUE_MIN_PX: f32 = 40.0;
const TILE_CHANGE_PX: f32 = 44.0;
const TILE_GAP: f32 = 32.0;
const TILE_PAD: f32 = 20.0;
const TILE_LINE_GAP: f32 = 6.0;
const TILE_MAX_H: f32 = 300.0;

/// Fonts that keep the minimum font size: all text layout goes through `layout` and never shrinks below `floor`.
pub(crate) struct Fonts {
    te: TextEngine,
    /// Minimum font size (px, 0 for no limit)
    pub floor: f32,
}

impl std::ops::Deref for Fonts {
    type Target = TextEngine;
    fn deref(&self) -> &TextEngine {
        &self.te
    }
}
pub struct ChartScene {
    scene: Scene,
    ready: Option<Ready>,
    extra: Option<(extra::Extra, Fonts)>,
    media: media::Media,
    /// Minimum font size (px, in this canvas's coordinates). No limit when 0
    min_px: f32,
}

impl ChartScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(ChartScene {
            scene: s.clone(),
            ready: None,
            extra: None,
            media: media::Media::default(),
            min_px: 0.0,
        })
    }
}
/// Vertical range the plot uses inside the composition box (ratio of the box height). With a title, the top end moves to below the title and the bottom end stays the same.
const PLOT_TOP: f32 = 0.08;
const PLOT_BOTTOM: f32 = 0.80;
/// On backgrounds brighter than this, the tile base is darkened (WCAG relative luminance).
const PANEL_DARKEN_LUMA: f32 = 0.03;
/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "chart",
    desc: "Charts (bar line share table timeline hemicycle waffle donut diverge tiles gantt scatter waterfall sankey area race multiples scale fill bubble slope dumbbell)",
    fields: &[
        vengine_core::kind::field("type", "string", true, "Chart type"),
        vengine_core::kind::field(
            "source",
            "string",
            true,
            "Source (validation error when empty)",
        ),
        vengine_core::kind::field(
            "image_mode",
            "top | silhouette",
            false,
            "Compares by a photo above the bar or by the height of the image itself",
        ),
        vengine_core::kind::field("transfer", "object", false, "Moves cells between discs"),
        vengine_core::kind::field(
            "backdrop",
            "{file or clip, rights, blur?, dim?}",
            false,
            "Photo or silent video behind the chart",
        ),
        vengine_core::kind::field("layout", "grid | disc | rings", false, "Grid layout"),
        vengine_core::kind::field("mask", "ship | stadium", false, "Grid outline"),
        vengine_core::kind::field("nodes", "array", false, "Nodes of a Sankey chart"),
        vengine_core::kind::field("links", "array", false, "Flows of a Sankey chart"),
        vengine_core::kind::field(
            "data",
            "[{label, value, ...}]",
            false,
            "Values. One of data, data_file and series (except timeline)",
        ),
        vengine_core::kind::field("data_file", "path", false, "CSV (header label,value)"),
        vengine_core::kind::field(
            "series",
            "[{name, data | data_file, color?, at?}]",
            false,
            "Several series for line",
        ),
        vengine_core::kind::field("unit", "string", false, "Unit of the values"),
        vengine_core::kind::field("title", "string", false, "Heading at the top left"),
        vengine_core::kind::field("subtitle", "string", false, "Small text below the title"),
        vengine_core::kind::field("highlight", "string", false, "One label to highlight"),
        vengine_core::kind::field(
            "reveal",
            "[{at, upto}]",
            false,
            "Reveals the first upto items in order",
        ),
        vengine_core::kind::field(
            "events",
            "[{date, label, at}]",
            false,
            "timeline events (required for timeline)",
        ),
        vengine_core::kind::field(
            "steps",
            "[{at, data, ...}]",
            false,
            "Morph steps (bar, diverge, line, share)",
        ),
        vengine_core::kind::field("annotations", "array", false, "Annotations (line, bar)"),
        vengine_core::kind::field(
            "labels",
            "\"last\"|\"all\"|integer array",
            false,
            "Points that get value text (line)",
        ),
        vengine_core::kind::field("y_min", "number", false, "Baseline value (line, bar)"),
        vengine_core::kind::field(
            "x_every",
            "integer",
            false,
            "Spacing of the names (line, bar)",
        ),
        vengine_core::kind::field(
            "zoom",
            "{at, from, to, dur?}",
            false,
            "Zoom into a range (line, bar)",
        ),
        vengine_core::kind::field(
            "baseline",
            "{value, label?}",
            false,
            "Reference line (line)",
        ),
        vengine_core::kind::field(
            "color_by_baseline",
            "boolean",
            false,
            "Colors above and below the reference line (line)",
        ),
        vengine_core::kind::field("drill", "{slice, steps}", false, "Splits a slice (donut)"),
        vengine_core::kind::field(
            "center",
            "string",
            false,
            "Large text in the center (hemicycle, donut)",
        ),
        vengine_core::kind::field("cols", "integer", false, "Number of grid columns (waffle)"),
        vengine_core::kind::field("icon", "string", false, "Cell shape (waffle)"),
        vengine_core::kind::field(
            "moves",
            "[{from, n?, to, at, dur?}]",
            false,
            "Moves dots (waffle): part of a group moves to an empty group or a box, or scatters",
        ),
        vengine_core::kind::field("milestones", "array", false, "Milestones (gantt)"),
        vengine_core::kind::field(
            "today",
            "value | {at_value, label?, at?}",
            false,
            "Today marker (gantt)",
        ),
        vengine_core::kind::field("up_color", "\"#RRGGBB\"", false, "Up color"),
        vengine_core::kind::field("down_color", "\"#RRGGBB\"", false, "Down color"),
        vengine_core::kind::field("decimals", "0–4", false, "Decimals of the values"),
        vengine_core::kind::field("change_unit", "string", false, "Change unit (table, tiles)"),
        vengine_core::kind::field(
            "change_decimals",
            "0–4",
            false,
            "Decimals of the change (table, tiles)",
        ),
        vengine_core::kind::field("arrows", "boolean", false, "▲/▼ for changes (table, tiles)"),
        vengine_core::kind::field(
            "shape",
            "line | arc | clock",
            false,
            "Scale shape (scale). Default line",
        ),
        vengine_core::kind::field(
            "orient",
            "horizontal | vertical",
            false,
            "Scale direction (scale with shape: line)",
        ),
        vengine_core::kind::field(
            "markers",
            "[{label, value, from?, at?, dur?}]",
            false,
            "1 to 4 markers (scale with shape: line)",
        ),
    ],
    example: r#"{"kind":"chart","lines":["n01"],"type":"bar","source":"통계청","data":[{"label":"가","value":1}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(ChartScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("chart", body)
}

pub mod cue_track;
