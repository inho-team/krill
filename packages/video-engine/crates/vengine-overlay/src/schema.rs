//! Table of `overlays` items shown by `vengine schema overlay`. The test below keeps it equal to the item model (`spec`).
use serde::Serialize;
use vengine_core::kind::{Field, field as f};

/// Description of one overlay kind
#[derive(Debug, Clone, Copy, Serialize)]
pub struct OverlayDef {
    pub name: &'static str,
    pub desc: &'static str,
    /// Fields other than the shared ones (`COMMON`)
    pub fields: &'static [Field],
    /// An item that passes the check (JSON)
    #[serde(skip)]
    pub example: &'static str,
}

/// Fields used by every kind
pub const COMMON: &[Field] = &[
    f("type", "string", true, "Overlay kind"),
    f(
        "at",
        "time",
        true,
        "When it appears. Seconds (number), \"n01.start+0.4\", \"n01.end-0.3\", \"n01@word\"",
    ),
    f(
        "until",
        "time",
        false,
        "When it starts to disappear (fades over 0.4 seconds). Without it, it stays until the end of the scene (episode overlays until the end of the video). The next text at the same place must start 0.4 seconds after this time to avoid overlapping",
    ),
    f(
        "dur",
        "seconds",
        false,
        "Time to appear (default 0.4, slate 0.6, tag 0.3). For line kinds, the drawing time (0.8); for count, the counting time (1.0)",
    ),
    f(
        "aspect",
        "\"16:9\"|\"9:16\"",
        false,
        "Drawn only at that aspect ratio",
    ),
    f(
        "follow_camera",
        "boolean",
        false,
        "Follows the camera movement of the photo. Only in overlays of image scenes",
    ),
];

const X: Field = f(
    "x",
    "0–1",
    true,
    "Horizontal position (ratio of the screen width). The reference point of align",
);
const Y: Field = f("y", "0–1", true, "Top (ratio of the screen height)");
const LEFT: Field = f("x", "0–1", true, "Left (ratio of the screen width)");
const ALIGN: Field = f(
    "align",
    "\"left\"|\"center\"|\"right\"",
    false,
    "Alignment relative to x (default left)",
);
const INK_W: Field = f(
    "ink",
    "\"w\"|\"y\"|\"r\"|\"g\"",
    false,
    "Text color: w default text color, y accent, r red, g muted (default w)",
);
const PANEL: Field = f(
    "box",
    "boolean",
    false,
    "Puts a panel behind the text (default false)",
);
const FX: Field = f(
    "fx",
    "\"type\"|\"glitch\"",
    false,
    "Enter effect. type prints one character at a time; glitch appears with a shake. dur is ignored when this is set",
);
const CPS: Field = f(
    "cps",
    "over 0, up to 100",
    false,
    "Typing speed (characters per second, default 14)",
);
const RECT: &[Field] = &[
    LEFT,
    Y,
    f(
        "w",
        "number",
        true,
        "Width (ratio of the screen width, greater than 0)",
    ),
    f(
        "h",
        "number",
        true,
        "Height (ratio of the screen height, greater than 0)",
    ),
    f(
        "ink",
        "\"w\"|\"y\"|\"r\"|\"g\"",
        false,
        "Line color (default y)",
    ),
];

/// List of overlay kinds (same order as `TYPES`)
pub const DEFS: &[OverlayDef] = &[
    OverlayDef {
        name: "text",
        desc: "Text at any position",
        fields: &[
            f("text", "string", true, "Text. \\n starts a new line"),
            X,
            Y,
            f(
                "px",
                "28 or more",
                false,
                "Font size (at 1080p, default 64)",
            ),
            INK_W,
            ALIGN,
            PANEL,
            FX,
            CPS,
        ],
        example: r#"{"type":"text","text":"1. 구멍 뚫기","x":0.05,"y":0.08,"px":44,"box":true,"at":"n01.start","until":"n01.end-0.4"}"#,
    },
    OverlayDef {
        name: "lower_third",
        desc: "Name tag at the bottom of the screen",
        fields: &[
            f("name", "string", true, "Name"),
            f("role", "string", false, "Job title or description"),
        ],
        example: r#"{"type":"lower_third","name":"홍길동","role":"연구원","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "slate",
        desc: "Large text on several lines, such as a time and place",
        fields: &[
            f(
                "lines",
                "array of strings",
                true,
                "The first line is large and the rest are small",
            ),
            f(
                "x",
                "0–1",
                false,
                "Horizontal position (default 0.5). The reference point of align",
            ),
            f("y", "0–1", false, "Top (default 0.4)"),
            f(
                "align",
                "\"left\"|\"center\"|\"right\"",
                false,
                "Alignment relative to x (default center)",
            ),
            f(
                "px",
                "28 or more",
                false,
                "First line size (at 1080p, default 64)",
            ),
            INK_W,
            PANEL,
            FX,
            CPS,
        ],
        example: r#"{"type":"slate","lines":["2019년 1월 3일","일본 도쿄"],"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "tag",
        desc: "Small label in a corner of the screen",
        fields: &[
            f(
                "text",
                "string",
                true,
                "Text. When the first word is a number, it gets the accent color",
            ),
            f(
                "corner",
                "\"tl\"|\"tr\"|\"bl\"|\"br\"",
                false,
                "Corner (default tr, top right)",
            ),
        ],
        example: r#"{"type":"tag","text":"자료 화면","corner":"tl","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "callout",
        desc: "Panel with a title and description",
        fields: &[
            f("title", "string", true, "Title"),
            f("sub", "string", false, "Description"),
            LEFT,
            Y,
            f(
                "w",
                "over 0, up to 1",
                false,
                "Panel width (ratio of the screen width, default 0.3)",
            ),
            f(
                "px",
                "28 or more",
                false,
                "Title size (at 1080p, default 72)",
            ),
            f(
                "sub_px",
                "28 or more",
                false,
                "Description size (at 1080p, default 36)",
            ),
            INK_W,
            f(
                "em",
                "string or array",
                false,
                "Phrases of the title to paint in the accent color. Write them exactly as they appear in the title",
            ),
        ],
        example: r#"{"type":"callout","title":"80%","sub":"설명","x":0.6,"y":0.1,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "box",
        desc: "Draws a rectangular outline",
        fields: RECT,
        example: r#"{"type":"box","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "circle",
        desc: "Draws an elliptical outline",
        fields: RECT,
        example: r#"{"type":"circle","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "strike",
        desc: "Draws a strikethrough",
        fields: RECT,
        example: r#"{"type":"strike","x":0.1,"y":0.1,"w":0.2,"h":0.1,"ink":"r","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "cross",
        desc: "Draws a cross",
        fields: RECT,
        example: r#"{"type":"cross","x":0.1,"y":0.1,"w":0.2,"h":0.2,"ink":"r","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "arrow",
        desc: "Draws an arrow",
        fields: &[
            f("from", "[x, y]", true, "Start point (0–1)"),
            f("to", "[x, y]", true, "End point with the arrowhead (0–1)"),
            f(
                "ink",
                "\"w\"|\"y\"|\"r\"|\"g\"",
                false,
                "Line color (default y)",
            ),
        ],
        example: r#"{"type":"arrow","from":[0.1,0.1],"to":[0.3,0.3],"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "image",
        desc: "Places and moves an image",
        fields: &[
            f(
                "file",
                "path",
                true,
                "Image file (relative to the episode.json folder)",
            ),
            f("rights", "string", true, "Basis for use"),
            LEFT,
            Y,
            f(
                "w",
                "number",
                true,
                "Box width (ratio of the screen width, greater than 0)",
            ),
            f(
                "h",
                "number",
                true,
                "Box height (ratio of the screen height, greater than 0). The image is fitted inside the box, keeping its aspect ratio",
            ),
            f(
                "keys",
                "[{at, x?, y?, w?, h?, rotate?, opacity?, dur?, ease?, aspect?}]",
                false,
                "Movements in time order. rotate is -720 to 720 degrees, opacity 0 to 1, dur up to 10 seconds (default 1), ease inout|linear|in|out|bounce. Omitted values stay as they are",
            ),
        ],
        example: r#"{"type":"image","file":"logo.png","rights":"직접 제작","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start","keys":[{"at":"n01.start+1","x":0.6}]}"#,
    },
    OverlayDef {
        name: "count",
        desc: "Counts a number",
        fields: &[
            f("to", "number", true, "End number"),
            f("from", "number", false, "Start number (default 0)"),
            f(
                "style",
                "\"ease\"|\"roll\"",
                false,
                "With ease the value changes smoothly; with roll each digit cell rolls over (default ease)",
            ),
            f("decimals", "0–4", false, "Decimal places (default 0)"),
            f(
                "prefix",
                "string",
                false,
                "Text put before it ($ and so on)",
            ),
            f("unit", "string", false, "Unit put after it"),
            X,
            Y,
            f(
                "px",
                "28 or more",
                false,
                "Font size (at 1080p, default 120)",
            ),
            INK_W,
            ALIGN,
            PANEL,
        ],
        example: r#"{"type":"count","to":1200,"unit":"명","x":0.5,"y":0.4,"align":"center","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "band",
        desc: "Text band across the screen",
        fields: &[
            f("text", "string", true, "Text"),
            f(
                "position",
                "\"top\"|\"bottom\"",
                false,
                "Band position (default top)",
            ),
            f(
                "px",
                "28 or more",
                false,
                "Font size (at 1080p, default 60)",
            ),
            INK_W,
        ],
        example: r#"{"type":"band","text":"왜 바뀌었을까?","at":"n01.start","until":"n01.end"}"#,
    },
    OverlayDef {
        name: "receipt",
        desc: "Receipt whose items print line by line",
        fields: &[
            f("title", "string", true, "Title"),
            f("subtitle", "string", false, "Small title"),
            f(
                "rows",
                "[{label, value, at, strong?}]",
                true,
                "1–8 lines. Printed in at order; with strong true, a line is written in bold as the total",
            ),
            LEFT,
            Y,
            f(
                "w",
                "over 0, up to 1",
                false,
                "Paper width (ratio of the screen width, default 0.34)",
            ),
            f(
                "px",
                "28 or more",
                false,
                "Font size (at 1080p, default 40)",
            ),
        ],
        example: r#"{"type":"receipt","title":"견적","rows":[{"label":"재료비","value":"3만 원","at":"n01.start+0.5"}],"x":0.1,"y":0.1,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "search",
        desc: "Typing into a search box",
        fields: &[
            f("text", "string", true, "Search text"),
            f(
                "next",
                "{text, at}",
                false,
                "Search text typed next, after erasing the previous one from at",
            ),
            LEFT,
            Y,
            f(
                "w",
                "over 0, up to 1",
                false,
                "Search box width (ratio of the screen width, default 0.5)",
            ),
            f(
                "px",
                "28 or more",
                false,
                "Font size (at 1080p, default 52)",
            ),
            CPS,
        ],
        example: r#"{"type":"search","text":"플랜지 규격","x":0.25,"y":0.3,"at":"n01.start"}"#,
    },
];

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::{Value, json};

    use super::*;
    use crate::{TYPES, validate};

    fn example(d: &OverlayDef) -> Value {
        serde_json::from_str(d.example).unwrap_or_else(|e| panic!("{}: {e}", d.name))
    }

    #[test]
    fn table_lists_every_type_and_examples_pass() {
        let listed: Vec<&str> = DEFS.iter().map(|d| d.name).collect();
        assert_eq!(listed.join(", "), TYPES);
        for d in DEFS {
            let v = example(d);
            assert_eq!(v["type"], d.name);
            assert_eq!(validate(&json!([v])), Vec::<String>::new(), "{}", d.name);
        }
    }

    /// Given an unknown field, serde lists every field it accepts. That list and the table must match.
    #[test]
    fn table_fields_match_the_parser() {
        for d in DEFS {
            let mut v = example(d);
            v["zz"] = json!(1);
            let message = validate(&json!([v])).join("\n");
            let expected = message
                .split_once("expected one of ")
                .unwrap_or_else(|| panic!("{}: {message}", d.name))
                .1;
            let accepted: BTreeSet<&str> = expected.split('`').skip(1).step_by(2).collect();
            // type, aspect and follow_camera are read separately before the item model gets the value.
            let table: BTreeSet<&str> = d
                .fields
                .iter()
                .map(|x| x.name)
                .chain(["at", "until", "dur"])
                .collect();
            assert_eq!(accepted, table, "{}", d.name);
        }
    }

    #[test]
    fn required_marks_match_the_parser() {
        for d in DEFS {
            for x in COMMON.iter().chain(d.fields) {
                let mut v = example(d);
                v.as_object_mut().unwrap().remove(x.name);
                let ok = validate(&json!([v])).is_empty();
                assert_eq!(ok, !x.required, "{}.{}", d.name, x.name);
            }
        }
    }
}
