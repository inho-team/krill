use super::waffle::{in_mask, masked_cells, radial_cells};
use super::*;
use serde_json::json;

#[test]
fn detects_invalid_shape_inputs() {
    assert!(!validate(&json!({"type":"scale","source":"집계","max":12,"value":13})).is_empty());
    assert!(
        !validate(&json!({"type":"bubble","source":"집계","data":[{"label":"가","value":-2}]}))
            .is_empty()
    );
    assert!(
        !validate(&json!({"type":"slope","source":"집계","data":[{"label":"가","before":2}]}))
            .is_empty()
    );
    assert!(!validate(&json!({"type":"waffle","mask":"ship","layout":"disc"})).is_empty());
}

#[test]
fn selects_a_group_subset_and_staggers_the_transfer() {
    let mut v = json!({
        "type": "waffle", "layout": "disc",
        "data": [{"label": "가", "value": 8}, {"label": "나", "value": 5}],
        "transfer": {"group": "나", "count": 3}
    });
    assert_eq!(transfer_range(&v).unwrap(), 8..11);
    assert!(validate(&v).is_empty());
    assert_eq!(transfer_progress(1.0, 1.0, 1.0, 0, 3), 0.0);
    assert!(transfer_progress(1.5, 1.0, 1.0, 0, 3) > transfer_progress(1.5, 1.0, 1.0, 2, 3));
    assert_eq!(transfer_progress(2.01, 1.0, 1.0, 2, 3), 1.0);
    v["transfer"]["count"] = json!(6);
    assert!(!validate(&v).is_empty());
    v["transfer"] = json!({"count": 6});
    assert_eq!(transfer_range(&v).unwrap(), 0..6);
}

#[test]
fn packs_every_cell_in_radial_and_mask_layouts() {
    for count in [1, 2, 12, 100, 2000] {
        for rings in [false, true] {
            let (cells, size) = radial_cells(count, rings);
            assert_eq!(cells.len(), count);
            assert!(size > 0.0);
            assert!(cells.iter().all(|(x, y)| {
                let r = (x - 0.5).hypot(y - 0.5);
                r < 0.5 && (!rings || r > 0.15)
            }));
        }
        for mask in ["ship", "stadium"] {
            let (cells, _) = masked_cells(mask, count);
            assert_eq!(cells.len(), count);
            assert!(cells.iter().all(|&point| in_mask(mask, point)));
        }
    }
}
