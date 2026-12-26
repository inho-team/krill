use super::flows::waterfall_bounds;
use super::trends::ranks;
use super::*;
use serde_json::json;

#[test]
fn waterfall_sets_total_and_continues_with_signed_changes() {
    let chart = parse(&json!({
        "type":"waterfall", "source":"예시",
        "data":[{"label":"시작","value":10,"total":true},{"label":"비용","value":-18},
                {"label":"중간","value":-8,"total":true},{"label":"수익","value":4}]
    }))
    .unwrap();
    let Chart::Waterfall(steps) = chart else {
        panic!("expected waterfall")
    };
    assert_eq!(
        waterfall_bounds(&steps),
        [(0.0, 10.0), (10.0, -8.0), (0.0, -8.0), (-8.0, -4.0)]
    );
}

#[test]
fn sankey_rejects_cycle_and_unbalanced_intermediate_node() {
    let mut body = json!({
        "type":"sankey", "source":"예시",
        "nodes":[{"id":"a","label":"A"},{"id":"b","label":"B"},{"id":"c","label":"C"}],
        "links":[{"source":"a","target":"b","value":2},{"source":"b","target":"c","value":2}]
    });
    let Chart::Sankey(parsed) = parse(&body).unwrap() else {
        panic!("expected sankey")
    };
    assert_eq!(parsed.levels, vec![0, 1, 2]);
    body["links"][1]["value"] = json!(3);
    assert!(validate(&body)[0].contains("inflow"));
    body["links"][1]["target"] = json!("a");
    body["links"]
        .as_array_mut()
        .unwrap()
        .push(json!({"source":"a","target":"c","value":2}));
    assert!(validate(&body)[0].contains("cycle"));
}

#[test]
fn race_rank_changes_and_ties_follow_input_order() {
    let series = [
        Series {
            label: "A".into(),
            color: None,
            values: vec![10.0, 12.0, 15.0],
        },
        Series {
            label: "B".into(),
            color: None,
            values: vec![8.0, 12.0, 20.0],
        },
    ];
    assert_eq!(ranks(&series, 0), vec![0, 1]);
    assert_eq!(ranks(&series, 1), vec![0, 1]);
    assert_eq!(ranks(&series, 2), vec![1, 0]);
}
