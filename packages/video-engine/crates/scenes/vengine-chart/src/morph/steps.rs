//! 단계의 형식과 입력 검사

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
    /// 있으면 차트 type과 같아야 한다
    #[serde(default, rename = "type")]
    pub ty: Option<String>,
}

fn dup_label(data: &[Datum]) -> Option<&str> {
    data.iter()
        .enumerate()
        .find(|(i, d)| data[..*i].iter().any(|x| x.label == d.label))
        .map(|(_, d)| d.label.as_str())
}

/// 단계를 푼다(형식 오류는 문장으로).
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

/// steps 검사(validate_body·prepare 공용). `base`는 처음 data(data_file이면 비어 있을 수 있다).
pub(crate) fn check(b: &Body, base: &[Datum]) -> Vec<String> {
    let mut e = Vec::new();
    if b.steps.is_empty() {
        return e;
    }
    let ty = b.ty.as_str();
    if !matches!(ty, "bar" | "diverge" | "line" | "share") {
        e.push(format!(
            "steps는 bar·diverge·line·share에서만 쓴다 (현재 type: {ty})"
        ));
        return e;
    }
    if b.zoom.is_some() || !b.annotations.is_empty() || b.series.is_some() || b.baseline.is_some() {
        e.push("steps는 zoom·annotations·series·baseline과 함께 쓰지 않는다".to_string());
    }
    if let Some(l) = dup_label(base) {
        e.push(format!(
            "data: label \"{l}\"가 두 번 나온다(steps는 label로 항목을 짝짓는다)"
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
                e.push(format!("steps[{k}].type \"{t}\"가 차트 type \"{ty}\"와 다르다(같은 type 안에서만 바꾼다)"));
            }
        }
        if st.data.is_empty() {
            e.push(format!("steps[{k}].data가 비어 있다"));
            continue;
        }
        if ty == "diverge" && st.data.len() > DIVERGE_MAX_ROWS {
            e.push(format!(
                "steps[{k}]: diverge는 {DIVERGE_MAX_ROWS}행까지 쓴다 (현재 {}행)",
                st.data.len()
            ));
        }
        for (i, d) in st.data.iter().enumerate() {
            let ok = d.value.is_finite() && (ty == "diverge" || d.value >= 0.0);
            if !ok {
                let rule = if ty == "diverge" {
                    "숫자"
                } else {
                    "0 이상의 숫자"
                };
                e.push(format!(
                    "steps[{k}] 항목 {i}({}): value는 {rule}여야 한다",
                    d.label
                ));
            }
            if d.color.is_some() || d.icon.is_some() || d.change.is_some() || !d.children.is_empty()
            {
                e.push(format!(
                    "steps[{k}] 항목 {i}({}): 단계 data에는 label·value(share는 empty)만 쓴다",
                    d.label
                ));
            }
        }
        if let Some(l) = dup_label(&st.data) {
            e.push(format!(
                "steps[{k}].data: label \"{l}\"가 두 번 나온다(label로 항목을 짝짓는다)"
            ));
        }
        if let Some(h) = &st.highlight {
            if !st.data.iter().any(|d| &d.label == h) {
                e.push(format!(
                    "steps[{k}].highlight \"{h}\"에 해당하는 label이 없다"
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
                    "steps[{k}]: y_min {}은 value 최댓값 {}보다 작아야 한다",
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
                    "steps[{k}].at이 앞 단계보다 빠르거나 같다(시간 순서로 쓴다)"
                ));
            }
        }
    }
    e
}
