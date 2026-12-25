use serde_json::{Value, json};

pub use vengine_core::kind::Field;

use vengine_core::kind::field as f;
use vengine_overlay::schema as overlay;

pub const DOC: &str = "vengine schema <종류> --json";

pub const EPISODE: &[Field] = &[
    f(
        "channel",
        "문자열",
        true,
        "채널 이름. 테마 폴더의 <channel>.toml을 읽고, 없으면 내장 테마를 쓴다",
    ),
    f(
        "format",
        "{aspect, fps}",
        true,
        "aspect \"16:9\"(1920×1080) | \"9:16\"(1080×1920), fps 보통 30",
    ),
    f(
        "timing",
        "{lead_in, gap, add_gap, outro}",
        false,
        "새 회차는 lead_in을 0으로 지정하고 쇼츠는 outro도 0으로 둔다. 생략하면 기존 기본값 0.6초와 2.2초를 쓴다. add_gap이 true일 때만 gap(초)을 더한다",
    ),
    f("lines", "배열", true, "문장(`vengine schema line`)"),
    f(
        "scenes",
        "배열",
        true,
        "장면(`vengine schema scene`, 종류별 `vengine schema <kind>`)",
    ),
    f(
        "audio",
        "{bgm?, sfx[]}",
        false,
        "bgm {file, from, to, gain_db?, duck_db?, rights}, sfx [{file, at, gain_db?, rights}]",
    ),
    f(
        "audio_dir",
        "경로",
        false,
        "문장별 WAV 폴더(JSON 폴더 기준, 기본 audio/). render --audio가 우선",
    ),
    f(
        "base_dir",
        "경로",
        false,
        "상대 에셋 경로의 기준 폴더(기본 JSON 폴더)",
    ),
    f(
        "overlays",
        "배열",
        false,
        "장면 경계를 넘는 오버레이(`vengine schema overlay`)",
    ),
];

pub const LINE: &[Field] = &[
    f("id", "문자열", true, "n01부터. 중복 불가"),
    f("narration", "문자열", true, "읽는 대로 쓴 낭독문"),
    f(
        "caption",
        "[[글, 색], ...]",
        false,
        "자막 조각. 색 w|y|r|g. 비우면 narration이 자막",
    ),
    f(
        "question",
        "\"main\"|\"sub\"",
        false,
        "질문-답 구조. main은 첫 3초 질문 하나, 7문장 이상 본편의 sub는 3개 이상, sub 다음 문장은 답",
    ),
    f(
        "beat",
        "문자열",
        false,
        "전개 역할 hook|context|person|event|issue|evidence|counter|compare|outlook|close. 없으면 앞 문장에서 이어받는다",
    ),
];

pub const SCENE: &[Field] = &[
    f("kind", "문자열", true, "장면 종류(아래 목록)"),
    f(
        "lines",
        "문장 id 배열",
        true,
        "맡는 문장. 대본 순서상 연속·겹침 없음. title만 비운다",
    ),
    f(
        "credit_detail",
        "문자열",
        false,
        "엔딩 credit에 대응하는 공개용 원본 URL·라이선스·변경 사항",
    ),
    f(
        "credit_inline",
        "불리언",
        false,
        "자료의 credit을 엔딩과 설명란 외에 해당 장면에도 표시한다(기본 false)",
    ),
    f(
        "signature",
        "불리언",
        false,
        "기존 회차의 1.6초 시그니처다. 새 회차에서는 생략한다.",
    ),
    f(
        "screen",
        "문자열",
        false,
        "화면 목록 번호(S-0001). 이 엔진은 값을 받기만 하고 검사하지 않는다",
    ),
    f(
        "overlays",
        "배열",
        false,
        "장면 위·자막 아래 글자·표지·강조(모든 종류). 항목은 `vengine schema overlay`",
    ),
    f(
        "transition",
        "{type, dur?, part?}",
        false,
        "첫 장면에는 쓸 수 없습니다. dissolve|dip_black|dip_white|zoom|slide|glitch|page|book 중 하나를 씁니다. dur은 0초 초과 1.0초 이하이며 book은 4.0초까지 허용합니다. part는 book에서만 쓰는 부 번호입니다.",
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
        "알 수 없는 종류: {kind} (episode, line, scene, overlay, {})",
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
    json!({"name": "overlay", "desc": "episode와 장면의 overlays 항목. 종류(type)마다 common과 fields를 함께 쓴다",
           "common": fields_json(overlay::COMMON), "types": types})
}

fn names() -> String {
    crate::registry::kinds()
        .iter()
        .map(|k| k.name)
        .collect::<Vec<_>>()
        .join(", ")
}

/// `--json`: 종류를 주면 그 종류만, 없으면 전체.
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
            if x.required { "필수" } else { "선택" },
            x.ty,
            x.desc
        ));
    }
    s
}

/// 장면 종류 kind의 스키마를 읽기 쉬운 텍스트로 변환한다.
pub fn to_text(kind: Option<&str>) -> Result<String, String> {
    let mut s = String::new();
    match kind {
        None => {
            s.push_str(&table("episode(최상위)", EPISODE));
            s.push('\n');
            s.push_str(&table("line(lines 항목)", LINE));
            s.push('\n');
            s.push_str(&table("scene(장면 공통)", SCENE));
            s.push_str("\n장면 종류(`vengine schema <종류>`로 필드를 본다)\n");
            for k in crate::registry::kinds() {
                s.push_str(&format!("  {:<9} {}\n", k.name, k.desc));
            }
        }
        Some("episode") => s.push_str(&table("episode(최상위)", EPISODE)),
        Some("line" | "lines") => s.push_str(&table("line(lines 항목)", LINE)),
        Some("scene" | "scenes") => s.push_str(&table("scene(장면 공통)", SCENE)),
        Some("overlay" | "overlays") => {
            s.push_str(&table("overlay(overlays 항목 공통)", overlay::COMMON));
            for d in overlay::DEFS {
                s.push('\n');
                s.push_str(&table(&format!("{} — {}", d.name, d.desc), d.fields));
                s.push_str(&format!("  예시  {}\n", d.example));
            }
        }
        Some(k) => {
            let x = crate::registry::kinds()
                .iter()
                .find(|x| x.name == k)
                .ok_or_else(|| unknown(k))?;
            s.push_str(&table(
                &format!(
                    "{} — {} (장면 공통 필드 kind·lines·signature·screen·overlays·transition 외)",
                    x.name, x.desc
                ),
                x.fields,
            ));
            s.push_str(&format!("\n예시\n  {}\n", x.example));
        }
    }
    s.push_str(&format!("\n하위 항목 세부: {DOC}\n"));
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn names(fs: &[Field]) -> BTreeSet<&'static str> {
        fs.iter().map(|f| f.name).collect()
    }

    /// 표의 최상위·문장 필드 = 모델을 직렬화한 키. 모델에 필드를 더하거나 빼면 여기서 걸린다.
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
            assert!(seen.insert(k.name), "중복 종류 {}", k.name);
            let v: Value =
                serde_json::from_str(k.example).unwrap_or_else(|e| panic!("{}: {e}", k.name));
            assert_eq!(v["kind"], k.name);
            let body = v.as_object().unwrap();
            for f in k.fields.iter().filter(|f| f.required) {
                assert!(
                    body.contains_key(f.name),
                    "{} 예시에 필수 필드 {}가 없다",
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
