//! Commit graph lanes computed from parent hashes, newest commit first.
//!
//! Each lane is a column waiting for one commit. A commit takes the lane that
//! waits for it, its first parent keeps that lane, and further parents of a
//! merge open lanes of their own. Lanes that waited for the same commit join it.

/// How one row of the graph is drawn.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GraphRow {
    /// Column of the commit's dot.
    pub column: usize,
    /// Which lanes run through the row above the dot.
    pub above: Vec<bool>,
    /// Which lanes run on below the dot.
    pub below: Vec<bool>,
    /// Columns this commit's parents continue in.
    pub parents: Vec<usize>,
    /// Columns of other lanes that end at this commit.
    pub joins: Vec<usize>,
}

impl GraphRow {
    /// Number of columns the row needs.
    #[must_use]
    pub fn width(&self) -> usize {
        self.above.len().max(self.below.len()).max(self.column + 1)
    }

    /// The row as one character per column: the dot, lines through, merges, and joins.
    #[must_use]
    pub fn glyphs(&self, merge: bool) -> String {
        let dot = if merge { '◆' } else { '●' };
        (0..self.width())
            .map(|lane| {
                if lane == self.column {
                    dot
                } else if self.joins.contains(&lane) {
                    '╯'
                } else if self.parents.contains(&lane) && !self.lane_above(lane) {
                    '╮'
                } else if self.lane_above(lane) || self.lane_below(lane) {
                    '│'
                } else {
                    ' '
                }
            })
            .collect()
    }

    fn lane_above(&self, lane: usize) -> bool {
        self.above.get(lane).copied().unwrap_or(false)
    }

    fn lane_below(&self, lane: usize) -> bool {
        self.below.get(lane).copied().unwrap_or(false)
    }
}

/// Lays out commits given as `(hash, parents)`, newest first.
///
/// `lanes` carries the open lanes between pages, so a later page continues
/// the graph of the earlier ones.
pub fn layout<'a>(
    commits: impl IntoIterator<Item = (&'a str, &'a [String])>,
    lanes: &mut Vec<Option<String>>,
) -> Vec<GraphRow> {
    commits
        .into_iter()
        .map(|(hash, parents)| place(hash, parents, lanes))
        .collect()
}

fn place(hash: &str, parents: &[String], lanes: &mut Vec<Option<String>>) -> GraphRow {
    let above = occupied(lanes);
    let waiting: Vec<usize> = lanes
        .iter()
        .enumerate()
        .filter(|(_, lane)| lane.as_deref() == Some(hash))
        .map(|(index, _)| index)
        .collect();
    let column = match waiting.first() {
        Some(column) => *column,
        None => free_lane(lanes),
    };
    let joins: Vec<usize> = waiting.iter().skip(1).copied().collect();
    for join in &joins {
        set(lanes, *join, None);
    }
    let mut columns = Vec::with_capacity(parents.len());
    set(lanes, column, parents.first().cloned());
    if !parents.is_empty() {
        columns.push(column);
    }
    for parent in parents.iter().skip(1) {
        let existing = lanes
            .iter()
            .position(|lane| lane.as_deref() == Some(parent.as_str()));
        let lane = existing.unwrap_or_else(|| {
            let lane = free_lane(lanes);
            set(lanes, lane, Some(parent.clone()));
            lane
        });
        columns.push(lane);
    }
    while lanes.last().is_some_and(Option::is_none) {
        drop(lanes.pop());
    }
    GraphRow {
        column,
        above,
        below: occupied(lanes),
        parents: columns,
        joins,
    }
}

fn occupied(lanes: &[Option<String>]) -> Vec<bool> {
    lanes.iter().map(Option::is_some).collect()
}

/// Index of the first empty lane, or a new one at the end.
fn free_lane(lanes: &mut Vec<Option<String>>) -> usize {
    lanes.iter().position(Option::is_none).unwrap_or_else(|| {
        lanes.push(None);
        lanes.len() - 1
    })
}

fn set(lanes: &mut [Option<String>], index: usize, value: Option<String>) {
    if let Some(lane) = lanes.get_mut(index) {
        *lane = value;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(commits: &[(&str, &[&str])]) -> Vec<GraphRow> {
        let owned: Vec<(String, Vec<String>)> = commits
            .iter()
            .map(|(hash, parents)| {
                (
                    (*hash).to_owned(),
                    parents.iter().map(|parent| (*parent).to_owned()).collect(),
                )
            })
            .collect();
        let mut lanes = Vec::new();
        layout(
            owned
                .iter()
                .map(|(hash, parents)| (hash.as_str(), parents.as_slice())),
            &mut lanes,
        )
    }

    #[test]
    fn a_line_of_commits_stays_in_one_lane() {
        let rows = run(&[("c", &["b"]), ("b", &["a"]), ("a", &[])]);
        assert!(rows.iter().all(|row| row.column == 0));
        assert_eq!(rows.last().map(|row| row.below.len()), Some(0));
        assert_eq!(rows[0].glyphs(false), "●");
    }

    #[test]
    fn a_merge_opens_a_lane_that_joins_back() {
        // m merges x into the line b - a; x branched from a.
        let rows = run(&[("m", &["b", "x"]), ("b", &["a"]), ("x", &["a"]), ("a", &[])]);
        assert_eq!(rows[0].column, 0);
        assert_eq!(rows[0].parents, vec![0, 1]);
        assert_eq!(rows[0].glyphs(true), "◆╮");
        assert_eq!(rows[1].column, 0);
        assert_eq!(rows[1].glyphs(false), "●│");
        assert_eq!(rows[2].column, 1);
        assert_eq!(rows[2].glyphs(false), "│●");
        // Both lanes wait for a; it takes the first and the second ends there.
        assert_eq!(rows[3].column, 0);
        assert_eq!(rows[3].joins, vec![1]);
        assert_eq!(rows[3].glyphs(false), "●╯");
    }

    #[test]
    fn pages_continue_the_open_lanes() {
        let mut lanes = Vec::new();
        let first = [("m".to_owned(), vec!["b".to_owned(), "x".to_owned()])];
        let rows = layout(
            first
                .iter()
                .map(|(hash, parents)| (hash.as_str(), parents.as_slice())),
            &mut lanes,
        );
        assert_eq!(rows[0].below, vec![true, true]);
        let second = [("x".to_owned(), vec!["a".to_owned()])];
        let rows = layout(
            second
                .iter()
                .map(|(hash, parents)| (hash.as_str(), parents.as_slice())),
            &mut lanes,
        );
        assert_eq!(rows[0].column, 1);
    }

    #[test]
    fn an_unknown_commit_takes_a_free_lane() {
        // Two branch tips with no shared lane yet.
        let rows = run(&[("t1", &["p"]), ("t2", &["q"])]);
        assert_eq!(rows[0].column, 0);
        assert_eq!(rows[1].column, 1);
    }
}
