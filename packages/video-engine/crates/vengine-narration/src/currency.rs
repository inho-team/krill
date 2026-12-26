use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};
use vengine_core::Line;

// A fixed regular expression, so it cannot fail on input. If it is wrong, the currency tests stop right away.
#[allow(clippy::unwrap_used)]
static MONEY: LazyLock<Regex> = LazyLock::new(|| {
    let digit = "[0-9영공일이삼사오육칠팔구십백천만억조경]";
    let number = format!(
        r"(?:(?:{digit}*[십백천만억조경]\s+)*{digit}(?:[,.점]?{digit}|\s+[만억조천백십])*|한|두|세|네)"
    );
    let code = "USD|EUR|JPY|CNY|GBP|HKD|CAD|AUD|CHF|INR";
    let unit = r"미국\s*달러|호주\s*달러|캐나다\s*달러|홍콩\s*달러|달러|유로|엔화?|위안화?|파운드|루블|루피|프랑|바트|페소|원";
    Regex::new(&format!(
        r"(?i)(?:[$€£¥]|{code})\s*{number}|{number}\s*(?:{unit}|{code})"
    ))
    .unwrap()
});

mod convert;
pub use convert::apply;

/// Finds cautions about currency expressions in the script lines.
pub fn warnings(lines: &[Line]) -> Vec<(String, String)> {
    missing(lines).into_iter().map(|(idx,captions,amount)| {
        let field = if captions { "subtitles" } else { "narration" };
        (lines[idx].id.clone(), format!("{field}: check that the KRW conversion of {amount} appears in the same or the next sentence"))
    }).collect()
}

fn missing(lines: &[Line]) -> Vec<(usize, bool, String)> {
    let mut result = Vec::new();
    for captions in [false, true] {
        let mut seen = HashSet::new();
        let mut pending = Vec::new();
        for (i, line) in lines.iter().enumerate() {
            let text = if captions && !line.caption.is_empty() {
                line.caption
                    .iter()
                    .map(|(s, _)| s.as_str())
                    .collect::<String>()
            } else {
                line.narration.clone()
            };
            for hit in MONEY.find_iter(&text) {
                let amount = hit.as_str();
                let inside_word =
                    text[..hit.start()].ends_with(|c: char| ('가'..='힣').contains(&c));
                if matches!(amount, "이유로" | "사유로" | "공원")
                    || (inside_word && amount.starts_with(|c: char| ('가'..='힣').contains(&c)))
                {
                    continue;
                }
                let raw: String = amount
                    .chars()
                    .filter(|c| !c.is_whitespace() && *c != ',')
                    .collect();
                if amount.ends_with('원') {
                    if !pending.is_empty() {
                        pending.remove(0);
                    }
                } else if seen.insert(convert::key(&raw)) {
                    pending.push((i, amount.to_owned()));
                }
            }
            while pending
                .first()
                .is_some_and(|(idx, _)| *idx < i || i + 1 == lines.len())
            {
                let (idx, amount) = pending.remove(0);
                result.push((idx, captions, amount));
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn line(id: &str, text: &str) -> Line {
        serde_json::from_value(serde_json::json!({"id":id,"narration":text})).unwrap()
    }

    #[test]
    fn check_first_mention_and_adjacent_conversion() {
        let mut lines = vec![
            line("a", "백만 달러입니다."),
            line("b", "한화로는 약 십사억 원입니다."),
            line("c", "백만달러를 받습니다."),
        ];
        assert!(warnings(&lines).is_empty());
        lines[1] = line("b", "그런 이유로 공원에 갔습니다.");
        assert_eq!(warnings(&lines).len(), 2);
        lines.push(line("d", "100엔과 2,000유로입니다."));
        assert_eq!(warnings(&lines).len(), 6);
    }
    #[test]
    fn spaced_numbers_and_currency_words() {
        let lines = [
            line(
                "a",
                "가격이 달러 기준으로 올랐습니다. 그런 이유로 공원에 갔습니다.",
            ),
            line("b", "팔만 육천 달러입니다."),
            line("c", "86,000달러입니다."),
        ];
        assert_eq!(missing(&lines)[0], (1, false, "팔만 육천 달러".into()));
        assert_eq!(missing(&lines).len(), 2);
    }
    #[test]
    fn captions_cannot_replace_spoken_conversion() {
        let l:Line=serde_json::from_value(serde_json::json!({"id":"a","narration":"백 달러입니다.","caption":[["$100 (약 14만 원)","w"]]})).unwrap();
        let w = warnings(&[l]);
        assert_eq!(w.len(), 1);
        assert!(w[0].1.contains("narration"));
    }
}
