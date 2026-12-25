use vengine_map::route_motion::Route;

#[test]
fn segment_lengths_and_heading() {
    let r = Route::new(&[[0., 0.], [3., 0.], [3., 4.]]).unwrap();
    assert_eq!(r.sample(0.).point, [0., 0.]);
    assert_eq!(r.sample(0.5).point, [3., 0.5]);
    assert_eq!(r.sample(0.5).heading, std::f64::consts::FRAC_PI_2);
    assert_eq!(r.sample(1.).point, [3., 4.]);
    assert_eq!(r.sample(2.).point, [3., 4.]);
    assert_eq!(r.sample(0.5).trail, vec![[0., 0.], [3., 0.], [3., 0.5]]);
}

#[test]
fn repeated_vertices_and_invalid_inputs() {
    assert!(Route::new(&[[0., 0.], [0., 0.]]).is_err());
    assert!(Route::new(&[[0., 0.], [f64::INFINITY, 0.]]).is_err());
    let r = Route::new(&[[0., 0.], [0., 0.], [-8., 0.]]).unwrap();
    assert_eq!(r.sample(-1.).point, [0., 0.]);
    assert_eq!(r.sample(0.5).point, [-4., 0.]);
}
