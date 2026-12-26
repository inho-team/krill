use crate::HEMI_INNER;
use crate::draw::seats::hemicycle;
use crate::ready::Seat;

/// 300 seats: the number of seats is right, they are inside the half ring, they do not overlap, and each group is a wedge whose angles do not overlap the others.
#[test]
fn hemicycle_places_every_seat_in_wedges() {
    for counts in [
        vec![108usize, 170, 22],
        vec![300],
        vec![1, 2, 3],
        vec![151, 149],
    ] {
        let n: usize = counts.iter().sum();
        let (seats, r) = hemicycle(&counts);
        assert_eq!(seats.len(), n, "{counts:?}");
        for s in &seats {
            let d = (s.ux * s.ux + s.uy * s.uy).sqrt();
            assert!(
                (HEMI_INNER - 1e-3..=1.0 + 1e-3).contains(&d) && s.uy <= 1e-4,
                "{counts:?}: {d} {}",
                s.uy
            );
        }
        for (i, a) in seats.iter().enumerate() {
            for b in &seats[i + 1..] {
                let dist = ((a.ux - b.ux).powi(2) + (a.uy - b.uy).powi(2)).sqrt();
                assert!(
                    dist >= 2.0 * r * 0.98,
                    "{counts:?}: seats overlap {dist} < {}",
                    2.0 * r
                );
            }
        }
        let angle = |s: &Seat| s.uy.abs().atan2(s.ux);
        for g in 1..counts.len() {
            let prev_min = seats
                .iter()
                .filter(|s| s.group == g - 1)
                .map(angle)
                .fold(f32::INFINITY, f32::min);
            let this_max = seats
                .iter()
                .filter(|s| s.group == g)
                .map(angle)
                .fold(f32::NEG_INFINITY, f32::max);
            assert!(
                this_max <= prev_min + 1e-4,
                "{counts:?}: group {g} crossed to the left of the previous group"
            );
        }
    }
    let (_, r) = hemicycle(&[300]);
    assert!((r - 0.42 * 0.6 / 9.0).abs() < 1e-4, "{r}");
}

#[test]
fn chart_assets_need_rights_and_one_background() {
    use serde_json::json;
    let mut body =
        json!({"type":"bar","source":"예시","data":[{"label":"가","value":2,"image":"a.png"}]});
    assert!(!crate::validate_body("chart", &body).is_empty());
    body["data"][0]["rights"] = json!("자체 제작");
    assert!(crate::validate_body("chart", &body).is_empty());
    for bad in [
        json!({"file":"a.jpg"}),
        json!({"file":"a.jpg","clip":"a.mp4","rights":"예시"}),
        json!({"file":"a.jpg","dim":1.1,"rights":"예시"}),
    ] {
        body["backdrop"] = bad;
        assert!(!crate::validate_body("chart", &body).is_empty());
    }
}

#[test]
fn moving_cells_require_a_source_disc() {
    let body = serde_json::json!({"type":"waffle","source":"가상 예시","transfer":{"count":1},"data":[{"label":"가","value":4}]});
    assert!(!crate::validate_body("chart", &body).is_empty());
}
