use crate::{marks::LineStyle, plates::paint};
use serde::{Deserialize, Serialize};
use tiny_skia::{FillRule, PathBuilder, Pixmap, Transform};
use vengine_core::Episode;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Icon {
    King,
    General,
    Rebels,
    Army,
    Envoy,
    People,
    Fleet,
    Traveler,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Advance,
    Escape,
    Retreat,
    Return,
    Pursuit,
    Dispatch,
    Voyage,
    Move,
}

const ACTORS: &[(Icon, &[&str])] = &[
    (
        Icon::Rebels,
        &[
            "반란군",
            "반군",
            "의병",
            "농민군",
            "봉기군",
            "저항군",
            "의용군",
            "봉기한 백성",
        ],
    ),
    (
        Icon::General,
        &[
            "장군",
            "대장군",
            "장수",
            "사령관",
            "지휘관",
            "원수",
            "대장",
            "총사령관",
            "도독",
            "절도사",
        ],
    ),
    (
        Icon::Army,
        &[
            "군대",
            "군사",
            "대군",
            "군단",
            "병사",
            "부대",
            "병력",
            "기병",
            "보병",
            "지원군",
            "원군",
            "관군",
            "연합군",
            "수비대",
            "선발대",
            "주력군",
            "적군",
        ],
    ),
    (
        Icon::Envoy,
        &[
            "사신", "사절", "전령", "파발", "사자", "밀사", "전갈", "편지", "조서", "칙서",
        ],
    ),
    (
        Icon::Fleet,
        &[
            "함대",
            "선단",
            "수군",
            "상선",
            "범선",
            "배를 타",
            "배에 올라",
        ],
    ),
    (
        Icon::People,
        &[
            "피란민",
            "피난민",
            "난민",
            "백성",
            "주민",
            "이주민",
            "마을 사람",
            "사람들",
            "상인들",
            "행렬",
        ],
    ),
    (
        Icon::King,
        &[
            "왕세자",
            "왕자",
            "황태자",
            "태자",
            "왕비",
            "왕후",
            "황후",
            "국왕",
            "군주",
            "임금",
            "황제",
            "진시황",
            "제왕",
            "대왕",
            "왕",
        ],
    ),
];
const ACTIONS: &[(Action, &[&str])] = &[
    (
        Action::Escape,
        &[
            "도망",
            "도주",
            "피신",
            "피난",
            "피란",
            "달아나",
            "달아났",
            "탈출",
            "망명",
            "몸을 피",
            "몽진",
            "탈주",
        ],
    ),
    (
        Action::Retreat,
        &[
            "퇴각",
            "후퇴",
            "패주",
            "철수",
            "물러났",
            "물러나",
            "철군",
            "회군",
        ],
    ),
    (
        Action::Pursuit,
        &["뒤쫓", "추격", "쫓아", "뒤를 쫓", "추적"],
    ),
    (
        Action::Return,
        &[
            "귀환",
            "귀국",
            "돌아왔",
            "돌아오",
            "돌아갔",
            "돌아가",
            "복귀",
            "환궁",
            "귀향",
        ],
    ),
    (
        Action::Voyage,
        &["출항", "항해", "상륙", "바다로 떠", "뱃길"],
    ),
    (
        Action::Advance,
        &[
            "진격",
            "진군",
            "진출",
            "출정",
            "출병",
            "북벌",
            "원정",
            "진입",
            "쳐들어",
            "밀고 들어",
            "밀려들",
            "들이닥",
            "몰려들",
            "남하",
            "북상",
            "서진했",
            "동진했",
            "다가오",
            "다가왔",
            "행군",
        ],
    ),
    (
        Action::Dispatch,
        &[
            "파견",
            "파병",
            "급파",
            "보냈",
            "보냅",
            "보내",
            "보낸",
            "전하러",
            "전달하러",
        ],
    ),
    (
        Action::Move,
        &[
            "이동",
            "이주",
            "행차",
            "순행",
            "순시",
            "출발",
            "출궁",
            "출국",
            "떠났",
            "떠나",
            "향해",
            "향했",
            "옮겨",
            "옮겼",
            "건넜",
            "건너",
            "넘어갔",
            "진입",
            "입성",
            "도착",
            "천도",
            "압송",
            "호송",
            "유배",
            "상경",
            "피란길",
        ],
    ),
];

/// Classifies the kind of movement in the sentence text.
pub fn classify(text: &str) -> Option<(Icon, Action)> {
    let s = text.replace(' ', "");
    let has = |keys: &[&str]| keys.iter().any(|k| s.contains(&k.replace(' ', "")));
    if has(&[
        "대답이돌아",
        "답변이돌아",
        "명령이도착",
        "소식이도착",
        "지않",
        "지못",
        "지말",
        "하지못",
        "갈수없",
        "려했",
        "려다",
        "라는이름",
        "소문만",
        "아니었",
        "떠나지",
        "보내지",
        "움직이지",
        "왕복거리",
    ]) || text.trim_end().ends_with('?')
    {
        return None;
    }
    let verbs = text
        .replace("피란민", "")
        .replace("피난민", "")
        .replace("이주민", "");
    let &(action, keys) = ACTIONS
        .iter()
        .find(|(_, keys)| keys.iter().any(|k| verbs.contains(*k)))?;

    let end = keys.iter().filter_map(|k| text.find(k)).min()?;
    let mut best = None;
    for &(icon, names) in ACTORS {
        for &name in names {
            for (i, _) in text[..end].match_indices(name) {
                let tail = &text[i + name.len()..];
                let tail = tail.strip_prefix("들").unwrap_or(tail);
                if tail.starts_with("에게")
                    || tail.starts_with(['의', '에', '로', '와', '과'])
                    || (name == "왕"
                        && tail.starts_with([
                            '조', '국', '실', '위', '릉', '관', '궁', '복', '성', '좌', '도', '권',
                        ]))
                    || (name == "장수" && tail.starts_with(['하', '했']))
                    || (name == "사자" && tail.starts_with("성어"))
                    || (name == "군사" && tail.starts_with('적'))
                    || (name == "대장" && tail.starts_with('정'))
                {
                    continue;
                }
                let subject = tail.starts_with(['이', '가', '은', '는']);
                let object = tail.starts_with(['을', '를']);
                let dispatch = action == Action::Dispatch;
                if (dispatch && subject) || (!dispatch && object) {
                    continue;
                }
                let rank = (subject || object, i);
                if best.is_none_or(|(prev, _)| rank > prev) {
                    best = Some((rank, icon));
                }
            }
        }
    }
    let actor = best.map(|(_, icon)| icon).unwrap_or(match action {
        Action::Voyage => Icon::Fleet,
        _ => Icon::Traveler,
    });
    if actor == Icon::Traveler
        && !has(&[
            "돌아왔",
            "귀환",
            "으로보내",
            "으로보냈",
            "으로보냅",
            "으로보낸",
            "도주",
            "피신",
            "탈출",
            "순행",
            "행차",
            "출발",
            "이주",
            "떠났",
            "달아났",
            "퇴각",
            "이동했",
            "이동한",
            "이동합",
            "이동중",
            "도착했",
            "상경",
            "후퇴",
            "진격",
            "진군",
            "달아나",
            "이동하",
            "향해",
            "유배",
            "압송",
            "피란",
            "피난",
            "도망",
            "천도",
        ])
    {
        return None;
    }
    Some((actor, action))
}

impl Action {
    /// Returns the route line style for the movement type.
    pub fn style(self) -> LineStyle {
        match self {
            Self::Escape | Self::Retreat => LineStyle::Dashed,
            Self::Pursuit => LineStyle::Dotted,
            _ => LineStyle::Solid,
        }
    }
}
impl Icon {
    /// Returns the color that stands for the movement type.
    pub fn color(self) -> [u8; 4] {
        match self {
            Self::King => [255, 207, 100, 255],
            Self::Rebels => [255, 118, 94, 255],
            Self::Army => [120, 199, 255, 255],
            Self::General => [255, 170, 88, 255],
            Self::Envoy => [229, 202, 255, 255],
            Self::People => [151, 235, 187, 255],
            Self::Fleet => [86, 229, 237, 255],
            Self::Traveler => [248, 236, 201, 255],
        }
    }
}

#[derive(Serialize)]
pub struct Hint<'a> {
    pub scene: usize,
    pub line: &'a str,
    pub cue: &'a str,
    pub icon: Icon,
    pub action: Action,
}
/// Collects candidates for map movement from the sentences and scenes of the episode ep.
pub fn hints(ep: &Episode) -> Vec<Hint<'_>> {
    let mut out = Vec::new();
    for (i, scene) in ep.scenes.iter().enumerate() {
        for id in &scene.lines {
            let Some(line) = ep.lines.iter().find(|l| &l.id == id) else {
                continue;
            };
            if let Some((icon, action)) = classify(&line.narration) {
                out.push(Hint {
                    scene: i + 1,
                    line: id,
                    cue: &line.narration,
                    icon,
                    action,
                });
            }
        }
    }
    out
}

// Draw once at preparation time. Local coordinates use a 100-unit square.
pub(crate) fn badge(icon: Icon, size: u32, ring: [u8; 4]) -> Option<Pixmap> {
    let mut pm = Pixmap::new(size, size)?;
    let scale = size as f32 / 100.;
    let dark = [21, 33, 38, 255];
    let light = [255, 248, 225, 255];
    let mut shape = |path: Option<tiny_skia::Path>, ink| {
        if let Some(path) = path {
            pm.fill_path(
                &path,
                &paint(ink, 1.),
                FillRule::Winding,
                Transform::from_scale(scale, scale),
                None,
            )
        }
    };
    let disk = |x, y, r| PathBuilder::from_circle(x, y, r);
    let poly = |points: &[(i32, i32)]| {
        let mut p = PathBuilder::new();
        p.move_to(points[0].0 as f32, points[0].1 as f32);
        for &(x, y) in &points[1..] {
            p.line_to(x as f32, y as f32);
        }
        p.close();
        p.finish()
    };
    shape(disk(50., 50., 50.), dark);
    shape(disk(50., 50., 47.), ring);
    shape(disk(50., 50., 42.), dark);
    match icon {
        Icon::King => {
            shape(
                poly(&[
                    (20, 38),
                    (37, 49),
                    (50, 26),
                    (63, 49),
                    (80, 38),
                    (72, 64),
                    (28, 64),
                ]),
                light,
            );
            shape(poly(&[(28, 68), (72, 68), (72, 74), (28, 74)]), ring);
            for (x, y) in [(20., 35.), (50., 24.), (80., 35.)] {
                shape(disk(x, y, 4.), ring)
            }
        }
        Icon::General => {
            shape(
                poly(&[(45, 32), (40, 21), (50, 15), (60, 21), (55, 32)]),
                ring,
            );
            shape(disk(50., 53., 23.), light);
            shape(poly(&[(22, 49), (78, 49), (78, 55), (22, 55)]), light);
            shape(poly(&[(33, 55), (67, 55), (67, 78), (33, 78)]), dark);
            shape(poly(&[(27, 55), (36, 55), (32, 73), (22, 70)]), light);
            shape(poly(&[(64, 55), (73, 55), (78, 70), (68, 73)]), light);
            shape(poly(&[(47, 30), (53, 30), (53, 50), (47, 50)]), ring);
            shape(poly(&[(40, 60), (60, 60), (55, 71), (45, 71)]), ring);
        }
        Icon::Rebels => {
            shape(poly(&[(30, 23), (36, 23), (36, 79), (30, 79)]), light);
            shape(
                poly(&[
                    (39, 26),
                    (54, 24),
                    (66, 30),
                    (81, 28),
                    (69, 41),
                    (80, 54),
                    (65, 57),
                    (54, 51),
                    (39, 53),
                ]),
                ring,
            );
            shape(
                poly(&[
                    (53, 30),
                    (57, 37),
                    (65, 37),
                    (59, 42),
                    (61, 49),
                    (53, 45),
                    (46, 49),
                    (48, 42),
                    (42, 37),
                    (50, 37),
                ]),
                dark,
            );
        }
        Icon::Army => {
            for (x, y) in [(21, 37), (58, 37), (39, 22)] {
                shape(poly(&[(x, y), (x + 5, y), (x + 5, 73), (x, 73)]), light);
                shape(
                    poly(&[(x + 5, y), (x + 25, y + 10), (x + 5, y + 20)]),
                    if y == 22 { ring } else { light },
                );
            }
        }
        Icon::Envoy => {
            shape(poly(&[(20, 32), (80, 32), (80, 69), (20, 69)]), light);
            shape(
                poly(&[(20, 35), (50, 52), (80, 35), (80, 41), (50, 59), (20, 41)]),
                dark,
            );
            shape(disk(50., 54., 8.), ring);
        }
        Icon::People | Icon::Traveler => {
            if icon == Icon::People {
                for x in [29, 71] {
                    shape(disk(x as f32, 42., 8.), ring);
                    shape(
                        poly(&[
                            (x - 12, 66),
                            (x - 10, 55),
                            (x, 51),
                            (x + 10, 55),
                            (x + 12, 66),
                        ]),
                        ring,
                    );
                }
            }
            shape(disk(50., 34., 12.), light);
            shape(
                poly(&[(32, 74), (35, 56), (50, 49), (65, 56), (68, 74)]),
                light,
            );
        }
        Icon::Fleet => {
            shape(poly(&[(16, 60), (84, 60), (72, 73), (28, 73)]), ring);
            shape(poly(&[(46, 20), (46, 55), (21, 55)]), light);
            shape(poly(&[(51, 24), (77, 55), (51, 55)]), light);
        }
    }
    Some(pm)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn korean_cues() {
        for (text, i, a) in [
            ("반란군이 수도로 진격했다", Icon::Rebels, Action::Advance),
            ("왕이 반란군을 피해 도주했다", Icon::King, Action::Escape),
            ("군대가 반란군을 추격했다", Icon::Army, Action::Pursuit),
            ("왕이 군대를 보냈다", Icon::Army, Action::Dispatch),
            (
                "진시황의 명을 받고 노생이 돌아왔습니다",
                Icon::Traveler,
                Action::Return,
            ),
            (
                "부소를 북쪽 상군으로 보내 몽염의 군대를 감독하게 했습니다",
                Icon::Traveler,
                Action::Dispatch,
            ),
            ("왕이 피신했습니다", Icon::King, Action::Escape),
            (
                "장수가 부대를 이끌고 퇴각했다",
                Icon::General,
                Action::Retreat,
            ),
            ("황제가 사신을 보냈습니다", Icon::Envoy, Action::Dispatch),
            ("군대가 뒤를 쫓았다", Icon::Army, Action::Pursuit),
            ("피란민들이 강을 건넜다", Icon::People, Action::Move),
            ("선단이 항해를 시작했다", Icon::Fleet, Action::Voyage),
        ] {
            assert_eq!(classify(text), Some((i, a)), "{text}");
        }
        for text in [
            "황제가 묻자 대답이 돌아왔습니다.",
            "왕의 명령이 도착했다.",
            "진나라의 왕은 누구였을까?",
            "반란군이 주둔했다",
            "피란민이 머물렀다",
            "왕이 동쪽을 바라보았다",
            "황하가 다시 남쪽으로 내려옵니다",
            "왕이 피신하지 않았다",
            "황제가 군대를 보내지 않았다",
        ] {
            assert_eq!(classify(text), None, "{text}");
        }
    }
}
