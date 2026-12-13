//! Pure layout edits that mirror the desktop layout editor semantics.

use krill_protocol::api::TermId;
use krill_protocol::layout::{Layout, MAX_PANES, MAX_SPACES, MAX_TABS, Node, Space, SplitDir, Tab};

use super::{EditError, PanePath};

const MAX_DEPTH: usize = 8;
const MAX_NAME_CHARS: usize = 80;
const MAX_PATH_BYTES: usize = 4096;
const MIN_RATIO: f32 = 0.1;
const MAX_RATIO: f32 = 0.9;

/// Returns the terminal of the pane at `path`, or `None` if `path` does not name a pane.
pub fn pane_at(node: &Node, path: &[u8]) -> Option<Option<TermId>> {
    match (node, path.split_first()) {
        (Node::Pane { term }, None) => Some(*term),
        (Node::Split { a, b, .. }, Some((step, rest))) => match step {
            0 => pane_at(a, rest),
            1 => pane_at(b, rest),
            _ => None,
        },
        _ => None,
    }
}

/// Finds the only pane showing `term`; returns `None` if there is none or more than one.
pub fn pane_path(node: &Node, term: TermId) -> Option<PanePath> {
    let mut found = panes(node)
        .into_iter()
        .filter(|(_, pane_term)| *pane_term == Some(term));
    let (path, _) = found.next()?;
    found.next().is_none().then_some(path)
}

/// Lists every pane in `a`-before-`b` order with its path.
pub fn panes(node: &Node) -> Vec<(PanePath, Option<TermId>)> {
    let mut out = Vec::new();
    collect_panes(node, &mut Vec::new(), &mut out);
    out
}

fn collect_panes(node: &Node, path: &mut PanePath, out: &mut Vec<(PanePath, Option<TermId>)>) {
    match node {
        Node::Pane { term } => out.push((path.clone(), *term)),
        Node::Split { a, b, .. } => {
            for (step, child) in [(0, a), (1, b)] {
                path.push(step);
                collect_panes(child, path, out);
                let _popped = path.pop();
            }
        }
    }
}

fn depth(node: &Node) -> usize {
    match node {
        Node::Pane { .. } => 1,
        Node::Split { a, b, .. } => 1 + depth(a).max(depth(b)),
    }
}

fn same_topology(left: &Node, right: &Node) -> bool {
    match (left, right) {
        (Node::Pane { term: a }, Node::Pane { term: b }) => a == b,
        (
            Node::Split {
                dir: dir_a,
                a: a1,
                b: b1,
                ..
            },
            Node::Split {
                dir: dir_b,
                a: a2,
                b: b2,
                ..
            },
        ) => dir_a == dir_b && same_topology(a1, a2) && same_topology(b1, b2),
        _ => false,
    }
}

/// Appends a space; the name is trimmed and must have 1 to 80 characters.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Invalid`] for a blank or long name, a path over
/// 4096 bytes, or when the layout already has 64 spaces.
pub fn add_space(
    path: &str,
    name: &str,
    id: String,
    worktree: Option<i64>,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let path = path.to_owned();
    let name = name.trim().to_owned();
    move |layout| {
        let chars = name.chars().take(MAX_NAME_CHARS + 1).count();
        if !(1..=MAX_NAME_CHARS).contains(&chars) || path.len() > MAX_PATH_BYTES {
            return Err(EditError::Invalid("공간 이름이나 경로가 올바르지 않습니다"));
        }
        if layout.spaces.len() >= MAX_SPACES {
            return Err(EditError::Invalid("공간이 너무 많습니다"));
        }
        let mut next = layout.clone();
        next.spaces.push(Space {
            id: id.clone(),
            name: name.clone(),
            path: path.clone(),
            worktree,
            tabs: Vec::new(),
        });
        Ok(next)
    }
}

/// Appends a tab with one pane to a space.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Invalid`] if the space is missing or has 32 tabs.
pub fn add_tab(
    space_id: &str,
    term: Option<TermId>,
    id: String,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let space_id = space_id.to_owned();
    move |layout| {
        edit_space(layout, &space_id, |space| {
            if space.tabs.len() >= MAX_TABS {
                return Err(EditError::Invalid("탭이 너무 많습니다"));
            }
            let mut next = space.clone();
            next.tabs.push(Tab {
                id: id.clone(),
                title: None,
                root: Node::Pane { term },
            });
            Ok(next)
        })
    }
}

/// Splits a pane, putting the new pane second with a ratio of one half.
///
/// The pane is found at `path`, or by `expected` when the tree moved; an empty pane
/// (`expected` is `None`) needs `original_root` to have the same topology as the tab now.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Conflict`] if the pane is gone or moved, and with
/// [`EditError::Invalid`] past 16 panes or a depth of 8.
pub fn split_pane(
    tab_id: &str,
    path: PanePath,
    dir: SplitDir,
    expected: Option<TermId>,
    original_root: Option<Node>,
    new_term: Option<TermId>,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    edit_pane(tab_id, path, expected, original_root, move |term| {
        Some(Node::Split {
            dir,
            ratio: 0.5,
            a: Box::new(Node::Pane { term }),
            b: Box::new(Node::Pane { term: new_term }),
        })
    })
}

/// Closes a pane; its sibling takes the parent's place, and a root pane removes the tab.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Conflict`] if the pane is gone or moved.
pub fn close_pane(
    tab_id: &str,
    path: PanePath,
    expected: Option<TermId>,
    original_root: Option<Node>,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    edit_pane(tab_id, path, expected, original_root, |_| None)
}

/// Removes a tab.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Conflict`] if the tab is gone.
pub fn close_tab(tab_id: &str) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let tab_id = tab_id.to_owned();
    move |layout| edit_tab(layout, &tab_id, |_| Ok(None))
}

/// Sets a tab title; the title is trimmed and an empty one clears it.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Invalid`] for a title over 80 characters and with
/// [`EditError::Conflict`] if the tab is gone.
pub fn rename_tab(tab_id: &str, title: &str) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let tab_id = tab_id.to_owned();
    let title = title.trim().to_owned();
    move |layout| {
        if title.chars().take(MAX_NAME_CHARS + 1).count() > MAX_NAME_CHARS {
            return Err(EditError::Invalid("탭 이름이 너무 깁니다"));
        }
        edit_tab(layout, &tab_id, |tab| {
            let mut next = tab.clone();
            next.title = (!title.is_empty()).then(|| title.clone());
            Ok(Some(next))
        })
    }
}

/// Moves a tab to `index` within its space; an index past the end moves it last.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Invalid`] if the space or tab is missing.
pub fn move_tab(
    space_id: &str,
    tab_id: &str,
    index: usize,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let space_id = space_id.to_owned();
    let tab_id = tab_id.to_owned();
    move |layout| {
        edit_space(layout, &space_id, |space| {
            let mut next = space.clone();
            let from = next
                .tabs
                .iter()
                .position(|tab| tab.id == tab_id)
                .ok_or(EditError::Invalid("탭이 없습니다"))?;
            let tab = next.tabs.remove(from);
            next.tabs.insert(index.min(next.tabs.len()), tab);
            Ok(next)
        })
    }
}

/// Sets the ratio of the split at `path`, clamped to 0.1 through 0.9.
///
/// A path that does not name a split leaves the tab unchanged.
///
/// # Errors
///
/// The returned edit fails with [`EditError::Invalid`] for a NaN ratio and with
/// [`EditError::Conflict`] if the tab is gone.
pub fn set_ratio(
    tab_id: &str,
    path: PanePath,
    ratio: f32,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let tab_id = tab_id.to_owned();
    move |layout| {
        if ratio.is_nan() {
            return Err(EditError::Invalid("분할 비율이 올바르지 않습니다"));
        }
        let ratio = ratio.clamp(MIN_RATIO, MAX_RATIO);
        edit_tab(layout, &tab_id, |tab| {
            let mut next = tab.clone();
            next.root = with_ratio(&tab.root, &path, ratio);
            Ok(Some(next))
        })
    }
}

fn edit_space(
    layout: &Layout,
    id: &str,
    change: impl FnOnce(&Space) -> Result<Space, EditError>,
) -> Result<Layout, EditError> {
    let index = layout
        .spaces
        .iter()
        .position(|space| space.id == id)
        .ok_or(EditError::Invalid("공간이 없습니다"))?;
    let mut next = layout.clone();
    let slot = next
        .spaces
        .get_mut(index)
        .ok_or(EditError::Invalid("공간이 없습니다"))?;
    *slot = change(slot)?;
    Ok(next)
}

fn edit_tab(
    layout: &Layout,
    id: &str,
    change: impl FnOnce(&Tab) -> Result<Option<Tab>, EditError>,
) -> Result<Layout, EditError> {
    let (space_index, tab_index) = layout
        .spaces
        .iter()
        .enumerate()
        .find_map(|(space_index, space)| {
            let tab_index = space.tabs.iter().position(|tab| tab.id == id)?;
            Some((space_index, tab_index))
        })
        .ok_or(EditError::Conflict)?;
    let mut next = layout.clone();
    let tabs = &mut next
        .spaces
        .get_mut(space_index)
        .ok_or(EditError::Conflict)?
        .tabs;
    let current = tabs.get(tab_index).ok_or(EditError::Conflict)?;
    match change(current)? {
        Some(revised) => {
            let slot = tabs.get_mut(tab_index).ok_or(EditError::Conflict)?;
            *slot = revised;
        }
        None => {
            let _removed = tabs.remove(tab_index);
        }
    }
    Ok(next)
}

fn edit_pane(
    tab_id: &str,
    path: PanePath,
    expected: Option<TermId>,
    original_root: Option<Node>,
    change: impl Fn(Option<TermId>) -> Option<Node>,
) -> impl Fn(&Layout) -> Result<Layout, EditError> {
    let tab_id = tab_id.to_owned();
    move |layout| {
        edit_tab(layout, &tab_id, |tab| {
            let target = resolve_target(&tab.root, &path, expected, original_root.as_ref())?;
            let replacement = change(expected);
            let Some(root) = replace_at(&tab.root, &target, replacement) else {
                return Ok(None);
            };
            if depth(&root) > MAX_DEPTH || panes(&root).len() > MAX_PANES {
                return Err(EditError::Invalid("칸을 더 나눌 수 없습니다"));
            }
            let mut next = tab.clone();
            next.root = root;
            Ok(Some(next))
        })
    }
}

fn resolve_target(
    root: &Node,
    path: &[u8],
    expected: Option<TermId>,
    original_root: Option<&Node>,
) -> Result<PanePath, EditError> {
    let target = match expected {
        Some(term) if pane_at(root, path) == Some(Some(term)) => path.to_vec(),
        Some(term) => pane_path(root, term).ok_or(EditError::Conflict)?,
        None => {
            let original = original_root.ok_or(EditError::Conflict)?;
            if !same_topology(root, original) {
                return Err(EditError::Conflict);
            }
            path.to_vec()
        }
    };
    if pane_at(root, &target) == Some(expected) {
        Ok(target)
    } else {
        Err(EditError::Conflict)
    }
}

/// Replaces the node at `path`; `None` removes it and lets the sibling take its parent's place.
fn replace_at(node: &Node, path: &[u8], replacement: Option<Node>) -> Option<Node> {
    let Some((step, rest)) = path.split_first() else {
        return replacement;
    };
    let Node::Split { dir, ratio, a, b } = node else {
        return Some(node.clone());
    };
    let (a, b) = if *step == 0 {
        (replace_at(a, rest, replacement), Some((**b).clone()))
    } else {
        (Some((**a).clone()), replace_at(b, rest, replacement))
    };
    match (a, b) {
        (Some(a), Some(b)) => Some(Node::Split {
            dir: *dir,
            ratio: *ratio,
            a: Box::new(a),
            b: Box::new(b),
        }),
        (a, b) => a.or(b),
    }
}

fn with_ratio(node: &Node, path: &[u8], ratio: f32) -> Node {
    let Node::Split {
        dir,
        ratio: current,
        a,
        b,
    } = node
    else {
        return node.clone();
    };
    let (current, a, b) = match path.split_first() {
        None => (ratio, a.clone(), b.clone()),
        Some((0, rest)) => (*current, Box::new(with_ratio(a, rest, ratio)), b.clone()),
        Some((1, rest)) => (*current, a.clone(), Box::new(with_ratio(b, rest, ratio))),
        Some(_) => (*current, a.clone(), b.clone()),
    };
    Node::Split {
        dir: *dir,
        ratio: current,
        a,
        b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{new_layout_id, new_request_id};

    fn pane(term: Option<TermId>) -> Node {
        Node::Pane { term }
    }

    fn split(dir: SplitDir, ratio: f32, a: Node, b: Node) -> Node {
        Node::Split {
            dir,
            ratio,
            a: Box::new(a),
            b: Box::new(b),
        }
    }

    fn layout_with(root: Node) -> Layout {
        Layout {
            rev: 7,
            spaces: vec![Space {
                id: "s".into(),
                name: "space".into(),
                path: "/p".into(),
                worktree: None,
                tabs: vec![Tab {
                    id: "t".into(),
                    title: None,
                    root,
                }],
            }],
        }
    }

    fn root_of(layout: &Layout) -> &Node {
        &layout.spaces[0].tabs[0].root
    }

    fn balanced(first: TermId, count: u32) -> Node {
        if count == 1 {
            return pane(Some(first));
        }
        let half = count / 2;
        split(
            SplitDir::Row,
            0.5,
            balanced(first, half),
            balanced(first + half, count - half),
        )
    }

    #[test]
    fn split_puts_new_pane_second_with_half_ratio() {
        let layout = layout_with(pane(Some(1)));
        let out = split_pane("t", vec![], SplitDir::Row, Some(1), None, Some(2))(&layout).unwrap();
        assert_eq!(
            root_of(&out),
            &split(SplitDir::Row, 0.5, pane(Some(1)), pane(Some(2)))
        );
        assert_eq!(out.rev, 7);
    }

    #[test]
    fn close_pane_promotes_sibling_and_keeps_ratio_chain() {
        let inner = split(SplitDir::Column, 0.3, pane(Some(1)), pane(Some(2)));
        let layout = layout_with(split(SplitDir::Row, 0.5, inner.clone(), pane(Some(3))));
        let out = close_pane("t", vec![1], Some(3), None)(&layout).unwrap();
        assert_eq!(root_of(&out), &inner);
    }

    #[test]
    fn close_root_pane_removes_tab() {
        let layout = layout_with(pane(Some(1)));
        let out = close_pane("t", vec![], Some(1), None)(&layout).unwrap();
        assert_eq!(out.spaces[0].tabs.len(), 0);
    }

    #[test]
    fn split_finds_moved_expected_term() {
        let layout = layout_with(split(SplitDir::Row, 0.5, pane(Some(2)), pane(Some(1))));
        let out =
            split_pane("t", vec![0], SplitDir::Column, Some(1), None, Some(9))(&layout).unwrap();
        let expected = split(
            SplitDir::Row,
            0.5,
            pane(Some(2)),
            split(SplitDir::Column, 0.5, pane(Some(1)), pane(Some(9))),
        );
        assert_eq!(root_of(&out), &expected);
    }

    #[test]
    fn split_missing_expected_term_is_conflict() {
        let layout = layout_with(pane(Some(1)));
        let result = split_pane("t", vec![], SplitDir::Row, Some(5), None, None)(&layout);
        assert_eq!(result, Err(EditError::Conflict));
    }

    #[test]
    fn empty_pane_requires_same_topology() {
        let now = split(SplitDir::Row, 0.5, pane(Some(1)), pane(None));
        let layout = layout_with(now);
        let edit = |original| split_pane("t", vec![1], SplitDir::Row, None, original, None);

        let other_ratio = split(SplitDir::Row, 0.7, pane(Some(1)), pane(None));
        assert!(edit(Some(other_ratio))(&layout).is_ok());

        let other_shape = split(SplitDir::Column, 0.5, pane(Some(1)), pane(None));
        assert_eq!(edit(Some(other_shape))(&layout), Err(EditError::Conflict));
        assert_eq!(edit(None)(&layout), Err(EditError::Conflict));
    }

    #[test]
    fn split_past_sixteen_panes_is_invalid() {
        let layout = layout_with(balanced(1, 16));
        let result = split_pane("t", vec![0, 0, 0, 0], SplitDir::Row, Some(1), None, None)(&layout);
        assert!(matches!(result, Err(EditError::Invalid(_))));
    }

    #[test]
    fn split_past_depth_eight_is_invalid() {
        let mut root = pane(Some(1));
        for _ in 0..7 {
            root = split(SplitDir::Row, 0.5, root, pane(None));
        }
        assert_eq!(depth(&root), 8);
        let layout = layout_with(root);
        let result = split_pane("t", vec![0; 7], SplitDir::Row, Some(1), None, None)(&layout);
        assert!(matches!(result, Err(EditError::Invalid(_))));
    }

    #[test]
    fn split_to_exactly_sixteen_panes_succeeds() {
        let layout = layout_with(balanced(1, 15));
        let out =
            split_pane("t", vec![0, 0, 0, 0], SplitDir::Row, Some(1), None, None)(&layout).unwrap();
        assert_eq!(panes(root_of(&out)).len(), 16);
    }

    #[test]
    fn split_to_exactly_depth_eight_succeeds() {
        let mut root = pane(Some(1));
        for _ in 0..6 {
            root = split(SplitDir::Row, 0.5, root, pane(None));
        }
        assert_eq!(depth(&root), 7);
        let layout = layout_with(root);
        let out = split_pane("t", vec![0; 6], SplitDir::Row, Some(1), None, None)(&layout).unwrap();
        assert_eq!(depth(root_of(&out)), 8);
    }

    #[test]
    fn set_ratio_targets_nested_split_only() {
        let inner_a = split(SplitDir::Row, 0.4, pane(Some(1)), pane(Some(2)));
        let inner_b = split(SplitDir::Column, 0.6, pane(Some(3)), pane(Some(4)));
        let root = split(SplitDir::Row, 0.5, inner_a.clone(), inner_b.clone());
        let layout = layout_with(root);

        let out = set_ratio("t", vec![1], 0.8)(&layout).unwrap();
        let expected = split(
            SplitDir::Row,
            0.5,
            inner_a.clone(),
            split(SplitDir::Column, 0.8, pane(Some(3)), pane(Some(4))),
        );
        assert_eq!(root_of(&out), &expected);

        let out = set_ratio("t", vec![0], 0.2)(&layout).unwrap();
        let expected = split(
            SplitDir::Row,
            0.5,
            split(SplitDir::Row, 0.2, pane(Some(1)), pane(Some(2))),
            inner_b,
        );
        assert_eq!(root_of(&out), &expected);

        let deep = split(SplitDir::Row, 0.5, pane(Some(9)), inner_a);
        let layout = layout_with(split(SplitDir::Column, 0.3, pane(Some(8)), deep));
        let out = set_ratio("t", vec![1, 1], 0.7)(&layout).unwrap();
        let expected = split(
            SplitDir::Column,
            0.3,
            pane(Some(8)),
            split(
                SplitDir::Row,
                0.5,
                pane(Some(9)),
                split(SplitDir::Row, 0.7, pane(Some(1)), pane(Some(2))),
            ),
        );
        assert_eq!(root_of(&out), &expected);
    }

    #[test]
    fn rename_trims_and_empty_becomes_none() {
        let layout = layout_with(pane(None));
        let named = rename_tab("t", "  build  ")(&layout).unwrap();
        assert_eq!(named.spaces[0].tabs[0].title.as_deref(), Some("build"));
        let cleared = rename_tab("t", "   ")(&named).unwrap();
        assert_eq!(cleared.spaces[0].tabs[0].title, None);
    }

    #[test]
    fn rename_over_eighty_chars_is_invalid() {
        let layout = layout_with(pane(None));
        assert!(rename_tab("t", &"가".repeat(80))(&layout).is_ok());
        let result = rename_tab("t", &"가".repeat(81))(&layout);
        assert!(matches!(result, Err(EditError::Invalid(_))));
    }

    #[test]
    fn move_tab_clamps_index() {
        let mut layout = layout_with(pane(None));
        for id in ["u", "v"] {
            layout.spaces[0].tabs.push(Tab {
                id: id.into(),
                title: None,
                root: pane(None),
            });
        }
        let ids = |layout: &Layout| -> Vec<String> {
            layout.spaces[0].tabs.iter().map(|t| t.id.clone()).collect()
        };
        let last = move_tab("s", "t", 99)(&layout).unwrap();
        assert_eq!(ids(&last), ["u", "v", "t"]);
        let first = move_tab("s", "v", 0)(&last).unwrap();
        assert_eq!(ids(&first), ["v", "u", "t"]);
    }

    #[test]
    fn set_ratio_clamps_and_ignores_pane_path() {
        let layout = layout_with(split(SplitDir::Row, 0.5, pane(Some(1)), pane(Some(2))));
        let high = set_ratio("t", vec![], 1.5)(&layout).unwrap();
        let low = set_ratio("t", vec![], -3.0)(&layout).unwrap();
        let ratio = |layout: &Layout| match root_of(layout) {
            Node::Split { ratio, .. } => *ratio,
            Node::Pane { .. } => f32::NAN,
        };
        assert!((ratio(&high) - 0.9).abs() < 1e-6);
        assert!((ratio(&low) - 0.1).abs() < 1e-6);
        let unchanged = set_ratio("t", vec![0], 0.7)(&layout).unwrap();
        assert_eq!(unchanged, layout);
    }

    #[test]
    fn add_space_rejects_blank_name_and_long_path() {
        let layout = Layout::default();
        let blank = add_space("/p", "   ", "a".into(), None)(&layout);
        assert!(matches!(blank, Err(EditError::Invalid(_))));
        let long_path = "/".repeat(4097);
        let long = add_space(&long_path, "name", "a".into(), None)(&layout);
        assert!(matches!(long, Err(EditError::Invalid(_))));
        let ok = add_space("/p", " name ", "a".into(), Some(3))(&layout).unwrap();
        assert_eq!(ok.spaces[0].name, "name");
        assert_eq!(ok.spaces[0].worktree, Some(3));
    }

    #[test]
    fn add_space_limit_sixty_four() {
        let mut layout = Layout::default();
        for i in 0..MAX_SPACES {
            layout = add_space("/p", "n", format!("s{i}"), None)(&layout).unwrap();
        }
        let result = add_space("/p", "n", "extra".into(), None)(&layout);
        assert!(matches!(result, Err(EditError::Invalid(_))));
    }

    #[test]
    fn add_tab_limit_thirty_two() {
        let mut layout = layout_with(pane(None));
        layout.spaces[0].tabs.clear();
        for i in 0..MAX_TABS {
            layout = add_tab("s", None, format!("t{i}"))(&layout).unwrap();
        }
        let result = add_tab("s", None, "extra".into())(&layout);
        assert!(matches!(result, Err(EditError::Invalid(_))));
        let missing = add_tab("nope", None, "x".into())(&layout);
        assert_eq!(missing, Err(EditError::Invalid("공간이 없습니다")));
    }

    #[test]
    fn unchanged_edit_returns_equal_layout() {
        let layout = layout_with(pane(None));
        assert_eq!(rename_tab("t", "")(&layout).unwrap(), layout);
    }

    #[test]
    fn ids_have_expected_shape() {
        let layout_id = new_layout_id().unwrap();
        assert_eq!(layout_id.matches('-').count(), 1);
        assert!(
            layout_id
                .chars()
                .all(|c| c == '-' || c.is_ascii_digit() || c.is_ascii_lowercase())
        );
        let request = new_request_id().unwrap();
        assert_eq!(request.len(), 32);
        assert!(request.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')));
        assert_ne!(request, new_request_id().unwrap());
    }
}
