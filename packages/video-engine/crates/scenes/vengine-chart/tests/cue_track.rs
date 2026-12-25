use vengine_chart::cue_track::{Cue, Track};
#[test]
fn hold_and_interpolate() {
    let track = Track::new(vec![
        Cue {
            at: 2.,
            duration: 1.,
            value: 10.,
        },
        Cue {
            at: 5.,
            duration: 0.5,
            value: 0.,
        },
    ])
    .unwrap();
    for (t, v) in [
        (1.99, 0.),
        (2., 0.),
        (2.5, 5.),
        (3., 10.),
        (4.99, 10.),
        (5.25, 5.),
        (6., 0.),
    ] {
        assert_eq!(track.sample(t), v);
    }
}
#[test]
fn reject_ambiguous_timing() {
    let cue = Cue {
        at: 2.,
        duration: 1.,
        value: 1.,
    };
    assert!(Track::new(vec![cue, cue]).is_err());
    assert!(
        Track::new(vec![Cue {
            duration: 0.,
            ..cue
        }])
        .is_err()
    );
    assert!(
        Track::new(vec![Cue {
            value: f64::NAN,
            ..cue
        }])
        .is_err()
    );
}
