use super::missing;
use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};
use vengine_core::{Error, Line};
type Result<T> = std::result::Result<T, Error>;

const UNITS: &[(&str, &str)] = &[
    ("캐나다달러", "CAD"),
    ("홍콩달러", "HKD"),
    ("호주달러", "AUD"),
    ("미국달러", "USD"),
    ("달러", "USD"),
    ("$", "USD"),
    ("유로", "EUR"),
    ("€", "EUR"),
    ("엔화", "JPY"),
    ("엔", "JPY"),
    ("위안화", "CNY"),
    ("위안", "CNY"),
    ("루블", "RUB"),
    ("루피", "INR"),
    ("프랑", "CHF"),
    ("바트", "THB"),
    ("페소", "MXN"),
    ("파운드", "GBP"),
    ("£", "GBP"),
    ("HKD", "HKD"),
    ("AUD", "AUD"),
    ("CAD", "CAD"),
];

fn number(text: &str) -> Option<f64> {
    let mut total = 0.;
    let mut group = 0.;
    let mut digits = String::new();
    let mut last = f64::INFINITY;
    for c in text.chars() {
        let scale = match c {
            '십' => 10.,
            '백' => 100.,
            '천' => 1000.,
            '만' => 1e4,
            '억' => 1e8,
            '조' => 1e12,
            '경' => 1e16,
            _ => {
                digits.push(match c {
                    '0'..='9' | '.' => c,
                    '점' => '.',
                    '영' | '공' => '0',
                    '한' => '1',
                    '두' => '2',
                    '세' => '3',
                    '네' => '4',
                    _ => char::from_digit(
                        "영일이삼사오육칠팔구".chars().position(|x| x == c)? as u32,
                        10,
                    )?,
                });
                continue;
            }
        };
        let n = if digits.is_empty() {
            None
        } else {
            Some(digits.parse::<f64>().ok()?)
        };
        digits.clear();
        if scale < 1e4 {
            group += n.unwrap_or(1.) * scale;
        } else {
            if scale >= last {
                return None;
            }
            last = scale;
            total += (group + n.unwrap_or(if group == 0. { 1. } else { 0. })) * scale;
            group = 0.;
        }
    }
    if !digits.is_empty() {
        group += digits.parse::<f64>().ok()?;
    }
    let n = total + group;
    (n.is_finite() && n > 0.).then_some(n)
}

fn parse(raw: &str) -> Option<(&'static str, f64)> {
    let raw = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != ',')
        .collect::<String>()
        .to_uppercase();
    for &(unit, code) in UNITS {
        for label in [unit, code] {
            if let Some(n) = raw.strip_suffix(label).or_else(|| raw.strip_prefix(label)) {
                return Some((code, number(n)?));
            }
        }
    }
    None
}
pub(super) fn key(raw: &str) -> String {
    parse(raw)
        .map(|(code, n)| format!("{code}:{n}"))
        .unwrap_or_else(|| raw.to_owned())
}

fn spoken(mut n: u64) -> String {
    let mut result = String::new();
    for large in ["", "만", "억", "조", "경"] {
        let mut part = String::new();
        for unit in ["", "십", "백", "천"] {
            let d = (n % 10) as usize;
            n /= 10;
            if d != 0 {
                let digit = if d == 1 && !unit.is_empty() {
                    ""
                } else {
                    ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"][d]
                };
                part = format!("{digit}{unit}{part}");
            }
        }
        if !part.is_empty() {
            if large == "만" && part == "일" {
                part.clear();
            }
            result = format!("{part}{large}{result}");
        }
    }
    result
}

fn format_won(value: f64) -> Result<(String, String)> {
    if !(0.5..1e19).contains(&value) {
        return Err(Error::Audio("the KRW conversion is out of range".into()));
    }
    let step = 10f64.powi((value.log10().floor() as i32 - 2).max(0));
    let n = ((value / step).round() * step) as u64;
    let mut caption = String::new();
    for (scale, label) in [
        (10000000000000000, "경"),
        (1000000000000, "조"),
        (100000000, "억"),
        (10000, "만"),
        (1, ""),
    ] {
        let part = n / scale % 10000;
        if part > 0 {
            caption.push_str(&format!("{part}{label}"));
        }
    }
    Ok((spoken(n), caption))
}

fn fetch(url: &str) -> Result<Value> {
    let out = Command::new("curl")
        .args(["-q", "-fsS", "--max-time", "10", "--retry", "1", url])
        .output()?;
    if !out.status.success() {
        return Err(Error::Audio(format!(
            "failed to look up the exchange rate {url}: {}",
            String::from_utf8_lossy(&out.stderr)
        )));
    }
    Ok(serde_json::from_slice(&out.stdout)?)
}

fn date_ok(date: &str) -> bool {
    date.len() == 10
        && date.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

fn rate(doc: &mut Value, code: &str) -> Result<f64> {
    let mut url = format!("https://api.frankfurter.dev/v2/rate/{code}/KRW");
    if let Some(date) = doc.get("fx_date") {
        let date = date
            .as_str()
            .filter(|s| date_ok(s))
            .ok_or_else(|| Error::Audio("give fx_date as YYYY-MM-DD".into()))?;
        url.push_str(&format!("?date={date}"));
    }
    if !doc["fx_rates"].is_null() && !doc["fx_rates"].is_object() {
        return Err(Error::Audio("invalid fx_rates format".into()));
    }
    if doc["fx_rates"][code]["source"] != url {
        let mut quote = fetch(&url)?;
        if !quote.is_object() {
            return Err(Error::Audio("invalid exchange rate response".into()));
        }
        quote["source"] = json!(url);
        doc["fx_rates"][code] = quote;
    }
    let q = &doc["fx_rates"][code];
    let valid = q["base"] == code && q["quote"] == "KRW" && q["date"].as_str().is_some_and(date_ok);
    q["rate"]
        .as_f64()
        .filter(|rate| valid && *rate > 0.)
        .ok_or_else(|| Error::Audio(format!("check the exchange rate response for {code}")))
}

fn convert(doc: &mut Value) -> Result<usize> {
    let lines: Vec<Line> = serde_json::from_value(doc["lines"].clone())?;
    let mut count = 0;
    for (i, caption, amount) in missing(&lines) {
        if caption && lines[i].caption.is_empty() {
            continue;
        }
        let Some((code, n)) = parse(&amount) else {
            continue;
        };
        if amount.ends_with("페소") {
            continue;
        }
        let (read, display) = format_won(n * rate(doc, code)?)?;
        let misplaced = || Error::Audio(format!("{}: position of {amount} not found", lines[i].id));
        let line = &mut doc["lines"][i];
        if caption {
            let mut offset = lines[i]
                .caption
                .iter()
                .map(|(s, _)| s.as_str())
                .collect::<String>()
                .find(&amount)
                .ok_or_else(misplaced)?
                + amount.len();
            for chunk in line["caption"].as_array_mut().ok_or_else(misplaced)? {
                let mut s = chunk[0].as_str().ok_or_else(misplaced)?.to_owned();
                if offset <= s.len() {
                    s.insert_str(offset, &format!("(약 {display} 원)"));
                    chunk[0] = json!(s);
                    break;
                }
                offset -= s.len();
            }
        } else {
            let text = line["narration"].as_str().ok_or_else(misplaced)?;
            let pos = text.find(&amount).ok_or_else(misplaced)? + amount.len();
            let tail = &text[pos..];
            let mut ending = tail.to_owned();
            for (from, to) in [
                ("으로", "으로"),
                ("로", "으로"),
                ("를", "을"),
                ("는", "은"),
                ("가", "이"),
                ("와", "과"),
                ("예요", "이에요"),
            ] {
                if let Some(rest) = tail.strip_prefix(from) {
                    ending = format!("{to}{rest}");
                    break;
                }
            }
            line["narration"] = json!(format!("{}, 한화로 약 {read} 원{ending}", &text[..pos]));
        }
        count += 1;
    }
    Ok(count)
}

/// Converts the currency expressions in the file at path and returns the number of changes.
pub fn apply(path: &Path) -> Result<usize> {
    let input = fs::read(path)?;
    let mut doc: Value = serde_json::from_slice(&input)?;
    let count = convert(&mut doc)?;
    if count > 0 {
        let tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
        fs::set_permissions(tmp.path(), fs::metadata(path)?.permissions())?;
        fs::write(
            tmp.path(),
            format!("{}\n", serde_json::to_string_pretty(&doc)?),
        )?;
        if fs::read(path)? != input {
            return Err(Error::Audio(
                "the script changed during the lookup. Run it again".into(),
            ));
        }
        tmp.persist(path).map_err(|e| Error::from(e.error))?;
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn convert_once() {
        let mut d = json!({"fx_rates":{"USD":{"date":"2025-01-02","base":"USD","quote":"KRW","rate":1400,"source":"https://api.frankfurter.dev/v2/rate/USD/KRW"}},"lines":[
            {"id":"a","narration":"백만 달러를 냈습니다.","caption":[["100만","w"],[" 달러","y"]]},
            {"id":"b","narration":"100만 달러입니다."}
        ]});
        assert_eq!(convert(&mut d).unwrap(), 2);
        assert_eq!(
            d["lines"][0]["narration"],
            "백만 달러, 한화로 약 십사억 원을 냈습니다."
        );
        assert_eq!(d["lines"][0]["caption"][1][0], " 달러(약 14억 원)");
        assert_eq!(convert(&mut d).unwrap(), 0);
    }
    #[test]
    fn amounts() {
        assert_eq!(parse("팔만 육천 달러"), Some(("USD", 86000.)));
        assert_eq!(parse("삼억 오천만 엔"), Some(("JPY", 350000000.)));
        assert_eq!(parse("1.5억 달러"), Some(("USD", 150000000.)));
        assert_eq!(parse("이점오 유로"), Some(("EUR", 2.5)));
        assert_eq!(
            format_won(1344000000.).unwrap(),
            ("십삼억사천만".into(), "13억4000만".into())
        );
    }
}
