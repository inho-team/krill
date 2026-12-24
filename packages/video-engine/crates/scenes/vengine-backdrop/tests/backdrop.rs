use serde_json::json;
use vengine_backdrop::validate;

fn errs(b: serde_json::Value) -> Vec<String> {
    validate(&json!({ "backdrop": b }))
}

#[test]
fn rejects_both_file_and_clip() {
    assert_eq!(
        errs(json!({"file":"a.jpg","clip":"a.mp4","rights":"자체"})),
        vec!["backdrop에는 file 또는 clip 하나와 rights가 필요합니다."]
    );
}

#[test]
fn rejects_missing_rights() {
    let e = errs(json!({"file":"a.jpg"}));
    assert_eq!(e.len(), 1);
    assert!(e[0].starts_with("backdrop: "), "{e:?}");
    assert_eq!(
        errs(json!({"file":"a.jpg","rights":" "})),
        vec!["backdrop에는 file 또는 clip 하나와 rights가 필요합니다."]
    );
}

#[test]
fn rejects_blur_over_120_and_dim_outside_0_1() {
    let msg = "backdrop.blur는 0~120, dim은 0~1이어야 합니다.";
    assert_eq!(
        errs(json!({"file":"a.jpg","rights":"x","blur":121})),
        vec![msg]
    );
    assert_eq!(
        errs(json!({"file":"a.jpg","rights":"x","dim":1.5})),
        vec![msg]
    );
    assert!(errs(json!({"file":"a.jpg","rights":"x","blur":120,"dim":0.0})).is_empty());
    assert!(validate(&json!({})).is_empty());
}

#[test]
fn photo_rejects_in_out() {
    assert_eq!(
        errs(json!({"file":"a.jpg","rights":"x","in":1.0})),
        vec!["사진 배경에는 in, out을 쓰지 않습니다."]
    );
}
