use serde_json::{Value, json};

pub use vengine_core::kind::Field;

use vengine_core::kind::field as f;
use vengine_overlay::schema as overlay;

pub const DOC: &str = "vengine schema <kind> --json";

pub const EPISODE: &[Field] = &[
    f(
        "channel",
        "string",
        true,
        "Channel name. Reads <channel>.toml in the theme folder, or uses the built-in theme when there is none",
    ),
    f(
        "format",
        "{aspect, fps}",
        true,
        "aspect \"16:9\" (1920×1080) | \"9:16\" (1080×1920), fps usually 30",
    ),
    f(
        "timing",
        "{lead_in, gap, add_gap, outro}",
        false,
        "New episodes set lead_in to 0, and shorts set outro to 0 as well. When omitted, the old defaults of 0.6 and 2.2 seconds are used. gap (seconds) is added only when add_gap is true",
    ),
    f("lines", "array", true, "Sentences (`vengine schema line`)"),
    f(
        "scenes",
        "array",
        true,
        "Scenes (`vengine schema scene`; per kind, `vengine schema <kind>`)",
    ),
    f(
        "audio",
        "{bgm?, sfx[]}",
        false,
        "bgm {file, from, to, gain_db?, duck_db?, rights}, sfx [{file, at, gain_db?, rights}]",
    ),
    f(
        "audio_dir",
        "path",
        false,
        "Folder of the sentence WAVs (relative to the JSON folder, default audio/). render --audio takes precedence",
    ),
    f(
        "base_dir",
        "path",
        false,
        "Base folder for relative asset paths (default: the JSON folder)",
    ),
    f(
        "overlays",
        "array",
        false,
        "Overlays that cross scene boundaries (`vengine schema overlay`)",
    ),
];

pub const LINE: &[Field] = &[
    f("id", "string", true, "From n01. Must be unique"),
    f(
        "narration",
        "string",
        true,
        "Narration text, written as it is read aloud",
    ),
    f(
        "caption",
        "[[text, color], ...]",
        false,
        "Subtitle pieces. Color w|y|r|g. When empty, narration is the subtitle",
    ),
    f(
        "question",
        "\"main\"|\"sub\"",
        false,
        "Question-answer structure. main is the one question in the first 3 seconds; a full video with 7 or more sentences has at least 3 subs; the sentence after a sub is its answer",
    ),
    f(
        "beat",
        "string",
        false,
        "Role in the story: hook|context|person|event|issue|evidence|counter|compare|outlook|close. Inherited from the previous sentence when omitted",
    ),
];

pub const SCENE: &[Field] = &[
    f("kind", "string", true, "Scene kind (listed below)"),
    f(
        "lines",
        "array of sentence ids",
        true,
        "Sentences it covers. Consecutive in script order, without overlap. Only title leaves it empty",
    ),
    f(
        "credit_detail",
        "string",
        false,
        "Original URL, license and changes to publish for the ending credit",
    ),
    f(
        "credit_inline",
        "boolean",
        false,
        "Shows the material's credit in the scene itself too, besides the ending and the description (default false)",
    ),
    f(
        "signature",
        "boolean",
        false,
        "The 1.6-second signature of older episodes. Omit it in new episodes.",
    ),
    f(
        "screen",
        "string",
        false,
        "Screen catalog number (S-0001). This engine accepts the value but does not check it",
    ),
    f(
        "overlays",
        "array",
        false,
        "Text, labels and emphasis above the scene and below the subtitles (every kind). For items see `vengine schema overlay`",
    ),
    f(
        "transition",
        "{type, dur?, part?}",
        false,
        "Not allowed on the first scene. Use one of dissolve|dip_black|dip_white|zoom|slide|glitch|page|book. dur is over 0 and up to 1.0 seconds; book allows up to 4.0 seconds. part is a part number used only by book.",
    ),
];

fn fields_json(fs: &[Field]) -> Value {
    serde_json::to_value(fs).unwrap_or(Value::Null)
}

fn find(kind: &str) -> Result<Value, String> {
    match kind {
        "episode" => Ok(json!({"name": "episode", "fields": fields_json(EPISODE)})),
        "line" | "lines" => Ok(json!({"name": "line", "fields": fields_json(LINE)})),
        "scene" | "scenes" => Ok(json!({"name": "scene", "fields": fields_json(SCENE), "kinds": crate::registry::kinds().iter().map(|k| k.name).collect::<Vec<_>>()})),
        "overlay" | "overlays" => Ok(overlay_json()),
        k => crate::registry::kinds()
            .iter()
            .find(|x| x.name == k)
            .map(|x| {
                json!({"name": x.name, "desc": x.desc, "common": fields_json(SCENE), "fields": fields_json(x.fields),
                       "example": serde_json::from_str::<Value>(x.example).unwrap_or(Value::Null)})
            })
            .ok_or_else(|| unknown(k)),
    }
}

fn unknown(kind: &str) -> String {
    format!(
        "unknown kind: {kind} (episode, line, scene, overlay, {})",
        names()
    )
}

fn overlay_json() -> Value {
    let types: Vec<Value> = overlay::DEFS
        .iter()
        .map(|d| {
            json!({"name": d.name, "desc": d.desc, "fields": fields_json(d.fields),
                   "example": serde_json::from_str::<Value>(d.example).unwrap_or(Value::Null)})
        })
        .collect();
    json!({"name": "overlay", "desc": "Items of overlays in the episode and scenes. For each type, use common together with fields",
           "common": fields_json(overlay::COMMON), "types": types})
}

fn names() -> String {
    crate::registry::kinds()
        .iter()
        .map(|k| k.name)
        .collect::<Vec<_>>()
        .join(", ")
}

/// `--json`: only the given kind, or everything when none is given.
pub fn to_json(kind: Option<&str>) -> Result<Value, String> {
    match kind {
        Some(k) => find(k),
        None => Ok(json!({
            "episode": fields_json(EPISODE),
            "line": fields_json(LINE),
            "scene": fields_json(SCENE),
            "kinds": crate::registry::kinds().iter().map(|k| json!({"name": k.name, "desc": k.desc, "fields": fields_json(k.fields),
                "example": serde_json::from_str::<Value>(k.example).unwrap_or(Value::Null)})).collect::<Vec<_>>(),
            "doc": DOC,
        })),
    }
}

fn table(title: &str, fs: &[Field]) -> String {
    let w = fs.iter().map(|x| x.name.chars().count()).max().unwrap_or(0);
    let mut s = format!("{title}\n");
    for x in fs {
        let pad = " ".repeat(w - x.name.chars().count());
        s.push_str(&format!(
            "  {}{pad}  {}  {}  {}\n",
            x.name,
            if x.required { "required" } else { "optional" },
            x.ty,
            x.desc
        ));
    }
    s
}

/// Converts the schema of a scene kind to readable text.
pub fn to_text(kind: Option<&str>) -> Result<String, String> {
    let mut s = String::new();
    match kind {
        None => {
            s.push_str(&table("episode (top level)", EPISODE));
            s.push('\n');
            s.push_str(&table("line (items of lines)", LINE));
            s.push('\n');
            s.push_str(&table("scene (shared by scenes)", SCENE));
            s.push_str("\nScene kinds (see the fields with `vengine schema <kind>`)\n");
            for k in crate::registry::kinds() {
                s.push_str(&format!("  {:<9} {}\n", k.name, k.desc));
            }
        }
        Some("episode") => s.push_str(&table("episode (top level)", EPISODE)),
        Some("line" | "lines") => s.push_str(&table("line (items of lines)", LINE)),
        Some("scene" | "scenes") => s.push_str(&table("scene (shared by scenes)", SCENE)),
        Some("overlay" | "overlays") => {
            s.push_str(&table(
                "overlay (shared by items of overlays)",
                overlay::COMMON,
            ));
            for d in overlay::DEFS {
                s.push('\n');
                s.push_str(&table(&format!("{} — {}", d.name, d.desc), d.fields));
                s.push_str(&format!("  example  {}\n", d.example));
            }
        }
        Some(k) => {
            let x = crate::registry::kinds()
                .iter()
                .find(|x| x.name == k)
                .ok_or_else(|| unknown(k))?;
            s.push_str(&table(
                &format!(
                    "{} — {} (besides the shared scene fields kind, lines, signature, screen, overlays, transition)",
                    x.name, x.desc
                ),
                x.fields,
            ));
            s.push_str(&format!("\nexample\n  {}\n", x.example));
        }
    }
    s.push_str(&format!("\nDetails of nested items: {DOC}\n"));
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn names(fs: &[Field]) -> BTreeSet<&'static str> {
        fs.iter().map(|f| f.name).collect()
    }

    /// Top-level and sentence fields in the table = keys of the serialized model. Adding or removing a model field is caught here.
    #[test]
    fn episode_and_line_tables_match_model() {
        let ep: vengine_core::Episode = serde_json::from_value(json!({
            "channel": "c", "format": {"aspect": "16:9", "fps": 30}, "timing": {},
            "lines": [{"id": "n01", "narration": "가", "caption": [["가", "w"]], "question": "main", "beat": "hook"}],
            "scenes": [], "audio": {"sfx": []}, "audio_dir": "a", "base_dir": "b", "overlays": [{}],
        }))
        .unwrap();
        let v = serde_json::to_value(&ep).unwrap();
        let keys: BTreeSet<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, names(EPISODE));
        let lkeys: BTreeSet<&str> = v["lines"][0]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(lkeys, names(LINE));
        let sc: vengine_core::Scene = serde_json::from_value(
            json!({"kind": "card", "lines": [], "signature": true, "screen": "S-0001"}),
        )
        .unwrap();
        let v = serde_json::to_value(&sc).unwrap();
        let skeys: BTreeSet<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        assert!(skeys.is_subset(&names(SCENE)), "{skeys:?}");
    }

    #[test]
    fn kinds_are_unique_and_examples_parse() {
        let mut seen = BTreeSet::new();
        for k in crate::registry::kinds() {
            assert!(seen.insert(k.name), "duplicate kind {}", k.name);
            let v: Value =
                serde_json::from_str(k.example).unwrap_or_else(|e| panic!("{}: {e}", k.name));
            assert_eq!(v["kind"], k.name);
            let body = v.as_object().unwrap();
            for f in k.fields.iter().filter(|f| f.required) {
                assert!(
                    body.contains_key(f.name),
                    "the {} example lacks required field {}",
                    k.name,
                    f.name
                );
            }
        }
        assert!(to_text(Some("없는종류")).is_err());
        assert!(to_text(None).unwrap().contains("chart"));
        assert!(to_text(Some("없는종류")).unwrap_err().contains("overlay"));
        assert_eq!(to_json(Some("map")).unwrap()["fields"][0]["name"], "camera");
    }

    #[test]
    fn overlay_schema_shows_every_type() {
        for name in ["overlay", "overlays"] {
            let v = to_json(Some(name)).unwrap();
            assert_eq!(v["name"], "overlay");
            assert_eq!(v["common"][1]["name"], "at");
            let types = v["types"].as_array().unwrap();
            assert_eq!(types.len(), overlay::DEFS.len());
            assert_eq!(types[0]["name"], "text");
            assert_eq!(types[0]["example"]["type"], "text");
            let text = to_text(Some(name)).unwrap();
            assert!(overlay::DEFS.iter().all(|d| text.contains(d.name)));
        }
    }
}
