use vengine_narration::pause_map::{Gap, Plan};
fn gap(first: u32, end: u32) -> Gap {
    Gap { first, end }
}
#[test]
fn keeps_handles_and_protected_beats() {
    let p = Plan::new(
        &[
            gap(0, 7),
            gap(15, 22),
            gap(30, 37),
            gap(60, 64),
            gap(96, 110),
        ],
        &[gap(18, 19)],
        120,
        4,
        3,
    )
    .unwrap();
    assert_eq!(p.cuts(), &[gap(32, 35)]);
    assert_eq!(p.map(31), 31);
    assert_eq!(p.map(34), 32);
    assert_eq!(p.map(35), 32);
    assert_eq!(p.map(119), 116);
}
#[test]
fn overlapping_or_outside_input_fails() {
    for data in [
        vec![gap(7, 16), gap(15, 22)],
        vec![gap(5, 121)],
        vec![gap(5, 5)],
    ] {
        assert!(Plan::new(&data, &[], 120, 4, 3).is_err());
    }
}
