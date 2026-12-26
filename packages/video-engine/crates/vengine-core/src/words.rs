use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{Result, WordRef};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    pub start: f32,
    pub end: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LineWords {
    pub id: String,
    pub words: Vec<Word>,
}

/// `<audio_dir>/<id>.words.json`
pub fn path(audio_dir: &Path, id: &str) -> PathBuf {
    audio_dir.join(format!("{id}.words.json"))
}

/// Reads the word timing file. None when absent.
pub fn load(audio_dir: &Path, id: &str) -> Result<Option<LineWords>> {
    let p = path(audio_dir, id);
    if !p.exists() {
        return Ok(None);
    }
    Ok(Some(serde_json::from_str(&std::fs::read_to_string(&p)?)?))
}

/// Writes the word timing file and returns its path.
pub fn save(audio_dir: &Path, w: &LineWords) -> Result<PathBuf> {
    let p = path(audio_dir, &w.id);
    std::fs::write(&p, serde_json::to_string_pretty(w)?)?;
    Ok(p)
}

/// Whether the words file is older than the sentence WAV (the WAV was made again without updating words). False when either is missing.
pub fn is_stale(audio_dir: &Path, id: &str) -> bool {
    let mtime = |p: PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    match (
        mtime(audio_dir.join(format!("{id}.wav"))),
        mtime(path(audio_dir, id)),
    ) {
        (Some(wav), Some(words)) => words < wav,
        _ => false,
    }
}

/// Drops spaces and punctuation and keeps only letters and digits in lowercase.
pub fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Time of a word reference (seconds within the sentence WAV; the start of the first matching whisper word).
///  Spaces and punctuation are dropped first. It matches when the string joined from whisper word i onward **starts** with the text being looked for ("여든일곱곳," ↔ `여든일곱`, "십사"+"일"+"아침" ↔ `십사 일 아침`). Returns the `nth` match, or None.
pub fn find(lw: &LineWords, r: &WordRef) -> Option<f32> {
    let target = normalize(&r.text);
    if target.is_empty() || r.nth == 0 {
        return None;
    }
    let norm: Vec<String> = lw.words.iter().map(|w| normalize(&w.text)).collect();
    let mut seen = 0;
    for i in 0..norm.len() {
        if norm[i].is_empty() {
            continue;
        }
        let mut joined = String::new();
        for n in &norm[i..] {
            joined.push_str(n);
            if joined.len() >= target.len() {
                break;
            }
        }
        if joined.starts_with(&target) {
            seen += 1;
            if seen == r.nth {
                return Some(lw.words[i].start);
            }
        }
    }
    None
}

/// Word list for error messages: `참여 / 대학은 / 여든일곱곳,`
pub fn listing(lw: &LineWords) -> String {
    lw.words
        .iter()
        .map(|w| w.text.as_str())
        .collect::<Vec<_>>()
        .join(" / ")
}

/// Compares the script narration with the word times lw to find the time for reference r.
pub fn locate(narration: &str, lw: &LineWords, r: &WordRef) -> Option<f32> {
    let target = normalize(&r.text);
    if target.is_empty() || r.nth == 0 {
        return None;
    }
    let stoks: Vec<Vec<char>> = narration
        .split_whitespace()
        .map(|t| normalize(t).chars().collect::<Vec<_>>())
        .filter(|t| !t.is_empty())
        .collect();
    let script: Vec<char> = stoks.concat();
    let tchars: Vec<char> = target.chars().collect();
    let Some(pos) = nth_index(&script, &tchars, r.nth) else {
        return find(lw, r);
    };
    let wtoks: Vec<Vec<char>> = lw
        .words
        .iter()
        .map(|w| normalize(&w.text).chars().collect())
        .collect();
    if lw.words.is_empty() {
        return None;
    }
    let groups = align(&stoks, &wtoks);
    let mut acc = 0;
    let mut tok = 0;
    for (k, t) in stoks.iter().enumerate() {
        if pos < acc + t.len() {
            tok = k;
            break;
        }
        acc += t.len();
    }
    let in_tok = pos - acc;
    if let Some(g) = groups.iter().find(|g| g.s.contains(&tok)) {
        let before: usize = stoks[g.s.start..tok].iter().map(|t| t.len()).sum::<usize>() + in_tok;
        if stoks[g.s.clone()]
            .iter()
            .flatten()
            .eq(wtoks[g.w.clone()].iter().flatten())
        {
            let mut boundary = 0;
            for index in g.w.clone() {
                if boundary == before && !wtoks[index].is_empty() {
                    return Some(lw.words[index].start);
                }
                boundary += wtoks[index].len();
            }
        }
        let total: usize = stoks[g.s.clone()].iter().map(|t| t.len()).sum();
        let (a, b) = (lw.words[g.w.start].start, lw.words[g.w.end - 1].end);
        return Some(a + (b - a).max(0.0) * before as f32 / total.max(1) as f32);
    }
    if let Some(g) = groups.iter().find(|g| g.s.start > tok) {
        return Some(lw.words[g.w.start].start);
    }
    groups
        .iter()
        .rev()
        .find(|g| g.s.end <= tok)
        .map(|g| lw.words[g.w.end - 1].end)
        .or(Some(lw.words[0].start))
}

fn nth_index(hay: &[char], needle: &[char], nth: usize) -> Option<usize> {
    let mut seen = 0;
    for i in 0..hay.len().saturating_sub(needle.len() - 1) {
        if hay[i..].starts_with(needle) {
            seen += 1;
            if seen == nth {
                return Some(i);
            }
        }
    }
    None
}

/// Script word range `s` ↔ whisper word range `w`
struct Group {
    s: std::ops::Range<usize>,
    w: std::ops::Range<usize>,
}

const MAX_GROUP: usize = 3;

/// Aligns groups of words (dynamic programming). Group cost = (1 − similarity) × average size; skip cost = 1.
fn align(s: &[Vec<char>], w: &[Vec<char>]) -> Vec<Group> {
    let (m, n) = (s.len(), w.len());
    let mut cost = vec![vec![f32::MAX; n + 1]; m + 1];
    let mut back = vec![vec![(0usize, 0usize, false); n + 1]; m + 1];
    cost[0][0] = 0.0;
    for i in 0..=m {
        for j in 0..=n {
            let c = cost[i][j];
            if c == f32::MAX {
                continue;
            }
            let mut relax =
                |ni: usize, nj: usize, add: f32, grp: bool, cost: &mut Vec<Vec<f32>>| {
                    if c + add < cost[ni][nj] {
                        cost[ni][nj] = c + add;
                        back[ni][nj] = (i, j, grp);
                    }
                };
            if i < m {
                relax(i + 1, j, 1.0, false, &mut cost);
            }
            if j < n {
                relax(
                    i,
                    j + 1,
                    if w[j].is_empty() { 0.0 } else { 1.0 },
                    false,
                    &mut cost,
                );
            }
            for a in 1..=MAX_GROUP.min(m - i) {
                for b in 1..=MAX_GROUP.min(n - j) {
                    let sim = similarity(&s[i..i + a].concat(), &w[j..j + b].concat());
                    relax(
                        i + a,
                        j + b,
                        (1.0 - sim) * (a + b) as f32 / 2.0,
                        true,
                        &mut cost,
                    );
                }
            }
        }
    }
    let mut out = Vec::new();
    let (mut i, mut j) = (m, n);
    while i > 0 || j > 0 {
        let (pi, pj, grp) = back[i][j];
        if grp {
            out.push(Group { s: pi..i, w: pj..j });
        }
        (i, j) = (pi, pj);
    }
    out.reverse();
    out
}

/// Similarity 0..1 between the script group `a` (as read aloud) and the whisper group `b`.
/// When `b` has digits ("87곳"), drops the digits and only checks whether the remaining characters ("곳") match the end of `a` (numbers can be read in several ways).
fn similarity(a: &[char], b: &[char]) -> f32 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }
    if b.iter().any(|c| c.is_ascii_digit()) {
        let rest: Vec<char> = b.iter().copied().filter(|c| !c.is_ascii_digit()).collect();
        if rest.is_empty() {
            return 0.6;
        }
        if a.ends_with(&rest) && a.len() > rest.len() {
            return 0.85;
        }
        let tail = &a[a.len().saturating_sub(rest.len())..];
        return 0.7 * (1.0 - lev(tail, &rest) as f32 / rest.len().max(tail.len()) as f32);
    }
    1.0 - lev(a, b) as f32 / a.len().max(b.len()) as f32
}

fn lev(a: &[char], b: &[char]) -> usize {
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb))
                .min(prev[j + 1] + 1)
                .min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}
