use std::path::PathBuf;

use vengine_core::theme::load_theme;

/// 테마의 signature.logo·sound 상대 경로는 테마 폴더 기준이다(작업 폴더·에피소드 폴더와 무관). 절대 경로와 ~는 그대로 푼다.
#[test]
fn signature_assets_resolve_against_themes_dir() {
    let dir = tempfile::tempdir().unwrap();
    let themes = dir.path().join("테마 폴더");
    std::fs::create_dir_all(&themes).unwrap();
    std::fs::write(
        themes.join("채널.toml"),
        "name = \"채널\"\n[signature]\nlogo = \"로고/logo.png\"\nsound = \"sig.wav\"\n",
    )
    .unwrap();
    let t = load_theme("채널", Some(&themes)).unwrap();
    assert_eq!(
        t.signature.logo.as_deref(),
        Some(themes.join("로고/logo.png").as_path())
    );
    assert_eq!(
        t.signature.sound.as_deref(),
        Some(themes.join("sig.wav").as_path())
    );

    std::fs::write(
        themes.join("절대.toml"),
        "name = \"절대\"\n[signature]\nlogo = \"/abs/logo.png\"\nsound = \"~/sig.wav\"\n",
    )
    .unwrap();
    let t = load_theme("절대", Some(&themes)).unwrap();
    assert_eq!(t.signature.logo, Some(PathBuf::from("/abs/logo.png")));
    let home = PathBuf::from(std::env::var("HOME").unwrap());
    assert_eq!(t.signature.sound, Some(home.join("sig.wav")));
}

/// `[caption] question`은 선택 키. 없으면 None(자막은 강조색 y를 쓴다).
#[test]
fn caption_question_color_is_optional() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("a.toml"),
        "name = \"a\"\n[caption]\nquestion = \"#FF8800\"\n",
    )
    .unwrap();
    assert_eq!(
        load_theme("a", Some(dir.path())).unwrap().caption.question,
        Some([0xFF, 0x88, 0x00, 255])
    );
    std::fs::write(dir.path().join("b.toml"), "name = \"b\"\n").unwrap();
    assert_eq!(
        load_theme("b", Some(dir.path())).unwrap().caption.question,
        None
    );
    std::fs::write(
        dir.path().join("c.toml"),
        "name = \"c\"\n[caption]\nquestion = \"red\"\n",
    )
    .unwrap();
    assert!(load_theme("c", Some(dir.path())).is_err());
}

/// 테마 폴더가 없거나 그 채널의 파일이 없으면 내장 중립 테마를 쓴다.
#[test]
fn missing_theme_falls_back_to_builtin() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(load_theme("없는 채널", None).unwrap().name, "default");
    let t = load_theme("없는 채널", Some(dir.path())).unwrap();
    assert_eq!(t.name, "default");
    assert!(t.signature.logo.is_none() && t.signature.sound.is_none());
}
