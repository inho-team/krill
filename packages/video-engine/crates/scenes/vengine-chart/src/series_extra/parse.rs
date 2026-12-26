//! Reads and checks the scene JSON

use super::*;

fn list<T: serde::de::DeserializeOwned>(
    body: &Value,
    key: &str,
    min: usize,
    max: usize,
) -> Check<Vec<T>> {
    let rows = body[key]
        .as_array()
        .ok_or_else(|| format!("{key} must be an array"))?;
    if !(min..=max).contains(&rows.len()) {
        return Err(format!("{key} must have {min} to {max} entries"));
    }
    rows.iter()
        .enumerate()
        .map(|(i, row)| T::deserialize(row).map_err(|err| format!("{key}[{i}]: {err}")))
        .collect()
}

fn name(s: &str, color: Option<&str>) -> Check<()> {
    if s.trim().is_empty() || s.contains(['\n', '\r']) {
        return Err("label must be a name on one line".into());
    }
    if color.is_some_and(|c| parse_hex(c).is_none()) {
        return Err(format!("{s}: color must be a #RRGGBB color"));
    }
    Ok(())
}

fn number(value: f64) -> Check<()> {
    if value.is_finite() && value.abs() <= 1e100 {
        Ok(())
    } else {
        Err("the absolute value of a number must be at most 10^100".into())
    }
}

fn flow(body: &Value) -> Check<Flow> {
    let nodes: Vec<Node> = list(body, "nodes", 2, 20)?;
    let raw: Vec<Link> = list(body, "links", 1, 80)?;
    let mut ids = std::collections::HashMap::new();
    for (i, node) in nodes.iter().enumerate() {
        name(&node.label, node.color.as_deref())?;
        if node.id.trim().is_empty() || ids.insert(node.id.as_str(), i).is_some() {
            return Err(format!("nodes[{i}].id must not be empty or repeated"));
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
                "source and target of links[{i}] must use an id from nodes"
            ));
        };
        number(link.value)?;
        if link.value <= 0.0 || !pairs.insert((a, b)) {
            return Err(format!(
                "links[{i}] needs a pair of nodes not used by another link and a positive value"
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
        return Err("every node must be connected to at least one link".into());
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
        return Err("the Sankey links form a cycle".into());
    }
    if levels.iter().any(|&level| level >= 5) {
        return Err("a Sankey chart can have up to 5 stages".into());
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
                    "the inflow and outflow of the middle node {} differ",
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
            return Err(format!("{key} must be a string"));
        }
    }
    if body["source"].as_str().is_none_or(|s| s.trim().is_empty()) {
        return Err("source (the source of the data) is required".into());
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
                    return Err("highlight must point to one item of the scatter chart".into());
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
                        "{}: names must be unique, and values must have as many entries as labels",
                        line.label
                    ));
                }
                for &value in &line.values {
                    number(value)?;
                    if kind != "multiples" && value < 0.0 {
                        return Err(format!("{}: values cannot be negative", line.label));
                    }
                }
            }
            if kind == "race"
                && body.get("top").is_some_and(|v| {
                    v.as_u64()
                        .is_none_or(|n| !(1..=8).contains(&n) || n > series.len() as u64)
                })
            {
                return Err(
                    "top must be an integer from 1 to 8 that is at most the number of series"
                        .into(),
                );
            }
            if kind == "area" && body.get("percent").is_some_and(|v| !v.is_boolean()) {
                return Err("percent must be true or false".into());
            }
            Ok(Chart::Series(labels, series))
        }
        _ => Err(format!("unsupported chart type: {kind}")),
    }
}

pub(crate) fn validate(body: &Value) -> Vec<String> {
    parse(body).err().into_iter().collect()
}
