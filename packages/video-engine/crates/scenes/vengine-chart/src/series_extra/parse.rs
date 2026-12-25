//! 장면 JSON을 읽고 검사한다

use super::*;

fn list<T: serde::de::DeserializeOwned>(
    body: &Value,
    key: &str,
    min: usize,
    max: usize,
) -> Check<Vec<T>> {
    let rows = body[key]
        .as_array()
        .ok_or_else(|| format!("{key}에 배열을 써야 합니다"))?;
    if !(min..=max).contains(&rows.len()) {
        return Err(format!("{key}의 항목 수는 {min}~{max}개여야 합니다"));
    }
    rows.iter()
        .enumerate()
        .map(|(i, row)| T::deserialize(row).map_err(|err| format!("{key}[{i}]: {err}")))
        .collect()
}

fn name(s: &str, color: Option<&str>) -> Check<()> {
    if s.trim().is_empty() || s.contains(['\n', '\r']) {
        return Err("label에는 한 줄의 이름을 써야 합니다".into());
    }
    if color.is_some_and(|c| parse_hex(c).is_none()) {
        return Err(format!("{s}: color에 #RRGGBB 색을 써야 합니다"));
    }
    Ok(())
}

fn number(value: f64) -> Check<()> {
    if value.is_finite() && value.abs() <= 1e100 {
        Ok(())
    } else {
        Err("숫자의 절댓값은 10^100 이하여야 합니다".into())
    }
}

fn flow(body: &Value) -> Check<Flow> {
    let nodes: Vec<Node> = list(body, "nodes", 2, 20)?;
    let raw: Vec<Link> = list(body, "links", 1, 80)?;
    let mut ids = std::collections::HashMap::new();
    for (i, node) in nodes.iter().enumerate() {
        name(&node.label, node.color.as_deref())?;
        if node.id.trim().is_empty() || ids.insert(node.id.as_str(), i).is_some() {
            return Err(format!("nodes[{i}].id는 비어 있거나 중복될 수 없습니다"));
        }
    }
    let (mut incoming, mut outgoing) = (vec![0.0_f64; nodes.len()], vec![0.0_f64; nodes.len()]);
    let mut indegree = vec![0; nodes.len()];
    let mut links = Vec::new();
    let mut pairs = std::collections::HashSet::new();
    for (i, link) in raw.iter().enumerate() {
        let (Some(&a), Some(&b)) = (ids.get(link.source.as_str()), ids.get(link.target.as_str()))
        else {
            return Err(format!(
                "links[{i}]의 source와 target은 nodes의 id를 사용해야 합니다"
            ));
        };
        number(link.value)?;
        if link.value <= 0.0 || !pairs.insert((a, b)) {
            return Err(format!(
                "links[{i}]에는 중복되지 않는 두 노드와 양수를 써야 합니다"
            ));
        }
        outgoing[a] += link.value;
        incoming[b] += link.value;
        indegree[b] += 1;
        links.push((a, b, link.value));
    }
    let sizes: Vec<_> = incoming
        .into_iter()
        .zip(outgoing)
        .map(|(a, b)| a.max(b))
        .collect();
    if sizes.contains(&0.0) {
        return Err("모든 노드가 하나 이상의 링크에 연결되어야 합니다".into());
    }
    let mut queue: std::collections::VecDeque<_> =
        (0..nodes.len()).filter(|&i| indegree[i] == 0).collect();
    let mut levels = vec![0; nodes.len()];
    let mut visited = 0;
    while let Some(i) = queue.pop_front() {
        visited += 1;
        for &(_, b, _) in links.iter().filter(|&&(a, _, _)| a == i) {
            levels[b] = levels[b].max(levels[i] + 1);
            indegree[b] -= 1;
            if indegree[b] == 0 {
                queue.push_back(b);
            }
        }
    }
    if visited != nodes.len() {
        return Err("생키 링크가 순환합니다".into());
    }
    if levels.iter().any(|&level| level >= 5) {
        return Err("생키는 5단계까지 그릴 수 있습니다".into());
    }
    for i in 0..nodes.len() {
        if links.iter().any(|&(_, b, _)| b == i) && links.iter().any(|&(a, _, _)| a == i) {
            let input: f64 = links
                .iter()
                .filter(|&&(_, b, _)| b == i)
                .map(|link| link.2)
                .sum();
            let output: f64 = links
                .iter()
                .filter(|&&(a, _, _)| a == i)
                .map(|link| link.2)
                .sum();
            if (input - output).abs() > sizes[i] * 1e-9 {
                return Err(format!(
                    "중간 노드 {}의 유입량과 유출량이 다릅니다",
                    nodes[i].label
                ));
            }
        }
    }
    links.sort_by_key(|&(a, b, _)| (a, b));
    Ok(Flow {
        nodes,
        links,
        levels,
        sizes,
    })
}

pub(super) fn parse(body: &Value) -> Check<Chart> {
    let kind = body["type"].as_str().unwrap_or_default();
    for key in [
        "source",
        "title",
        "subtitle",
        "unit",
        "x_label",
        "y_label",
        "highlight",
    ] {
        if body.get(key).is_some_and(|v| v.as_str().is_none()) {
            return Err(format!("{key}에 문자열을 써야 합니다"));
        }
    }
    if body["source"].as_str().is_none_or(|s| s.trim().is_empty()) {
        return Err("출처(source)를 써야 합니다".into());
    }
    match kind {
        "scatter" => {
            let data: Vec<Point> = list(body, "data", 2, 60)?;
            for point in &data {
                name(&point.label, point.color.as_deref())?;
                number(point.x)?;
                number(point.y)?;
            }
            if let Some(label) = body["highlight"].as_str() {
                if data.iter().filter(|p| p.label == label).count() != 1 {
                    return Err("highlight는 산점도의 항목 하나를 가리켜야 합니다".into());
                }
            }
            Ok(Chart::Scatter(data))
        }
        "waterfall" => {
            let data: Vec<Step> = list(body, "data", 2, 10)?;
            for step in &data {
                name(&step.label, step.color.as_deref())?;
                number(step.value)?;
            }
            Ok(Chart::Waterfall(data))
        }
        "sankey" => flow(body).map(Chart::Sankey),
        "area" | "race" | "multiples" => {
            let labels: Vec<String> = list(body, "labels", 2, 240)?;
            for label in &labels {
                name(label, None)?;
            }
            let limit = match kind {
                "area" => 6,
                "race" => 20,
                _ => 12,
            };
            let series: Vec<Series> = list(body, "series", 2, limit)?;
            let mut names = std::collections::HashSet::new();
            for line in &series {
                name(&line.label, line.color.as_deref())?;
                if !names.insert(&line.label) || line.values.len() != labels.len() {
                    return Err(format!(
                        "{}: 이름은 고유해야 하며 values의 개수는 labels와 같아야 합니다",
                        line.label
                    ));
                }
                for &value in &line.values {
                    number(value)?;
                    if kind != "multiples" && value < 0.0 {
                        return Err(format!("{}: values에 음수를 쓸 수 없습니다", line.label));
                    }
                }
            }
            if kind == "race"
                && body.get("top").is_some_and(|v| {
                    v.as_u64()
                        .is_none_or(|n| !(1..=8).contains(&n) || n > series.len() as u64)
                })
            {
                return Err("top에 1~8 사이에서 계열 수 이하인 정수를 써야 합니다".into());
            }
            if kind == "area" && body.get("percent").is_some_and(|v| !v.is_boolean()) {
                return Err("percent에 true 또는 false를 써야 합니다".into());
            }
            Ok(Chart::Series(labels, series))
        }
        _ => Err(format!("지원하지 않는 차트 종류입니다: {kind}")),
    }
}

pub(crate) fn validate(body: &Value) -> Vec<String> {
    parse(body).err().into_iter().collect()
}
