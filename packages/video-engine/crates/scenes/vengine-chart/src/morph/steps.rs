//! Format of steps and input checks

use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct StepSpec {
    pub at: TimeRef,
    pub data: Vec<Datum>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub highlight: Option<String>,
    /// When present, must be the same as the chart type
    #[serde(default, rename = "type")]
    pub ty: Option<String>,
}

fn dup_label(data: &[Datum]) -> Option<&str> {
    data.iter()
        .enumerate()
        .find(|(i, d)| data[..*i].iter().any(|x| x.label == d.label))
        .map(|(_, d)| d.label.as_str())
}

/// Resolves the steps (format errors as messages).
pub(crate) fn parse(b: &Body) -> Result<Vec<StepSpec>, Vec<String>> {
    let mut out = Vec::new();
    let mut e = Vec::new();
    for (k, v) in b.steps.iter().enumerate() {
        match serde_json::from_value::<StepSpec>(v.clone()) {
            Ok(s) => out.push(s),
            Err(err) => e.push(format!("steps[{k}]: {err}")),
        }
    }
    if e.is_empty() { Ok(out) } else { Err(e) }
}

/// Checks steps (shared by validate_body and prepare). `base` is the initial data (may be empty with data_file).
pub(crate) fn check(b: &Body, base: &[Datum]) -> Vec<String> {
    let mut e = Vec::new();
    if b.steps.is_empty() {
        return e;
    }
    let ty = b.ty.as_str();
    if !matches!(ty, "bar" | "diverge" | "line" | "share") {
        e.push(format!(
            "steps is only for bar, diverge, line and share (type here: {ty})"
        ));
        return e;
    }
    if b.zoom.is_some() || !b.annotations.is_empty() || b.series.is_some() || b.baseline.is_some() {
        e.push(
            "steps cannot be used together with zoom, annotations, series or baseline".to_string(),
        );
    }
    if let Some(l) = dup_label(base) {
        e.push(format!(
            "data: label \"{l}\" appears twice (steps match items by label)"
        ));
    }
    let steps = match parse(b) {
        Ok(s) => s,
        Err(errs) => {
            e.extend(errs);
            return e;
        }
    };
    let floor = b.y_min.as_ref().and_then(Value::as_f64);
    for (k, st) in steps.iter().enumerate() {
        if let Some(t) = &st.ty {
            if t != ty {
                e.push(format!("steps[{k}].type \"{t}\" differs from the chart type \"{ty}\" (it changes only within the same type)"));
            }
        }
        if st.data.is_empty() {
            e.push(format!("steps[{k}].data is empty"));
            continue;
        }
        if ty == "diverge" && st.data.len() > DIVERGE_MAX_ROWS {
            e.push(format!(
                "steps[{k}]: diverge takes up to {DIVERGE_MAX_ROWS} rows (now {})",
                st.data.len()
            ));
        }
        for (i, d) in st.data.iter().enumerate() {
            let ok = d.value.is_finite() && (ty == "diverge" || d.value >= 0.0);
            if !ok {
                let rule = if ty == "diverge" {
                    "a number"
                } else {
                    "a number of at least 0"
                };
                e.push(format!(
                    "steps[{k}] item {i}({}): value must be {rule}",
                    d.label
                ));
            }
            if d.color.is_some() || d.icon.is_some() || d.change.is_some() || !d.children.is_empty()
            {
                e.push(format!(
                    "steps[{k}] item {i}({}): step data takes only label and value (and empty for share)",
                    d.label
                ));
            }
        }
        if let Some(l) = dup_label(&st.data) {
            e.push(format!(
                "steps[{k}].data: label \"{l}\" appears twice (items are matched by label)"
            ));
        }
        if let Some(h) = &st.highlight {
            if !st.data.iter().any(|d| &d.label == h) {
                e.push(format!(
                    "no item has the label of steps[{k}].highlight \"{h}\""
                ));
            }
        }
        if let Some(y) = floor {
            let max = st
                .data
                .iter()
                .map(|d| d.value)
                .fold(f64::NEG_INFINITY, f64::max);
            if y >= max {
                e.push(format!(
                    "steps[{k}]: y_min {} must be less than the largest value {}",
                    fmt_num(y),
                    fmt_num(max)
                ));
            }
        }
        if k > 0 {
            let (p, q) = (&steps[k - 1].at, &st.at);
            if p.line == q.line
                && p.anchor == q.anchor
                && p.word.is_none()
                && q.word.is_none()
                && q.offset <= p.offset
            {
                e.push(format!(
                    "steps[{k}].at must be later than the previous step (write steps in time order)"
                ));
            }
        }
    }
    e
}
