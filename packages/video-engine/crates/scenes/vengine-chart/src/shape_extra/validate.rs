//! 입력 검사와 시각·이동 범위 해석

use super::*;

pub(super) fn transfer_range(v: &Value) -> Result<std::ops::Range<usize>, String> {
    let spec = &v["transfer"];
    if string(v, "layout") != "disc" || v.get("mask").is_some() {
        return Err("transfer는 layout: disc일 때만 쓸 수 있습니다".into());
    }
    let count = spec["count"]
        .as_u64()
        .filter(|n| (1..=2000).contains(n))
        .ok_or("transfer.count는 1부터 2000까지의 정수여야 합니다")? as usize;
    let group = spec
        .get("group")
        .map(|value| {
            value
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or("transfer.group에는 이동할 묶음의 label을 적어야 합니다")
        })
        .transpose()?;
    let mut offset = 0usize;
    let mut available = 0usize;
    for item in rows(v, "data") {
        let n = num(item, "value")
            .filter(|n| *n >= 0.0 && *n <= 2000.0 && n.fract() == 0.0)
            .ok_or("transfer는 칸 수가 정수인 인라인 data가 필요합니다")? as usize;
        if group.is_none() {
            available += n;
        }
        if group == Some(string(item, "label")) {
            available = n;
            break;
        }
        if group.is_some() {
            offset += n;
        }
    }
    if count > available {
        return Err("transfer.count는 이동 대상 묶음의 칸 수 이하여야 합니다".into());
    }
    for (key, minimum) in [("at", 0.0), ("dur", 0.1)] {
        if spec.get(key).is_some()
            && !num(spec, key).is_some_and(|x| (minimum..=3600.0).contains(&x))
        {
            return Err(format!(
                "transfer.{key}의 범위는 {minimum}초부터 3600초까지입니다"
            ));
        }
    }
    for key in ["from_label", "to_label"] {
        if spec.get(key).is_some() && spec[key].as_str().is_none() {
            return Err(format!("transfer.{key}는 문자열이어야 합니다"));
        }
    }
    Ok(offset..offset + count)
}

pub(super) fn transfer_progress(
    time: f32,
    start: f32,
    duration: f32,
    index: usize,
    len: usize,
) -> f32 {
    let offset = duration * 0.38 * index as f32 / len.saturating_sub(1).max(1) as f32;
    vengine_core::effects::ease(pr(time, start + offset, duration * 0.62))
}

/// "HH:MM"(00:00~23:59)을 자정부터의 분으로 바꾼다.
pub(super) fn parse_hhmm(v: &Value) -> Option<u32> {
    let (h, m) = v.as_str()?.split_once(':')?;
    let digits = |t: &str, n: usize| t.len() == n && t.bytes().all(|b| b.is_ascii_digit());
    if !(digits(h, 2) && digits(m, 2)) {
        return None;
    }
    let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn clock_errors(v: &Value) -> Vec<String> {
    ["from", "to"]
        .into_iter()
        .filter(|key| parse_hhmm(&v[*key]).is_none())
        .map(|key| format!("clock의 {key}는 \"HH:MM\"(00:00~23:59) 문자열이어야 합니다"))
        .collect()
}

/// scale의 shape·orient·markers 검사(숫자 범위 검사는 호출한 쪽이 한다).
fn scale_errors(v: &Value, min: f64, max: f64) -> Vec<String> {
    let mut errors = Vec::new();
    let shape = if v.get("shape").is_some() {
        string(v, "shape")
    } else {
        "line"
    };
    if !matches!(shape, "line" | "arc" | "clock") {
        errors.push("shape은 line·arc·clock 중 하나를 써야 합니다".into());
        return errors;
    }
    if v.get("orient").is_some() {
        if shape != "line" {
            errors.push("orient는 shape: line에서만 쓸 수 있습니다".into());
        } else if !matches!(string(v, "orient"), "horizontal" | "vertical") {
            errors.push("orient는 horizontal·vertical 중 하나를 써야 합니다".into());
        }
    }
    if let Some(list) = v.get("markers") {
        let rows = list.as_array().map(Vec::as_slice).unwrap_or(&[]);
        if shape != "line" {
            errors.push("markers는 shape: line에서만 쓸 수 있습니다".into());
        }
        if !(1..=4).contains(&rows.len()) {
            errors.push("markers에는 표지를 1개에서 4개까지 적어야 합니다".into());
        }
        let in_range = |x: Option<f64>| x.is_some_and(|x| (min..=max).contains(&x));
        for (i, m) in rows.iter().enumerate() {
            if string(m, "label").trim().is_empty() {
                errors.push(format!("markers[{i}].label에 이름표를 적어야 합니다"));
            }
            if !in_range(num(m, "value")) {
                errors.push(format!(
                    "markers[{i}].value는 min과 max 사이의 숫자여야 합니다"
                ));
            }
            if m.get("from").is_some() && !in_range(num(m, "from")) {
                errors.push(format!(
                    "markers[{i}].from은 min과 max 사이의 숫자여야 합니다"
                ));
            }
            if m.get("at").is_some()
                && serde_json::from_value::<vengine_core::TimeRef>(m["at"].clone()).is_err()
            {
                errors.push(format!("markers[{i}].at은 시각 참조여야 합니다"));
            }
            if m.get("dur").is_some() && !num(m, "dur").is_some_and(|x| (0.1..=3600.0).contains(&x))
            {
                errors.push(format!(
                    "markers[{i}].dur의 범위는 0.1초부터 3600초까지입니다"
                ));
            }
        }
    }
    errors
}

pub(crate) fn validate(v: &Value) -> Vec<String> {
    let ty = string(v, "type");
    let mut errors = Vec::new();
    if ty == "waffle" {
        if v.get("layout").is_some() && !matches!(string(v, "layout"), "grid" | "disc" | "rings") {
            errors.push("layout은 grid·disc·rings 중 하나를 써야 합니다".into());
        }
        if v.get("mask").is_some() {
            if !matches!(string(v, "mask"), "ship" | "stadium") {
                errors.push("mask는 ship·stadium 중 하나를 써야 합니다".into());
            }
            if matches!(string(v, "layout"), "disc" | "rings") {
                errors.push("mask는 disc·rings와 함께 쓸 수 없습니다".into());
            }
        }
        if v.get("transfer").is_some()
            && let Err(error) = transfer_range(v)
        {
            errors.push(error);
        }
        return errors;
    }
    if string(v, "source").trim().is_empty() {
        errors.push("source에 출처를 적어야 합니다".into());
    }
    for key in [
        "title",
        "subtitle",
        "unit",
        "highlight",
        "before_label",
        "after_label",
        "inflow",
        "outflow",
    ] {
        if v.get(key).is_some() && v[key].as_str().is_none() {
            errors.push(format!("{key}는 문자열이어야 합니다"));
        }
    }
    if v.get("decimals").is_some() && !matches!(v["decimals"].as_u64(), Some(0..=4)) {
        errors.push("decimals는 0부터 4까지의 정수여야 합니다".into());
    }
    if matches!(ty, "scale" | "fill") {
        let (min, max) = domain(v);
        let in_range = |value: Option<f64>| value.is_some_and(|x| (min..=max).contains(&x));
        if ["min", "max"]
            .into_iter()
            .any(|key| v.get(key).is_some() && num(v, key).is_none())
            || min >= max
            || !(max - min).is_finite()
        {
            errors.push("min과 max는 유한한 숫자여야 하며 min < max여야 합니다".into());
        }
        let clock = ty == "scale" && string(v, "shape") == "clock";
        let markers = ty == "scale" && v.get("markers").is_some();
        if clock {
            errors.extend(clock_errors(v));
        } else if markers {
            for key in ["value", "from"] {
                if v.get(key).is_some() {
                    errors.push(format!(
                        "markers와 {key}는 함께 쓸 수 없습니다(표지마다 from·value를 적습니다)"
                    ));
                }
            }
        } else {
            for key in ["value", "from"] {
                if (key == "value" || v.get(key).is_some()) && !in_range(num(v, key)) {
                    errors.push(format!("{key}는 min과 max 사이의 숫자여야 합니다"));
                }
            }
        }
        if ty == "fill" {
            for key in ["shape", "orient", "markers"] {
                if v.get(key).is_some() {
                    errors.push(format!("{key}는 scale에서만 쓸 수 있습니다"));
                }
            }
        }
        if ty == "scale" {
            errors.extend(scale_errors(v, min, max));
            if v.get("ticks").is_some() && !matches!(v["ticks"].as_u64(), Some(2..=10)) {
                errors.push("ticks는 2부터 10까지의 정수여야 합니다".into());
            }
            if v.get("segments").is_some() && v["segments"].as_array().is_none_or(|a| a.len() > 12)
            {
                errors.push("segments는 최대 12개 구간의 배열이어야 합니다".into());
            }
            let mut end = min;
            for (i, segment) in rows(v, "segments").iter().enumerate() {
                let (a, b) = (num(segment, "from"), num(segment, "to"));
                if !in_range(a)
                    || !in_range(b)
                    || a >= b
                    || a.is_some_and(|a| a < end)
                    || parse_hex(string(segment, "color")).is_none()
                {
                    errors.push(format!("segments[{i}]에는 오름차순의 겹치지 않는 범위 from·to와 #RRGGBB 색을 적어야 합니다"));
                }
                end = b.unwrap_or(end);
            }
        }
        if ty == "fill"
            && v.get("vessel").is_some()
            && !matches!(string(v, "vessel"), "beaker" | "hourglass")
        {
            errors.push("vessel은 beaker·hourglass 중 하나를 써야 합니다".into());
        }
    } else if matches!(ty, "bubble" | "slope" | "dumbbell") {
        let data = rows(v, "data");
        let max = match ty {
            "bubble" => 4,
            "slope" => 6,
            _ => 8,
        };
        if data.is_empty() || data.len() > max {
            errors.push(format!("data에 항목을 1개에서 {max}개까지 적어야 합니다"));
        }
        let mut labels = std::collections::HashSet::new();
        for (i, item) in data.iter().enumerate() {
            let label = string(item, "label").trim();
            if label.is_empty() || !labels.insert(label) {
                errors.push(format!("data[{i}].label은 비어 있거나 중복될 수 없습니다"));
            }
            if ty == "bubble" && !num(item, "value").is_some_and(|x| x > 0.0) {
                errors.push(format!("data[{i}].value는 양수여야 합니다"));
            }
            if ty != "bubble" && (num(item, "before").is_none() || num(item, "after").is_none()) {
                errors.push(format!("data[{i}]에 before·after 숫자를 적어야 합니다"));
            }
            if item.get("color").is_some() && parse_hex(string(item, "color")).is_none() {
                errors.push(format!("data[{i}].color는 #RRGGBB 색이어야 합니다"));
            }
        }
        if !string(v, "highlight").is_empty() && !labels.contains(string(v, "highlight")) {
            errors.push("highlight는 data의 label이어야 합니다".into());
        }
        if ty == "bubble" && v.get("layout").is_some() {
            match string(v, "layout") {
                "row" => {}
                "nested" if data.len() == 2 => {}
                _ => errors.push("layout은 row 또는 두 항목을 쓰는 nested여야 합니다".into()),
            }
        }
        if ty != "bubble" {
            let values = data
                .iter()
                .flat_map(|item| [num(item, "before"), num(item, "after")])
                .flatten();
            let (min, max) = values.fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), x| {
                (a.min(x), b.max(x))
            });
            if !data.is_empty() && min < max && !(max - min).is_finite() {
                errors.push("before·after 값의 범위가 너무 큽니다".into());
            }
        }
    }
    errors
}
