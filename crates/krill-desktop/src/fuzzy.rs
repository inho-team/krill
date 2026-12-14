//! Fuzzy matching for the command palette and Go to, with the Flutter app's scores.

/// A match of a query in a text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Match {
    /// Higher is better: contiguous matches beat subsequences, earlier beats later.
    pub score: i32,
    /// Character indices of `text` that matched, in order.
    pub positions: Vec<usize>,
}

fn folded(text: &str) -> Vec<char> {
    // One char per char keeps positions aligned with the original text.
    text.chars()
        .map(|c| c.to_lowercase().next().unwrap_or(c))
        .collect()
}

fn index_score(index: usize, cap: i32) -> i32 {
    i32::try_from(index).unwrap_or(cap).min(cap)
}

/// Matches `query` against `text`, ignoring case and surrounding blanks in the query.
///
/// An empty query matches everything with score 0. A contiguous match scores 200 at the
/// start, else `100 - start` (start capped at 40), plus its length. A subsequence match
/// scores `45 - gaps - first` with gaps capped at 30 and the first index at 10.
#[must_use]
pub fn fuzzy_match(query: &str, text: &str) -> Option<Match> {
    let needle = folded(query.trim());
    let haystack = folded(text);
    if needle.is_empty() {
        return Some(Match {
            score: 0,
            positions: Vec::new(),
        });
    }
    if let Some(start) = haystack
        .windows(needle.len())
        .position(|window| window == needle.as_slice())
    {
        let bonus = if start == 0 {
            200
        } else {
            100 - index_score(start, 40)
        };
        return Some(Match {
            score: bonus + index_score(needle.len(), i32::MAX),
            positions: (start..start + needle.len()).collect(),
        });
    }
    let mut positions = Vec::with_capacity(needle.len());
    let mut wanted = needle.iter();
    let mut next = wanted.next();
    for (index, c) in haystack.iter().enumerate() {
        if next == Some(c) {
            positions.push(index);
            next = wanted.next();
            if next.is_none() {
                break;
            }
        }
    }
    if next.is_some() {
        return None;
    }
    let first = positions.first().copied().unwrap_or(0);
    let last = positions.last().copied().unwrap_or(0);
    let gaps = last + 1 - first - positions.len();
    Some(Match {
        score: 45 - index_score(gaps, 30) - index_score(first, 10),
        positions,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score(query: &str, text: &str) -> Option<i32> {
        fuzzy_match(query, text).map(|found| found.score)
    }

    #[test]
    fn contiguous_matches_rank_by_position() {
        assert_eq!(score("new", "New tab"), Some(203));
        assert_eq!(score("tab", "New tab"), Some(100 - 4 + 3));
        assert!(score("tab", "New tab") > score("ntb", "New tab"));
    }

    #[test]
    fn subsequences_pay_for_gaps_and_late_starts() {
        let found = fuzzy_match("ntb", "New tab").unwrap();
        assert_eq!(found.positions, vec![0, 4, 6]);
        assert_eq!(found.score, 45 - 4);
        assert_eq!(score("xyz", "New tab"), None);
        assert_eq!(score("New tabs", "New tab"), None);
    }

    #[test]
    fn empty_queries_match_everything() {
        assert_eq!(score("  ", "anything"), Some(0));
    }

    #[test]
    fn korean_and_case_are_matched_per_character() {
        let found = fuzzy_match("공간", "새 공간").unwrap();
        assert_eq!(found.positions, vec![2, 3]);
        assert_eq!(score("ABC", "xabc"), Some(99 + 3));
    }
}
