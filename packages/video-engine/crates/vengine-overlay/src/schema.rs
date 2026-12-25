//! `vengine schema overlay`가 보여 주는 `overlays` 항목 표. 항목 모델(`spec`)과 같은지는 아래 시험이 지킨다.
use serde::Serialize;
use vengine_core::kind::{Field, field as f};

/// 오버레이 종류 하나의 설명
#[derive(Debug, Clone, Copy, Serialize)]
pub struct OverlayDef {
    pub name: &'static str,
    pub desc: &'static str,
    /// 공통 필드(`COMMON`) 밖의 필드
    pub fields: &'static [Field],
    /// 검사를 통과하는 항목(JSON)
    #[serde(skip)]
    pub example: &'static str,
}

/// 모든 종류에 쓰는 필드
pub const COMMON: &[Field] = &[
    f("type", "문자열", true, "오버레이 종류"),
    f(
        "at",
        "시각",
        true,
        "나타나는 시각. 초(숫자), \"n01.start+0.4\", \"n01.end-0.3\", \"n01@단어\"",
    ),
    f(
        "until",
        "시각",
        false,
        "사라지기 시작하는 시각(0.4초 동안 흐려진다). 없으면 장면 끝까지(episode의 overlays는 영상 끝까지). 같은 자리의 다음 글자는 이 시각보다 0.4초 뒤에 시작해야 겹치지 않는다",
    ),
    f(
        "dur",
        "초",
        false,
        "나타나는 시간(기본 0.4, slate 0.6, tag 0.3). 선 종류는 긋는 시간(0.8), count는 세는 시간(1.0)",
    ),
    f(
        "aspect",
        "\"16:9\"|\"9:16\"",
        false,
        "그 화면 비율에서만 그린다",
    ),
    f(
        "follow_camera",
        "불리언",
        false,
        "사진의 카메라 움직임을 따라간다. image 장면의 overlays에서만 쓴다",
    ),
];

const X: Field = f(
    "x",
    "0–1",
    true,
    "가로 자리(화면 너비 비율). align의 기준점",
);
const Y: Field = f("y", "0–1", true, "위 끝(화면 높이 비율)");
const LEFT: Field = f("x", "0–1", true, "왼쪽 끝(화면 너비 비율)");
const ALIGN: Field = f(
    "align",
    "\"left\"|\"center\"|\"right\"",
    false,
    "x를 기준으로 한 정렬(기본 left)",
);
const INK_W: Field = f(
    "ink",
    "\"w\"|\"y\"|\"r\"|\"g\"",
    false,
    "글자색: w 기본 글자색, y 강조색, r 빨강, g 차분한 색(기본 w)",
);
const PANEL: Field = f("box", "불리언", false, "글자 뒤에 판을 깐다(기본 false)");
const FX: Field = f(
    "fx",
    "\"type\"|\"glitch\"",
    false,
    "등장 효과. type은 한 글자씩 찍고, glitch는 흔들리며 나타난다. 쓰면 dur은 무시한다",
);
const CPS: Field = f(
    "cps",
    "0 초과 100 이하",
    false,
    "한 글자씩 찍는 속도(초당 글자 수, 기본 14)",
);
const RECT: &[Field] = &[
    LEFT,
    Y,
    f("w", "숫자", true, "너비(화면 너비 비율, 0보다 크다)"),
    f("h", "숫자", true, "높이(화면 높이 비율, 0보다 크다)"),
    f("ink", "\"w\"|\"y\"|\"r\"|\"g\"", false, "선 색(기본 y)"),
];

/// 오버레이 종류 목록(`TYPES`와 같은 순서)
pub const DEFS: &[OverlayDef] = &[
    OverlayDef {
        name: "text",
        desc: "자유 위치 글자",
        fields: &[
            f("text", "문자열", true, "글자. \\n으로 줄을 바꾼다"),
            X,
            Y,
            f("px", "28 이상", false, "글자 크기(1080p 기준, 기본 64)"),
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
        desc: "화면 아래 이름표",
        fields: &[
            f("name", "문자열", true, "이름"),
            f("role", "문자열", false, "직함이나 설명"),
        ],
        example: r#"{"type":"lower_third","name":"홍길동","role":"연구원","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "slate",
        desc: "때와 장소처럼 여러 줄로 쓰는 큰 글자",
        fields: &[
            f(
                "lines",
                "문자열 배열",
                true,
                "첫 줄은 크게, 나머지는 작게 쓴다",
            ),
            f("x", "0–1", false, "가로 자리(기본 0.5). align의 기준점"),
            f("y", "0–1", false, "위 끝(기본 0.4)"),
            f(
                "align",
                "\"left\"|\"center\"|\"right\"",
                false,
                "x를 기준으로 한 정렬(기본 center)",
            ),
            f("px", "28 이상", false, "첫 줄 크기(1080p 기준, 기본 64)"),
            INK_W,
            PANEL,
            FX,
            CPS,
        ],
        example: r#"{"type":"slate","lines":["2019년 1월 3일","일본 도쿄"],"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "tag",
        desc: "화면 구석의 작은 표지",
        fields: &[
            f(
                "text",
                "문자열",
                true,
                "글자. 첫 어절이 숫자면 강조색으로 칠한다",
            ),
            f(
                "corner",
                "\"tl\"|\"tr\"|\"bl\"|\"br\"",
                false,
                "구석(기본 tr, 오른쪽 위)",
            ),
        ],
        example: r#"{"type":"tag","text":"자료 화면","corner":"tl","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "callout",
        desc: "제목과 설명을 담은 판",
        fields: &[
            f("title", "문자열", true, "제목"),
            f("sub", "문자열", false, "설명"),
            LEFT,
            Y,
            f(
                "w",
                "0 초과 1 이하",
                false,
                "판 너비(화면 너비 비율, 기본 0.3)",
            ),
            f("px", "28 이상", false, "제목 크기(1080p 기준, 기본 72)"),
            f("sub_px", "28 이상", false, "설명 크기(1080p 기준, 기본 36)"),
            INK_W,
            f(
                "em",
                "문자열 또는 배열",
                false,
                "제목에서 강조색으로 칠할 구절. 제목에 있는 그대로 적는다",
            ),
        ],
        example: r#"{"type":"callout","title":"80%","sub":"설명","x":0.6,"y":0.1,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "box",
        desc: "네모 테두리를 긋는다",
        fields: RECT,
        example: r#"{"type":"box","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "circle",
        desc: "타원 테두리를 긋는다",
        fields: RECT,
        example: r#"{"type":"circle","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "strike",
        desc: "취소선을 긋는다",
        fields: RECT,
        example: r#"{"type":"strike","x":0.1,"y":0.1,"w":0.2,"h":0.1,"ink":"r","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "cross",
        desc: "가위표를 긋는다",
        fields: RECT,
        example: r#"{"type":"cross","x":0.1,"y":0.1,"w":0.2,"h":0.2,"ink":"r","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "arrow",
        desc: "화살표를 긋는다",
        fields: &[
            f("from", "[x, y]", true, "시작점(0–1)"),
            f("to", "[x, y]", true, "화살촉이 있는 끝점(0–1)"),
            f("ink", "\"w\"|\"y\"|\"r\"|\"g\"", false, "선 색(기본 y)"),
        ],
        example: r#"{"type":"arrow","from":[0.1,0.1],"to":[0.3,0.3],"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "image",
        desc: "그림을 얹고 움직인다",
        fields: &[
            f("file", "경로", true, "그림 파일(episode.json 폴더 기준)"),
            f("rights", "문자열", true, "사용 근거"),
            LEFT,
            Y,
            f("w", "숫자", true, "상자 너비(화면 너비 비율, 0보다 크다)"),
            f(
                "h",
                "숫자",
                true,
                "상자 높이(화면 높이 비율, 0보다 크다). 그림은 비율을 지켜 상자 안에 맞춘다",
            ),
            f(
                "keys",
                "[{at, x?, y?, w?, h?, rotate?, opacity?, dur?, ease?, aspect?}]",
                false,
                "시각 순서로 적는 움직임. rotate는 -720~720도, opacity는 0~1, dur은 10초까지(기본 1), ease는 inout|linear|in|out|bounce. 생략한 값은 그대로 둔다",
            ),
        ],
        example: r#"{"type":"image","file":"logo.png","rights":"직접 제작","x":0.1,"y":0.1,"w":0.2,"h":0.2,"at":"n01.start","keys":[{"at":"n01.start+1","x":0.6}]}"#,
    },
    OverlayDef {
        name: "count",
        desc: "숫자를 센다",
        fields: &[
            f("to", "숫자", true, "끝 숫자"),
            f("from", "숫자", false, "시작 숫자(기본 0)"),
            f(
                "style",
                "\"ease\"|\"roll\"",
                false,
                "ease는 값이 부드럽게 바뀌고, roll은 칸마다 넘어간다(기본 ease)",
            ),
            f("decimals", "0–4", false, "소수 자릿수(기본 0)"),
            f("prefix", "문자열", false, "앞에 붙이는 글자($ 등)"),
            f("unit", "문자열", false, "뒤에 붙이는 단위"),
            X,
            Y,
            f("px", "28 이상", false, "글자 크기(1080p 기준, 기본 120)"),
            INK_W,
            ALIGN,
            PANEL,
        ],
        example: r#"{"type":"count","to":1200,"unit":"명","x":0.5,"y":0.4,"align":"center","at":"n01.start"}"#,
    },
    OverlayDef {
        name: "band",
        desc: "화면을 가로지르는 띠 글자",
        fields: &[
            f("text", "문자열", true, "글자"),
            f(
                "position",
                "\"top\"|\"bottom\"",
                false,
                "띠의 자리(기본 top)",
            ),
            f("px", "28 이상", false, "글자 크기(1080p 기준, 기본 60)"),
            INK_W,
        ],
        example: r#"{"type":"band","text":"왜 바뀌었을까?","at":"n01.start","until":"n01.end"}"#,
    },
    OverlayDef {
        name: "receipt",
        desc: "항목이 한 줄씩 찍히는 영수증",
        fields: &[
            f("title", "문자열", true, "제목"),
            f("subtitle", "문자열", false, "작은 제목"),
            f(
                "rows",
                "[{label, value, at, strong?}]",
                true,
                "1–8줄. at 순서로 찍고, strong이 true면 합계 줄로 굵게 쓴다",
            ),
            LEFT,
            Y,
            f(
                "w",
                "0 초과 1 이하",
                false,
                "종이 너비(화면 너비 비율, 기본 0.34)",
            ),
            f("px", "28 이상", false, "글자 크기(1080p 기준, 기본 40)"),
        ],
        example: r#"{"type":"receipt","title":"견적","rows":[{"label":"재료비","value":"3만 원","at":"n01.start+0.5"}],"x":0.1,"y":0.1,"at":"n01.start"}"#,
    },
    OverlayDef {
        name: "search",
        desc: "검색창에 글자를 치는 모습",
        fields: &[
            f("text", "문자열", true, "검색어"),
            f(
                "next",
                "{text, at}",
                false,
                "at부터 앞 검색어를 지우고 이어서 치는 검색어",
            ),
            LEFT,
            Y,
            f(
                "w",
                "0 초과 1 이하",
                false,
                "검색창 너비(화면 너비 비율, 기본 0.5)",
            ),
            f("px", "28 이상", false, "글자 크기(1080p 기준, 기본 52)"),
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

    /// 모르는 필드를 넣으면 serde가 받는 필드를 모두 적어 준다. 그 목록과 표가 같아야 한다.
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
            // type·aspect·follow_camera는 항목 모델에 넘기기 전에 따로 읽는다.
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
