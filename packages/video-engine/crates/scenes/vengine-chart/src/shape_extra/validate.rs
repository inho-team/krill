//! Checks the input and resolves times and move ranges

use super::*;

pub(super) fn transfer_range(v: &Value) -> Result<std::ops::Range<usize>, String> {
    let spec = &v["transfer"];
    if string(v, "layout") != "disc" || v.get("mask").is_some() {
        return Err("transfer can only be used with layout: disc".into());
    }
    let count = spec["count"]
        .as_u64()
        .filter(|n| (1..=2000).contains(n))
        .ok_or("transfer.count must be an integer from 1 to 2000")? as usize;
    let group = spec
        .get("group")
        .map(|value| {
            value
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or("transfer.group must be the label of the group to move")
        })
        .transpose()?;
    let mut offset = 0usize;
    let mut available = 0usize;
    for item in rows(v, "data") {
        let n = num(item, "value")
            .filter(|n| *n >= 0.0 && *n <= 2000.0 && n.fract() == 0.0)
            .ok_or("transfer needs inline data with whole numbers of cells")?
            as usize;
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
        return Err(
            "transfer.count must be at most the number of cells of the group to move".into(),
        );
    }
    for (key, minimum) in [("at", 0.0), ("dur", 0.1)] {
        if spec.get(key).is_some()
            && !num(spec, key).is_some_and(|x| (minimum..=3600.0).contains(&x))
        {
            return Err(format!(
                "transfer.{key} must be from {minimum} to 3600 seconds"
            ));
        }
    }
    for key in ["from_label", "to_label"] {
        if spec.get(key).is_some() && spec[key].as_str().is_none() {
            return Err(format!("transfer.{key} must be a string"));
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

/// Converts "HH:MM" (00:00–23:59) to minutes since midnight.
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
        .map(|key| format!("{key} of clock must be an \"HH:MM\" (00:00–23:59) string"))
        .collect()
}

/// Checks shape, orient and markers of scale (the caller checks the number ranges).
fn scale_errors(v: &Value, min: f64, max: f64) -> Vec<String> {
    let mut errors = Vec::new();
    let shape = if v.get("shape").is_some() {
        string(v, "shape")
    } else {
        "line"
    };
    if !matches!(shape, "line" | "arc" | "clock") {
        errors.push("shape must be one of line, arc, clock".into());
        return errors;
    }
    if v.get("orient").is_some() {
        if shape != "line" {
            errors.push("orient can only be used with shape: line".into());
        } else if !matches!(string(v, "orient"), "horizontal" | "vertical") {
            errors.push("orient must be horizontal or vertical".into());
        }
    }
    if let Some(list) = v.get("markers") {
        let rows = list.as_array().map(Vec::as_slice).unwrap_or(&[]);
        if shape != "line" {
            errors.push("markers can only be used with shape: line".into());
        }
        if !(1..=4).contains(&rows.len()) {
            errors.push("markers must have 1 to 4 entries".into());
        }
        let in_range = |x: Option<f64>| x.is_some_and(|x| (min..=max).contains(&x));
        for (i, m) in rows.iter().enumerate() {
            if string(m, "label").trim().is_empty() {
                errors.push(format!("markers[{i}].label needs a name"));
            }
            if !in_range(num(m, "value")) {
                errors.push(format!(
                    "markers[{i}].value must be a number between min and max"
                ));
            }
            if m.get("from").is_some() && !in_range(num(m, "from")) {
                errors.push(format!(
                    "markers[{i}].from must be a number between min and max"
                ));
            }
            if m.get("at").is_some()
                && serde_json::from_value::<vengine_core::TimeRef>(m["at"].clone()).is_err()
            {
                errors.push(format!("markers[{i}].at must be a time reference"));
            }
            if m.get("dur").is_some() && !num(m, "dur").is_some_and(|x| (0.1..=3600.0).contains(&x))
            {
                errors.push(format!("markers[{i}].dur must be from 0.1 to 3600 seconds"));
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
            errors.push("layout must be one of grid, disc, rings".into());
        }
        if v.get("mask").is_some() {
            if !matches!(string(v, "mask"), "ship" | "stadium") {
                errors.push("mask must be ship or stadium".into());
            }
            if matches!(string(v, "layout"), "disc" | "rings") {
                errors.push("mask cannot be used together with disc or rings".into());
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
        errors.push("source must give the source of the data".into());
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
            errors.push(format!("{key} must be a string"));
        }
    }
    if v.get("decimals").is_some() && !matches!(v["decimals"].as_u64(), Some(0..=4)) {
        errors.push("decimals must be an integer from 0 to 4".into());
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
            errors.push("min and max must be finite numbers with min < max".into());
        }
        let clock = ty == "scale" && string(v, "shape") == "clock";
        let markers = ty == "scale" && v.get("markers").is_some();
        if clock {
            errors.extend(clock_errors(v));
        } else if markers {
            for key in ["value", "from"] {
                if v.get(key).is_some() {
                    errors.push(format!(
                        "markers and {key} cannot be used together (give from and value in each marker)"
                    ));
                }
            }
        } else {
            for key in ["value", "from"] {
                if (key == "value" || v.get(key).is_some()) && !in_range(num(v, key)) {
                    errors.push(format!("{key} must be a number between min and max"));
                }
            }
        }
        if ty == "fill" {
            for key in ["shape", "orient", "markers"] {
                if v.get(key).is_some() {
                    errors.push(format!("{key} can only be used with scale"));
                }
            }
        }
        if ty == "scale" {
            errors.extend(scale_errors(v, min, max));
            if v.get("ticks").is_some() && !matches!(v["ticks"].as_u64(), Some(2..=10)) {
                errors.push("ticks must be an integer from 2 to 10".into());
            }
            if v.get("segments").is_some() && v["segments"].as_array().is_none_or(|a| a.len() > 12)
            {
                errors.push("segments must be an array of at most 12 ranges".into());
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
                    errors.push(format!("segments[{i}] needs from and to in ascending order without overlap, and a #RRGGBB color"));
                }
                end = b.unwrap_or(end);
            }
        }
        if ty == "fill"
            && v.get("vessel").is_some()
            && !matches!(string(v, "vessel"), "beaker" | "hourglass")
        {
            errors.push("vessel must be beaker or hourglass".into());
        }
    } else if matches!(ty, "bubble" | "slope" | "dumbbell") {
        let data = rows(v, "data");
        let max = match ty {
            "bubble" => 4,
            "slope" => 6,
            _ => 8,
        };
        if data.is_empty() || data.len() > max {
            errors.push(format!("data must have 1 to {max} items"));
        }
        let mut labels = std::collections::HashSet::new();
        for (i, item) in data.iter().enumerate() {
            let label = string(item, "label").trim();
            if label.is_empty() || !labels.insert(label) {
                errors.push(format!("data[{i}].label must not be empty or repeated"));
            }
            if ty == "bubble" && !num(item, "value").is_some_and(|x| x > 0.0) {
                errors.push(format!("data[{i}].value must be positive"));
            }
            if ty != "bubble" && (num(item, "before").is_none() || num(item, "after").is_none()) {
                errors.push(format!("data[{i}] needs the numbers before and after"));
            }
            if item.get("color").is_some() && parse_hex(string(item, "color")).is_none() {
                errors.push(format!("data[{i}].color must be a #RRGGBB color"));
            }
        }
        if !string(v, "highlight").is_empty() && !labels.contains(string(v, "highlight")) {
            errors.push("highlight must be a label in data".into());
        }
        if ty == "bubble" && v.get("layout").is_some() {
            match string(v, "layout") {
                "row" => {}
                "nested" if data.len() == 2 => {}
                _ => errors.push("layout must be row, or nested with two items".into()),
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
                errors.push("the range of the before and after values is too large".into());
            }
        }
    }
    errors
}
