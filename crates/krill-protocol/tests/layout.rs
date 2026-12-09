//! Shared layout validation and serialization tests.

use krill_protocol::layout::{Layout, Node, Space, SplitDir, Tab};

fn layout(root: Node) -> Layout {
    Layout {
        rev: 1,
        spaces: vec![Space {
            id: "space".into(),
            name: "프로젝트".into(),
            path: "/project".into(),
            worktree: None,
            tabs: vec![Tab {
                id: "tab".into(),
                title: None,
                root,
            }],
        }],
    }
}

fn pane() -> Node {
    Node::Pane { term: Some(7) }
}

fn split(dir: SplitDir, ratio: f32, a: Node, b: Node) -> Node {
    Node::Split {
        dir,
        ratio,
        a: Box::new(a),
        b: Box::new(b),
    }
}

fn panes(n: usize) -> Node {
    if n == 1 {
        pane()
    } else {
        split(SplitDir::Row, 0.5, panes(n / 2), panes(n - n / 2))
    }
}

#[test]
fn layout_validate_limits() {
    let mut many = layout(pane());
    many.spaces = (0..65)
        .map(|i| Space {
            id: i.to_string(),
            ..many.spaces[0].clone()
        })
        .collect();
    assert!(many.validate().is_err());
    assert!(layout(panes(17)).validate().is_err());
    assert!(
        layout(split(SplitDir::Row, 0.95, pane(), pane()))
            .validate()
            .is_err()
    );
    let mut duplicate = layout(pane());
    duplicate.spaces.push(duplicate.spaces[0].clone());
    assert!(duplicate.validate().is_err());
}

#[test]
fn layout_roundtrip_json() -> serde_json::Result<()> {
    let tree = layout(split(
        SplitDir::Row,
        0.5,
        pane(),
        split(SplitDir::Column, 0.5, pane(), pane()),
    ));
    assert!(tree.validate().is_ok());
    assert_eq!(
        serde_json::from_str::<Layout>(&serde_json::to_string(&tree)?)?,
        tree
    );
    Ok(())
}

#[test]
fn layout_rejects_oversized_fields() {
    let mut doc = layout(pane());
    let space = &mut doc.spaces[0];
    space.id = "é".repeat(33);
    assert!(doc.validate().is_err());
    doc.spaces[0].id = "é".repeat(32);
    doc.spaces[0].path = "x".repeat(4096);
    doc.spaces[0].name = "한".repeat(80);
    doc.spaces[0].tabs[0].title = Some("한".repeat(80));
    assert!(doc.validate().is_ok());
    doc.spaces[0].path.push('x');
    assert!(doc.validate().is_err());
    let _extra = doc.spaces[0].path.pop();
    doc.spaces[0].tabs[0].id = "x".repeat(65);
    assert!(doc.validate().is_err());
    let _extra = doc.spaces[0].tabs[0].id.pop();
    doc.spaces[0].tabs[0].title = Some("한".repeat(81));
    assert!(doc.validate().is_err());
}
