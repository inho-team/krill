use serde::Deserialize;
use vengine_core::Error;

type Result<T> = std::result::Result<T, Error>;

const RATE: f32 = vengine_core::wav::SAMPLE_RATE_HZ as f32;

#[derive(Debug, Clone, PartialEq)]
pub struct Word {
    pub text: String,
    pub start: f32,
    pub end: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineAlign {
    pub first: usize,
    pub last: usize,
    pub score: f32,
}

#[derive(Deserialize)]
struct WhisperJson {
    #[serde(default)]
    transcription: Vec<Segment>,
}

#[derive(Deserialize)]
struct Segment {
    offsets: Offsets,
    #[serde(default)]
    text: String,
}

#[derive(Deserialize)]
struct Offsets {
    from: i64,
    to: i64,
}

/// Converts whisper.cpp `-ojf` JSON (`transcription[].offsets.from/to` in milliseconds, `.text`) to a word list.
/// Drops special tokens such as `[_BEG_]` and pieces without letters (only punctuation).
pub fn parse_whisper_json(json: &str) -> Result<Vec<Word>> {
    let doc: WhisperJson = serde_json::from_str(json)?;
    Ok(doc
        .transcription
        .into_iter()
        .filter_map(|s| {
            let text = s.text.trim().to_string();
            let special = text.starts_with('[') && text.ends_with(']');
            if special || normalize(&text).is_empty() {
                return None;
            }
            Some(Word {
                text,
                start: s.offsets.from as f32 / 1000.0,
                end: s.offsets.to as f32 / 1000.0,
            })
        })
        .collect())
}

/// Drops spaces and punctuation and keeps only letters and digits.
pub fn normalize(s: &str) -> Vec<char> {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Op {
    Diag,
    Del,
    Ins,
}

/// Global alignment (edit distance). When n·m exceeds 2e7, computes only a band around the diagonal.
/// Returns the operations holding the pairs of script character i ↔ recognized character j and the insertions and deletions of cost 1 (in reverse of the backtracking order).
fn align_chars(s: &[char], w: &[char]) -> Vec<(Op, usize, usize)> {
    let (n, m) = (s.len(), w.len());
    let half = if n * m <= 20_000_000 {
        m.max(n) + 1
    } else {
        n.abs_diff(m) + 256
    };
    let center = |i: usize| if n == 0 { 0 } else { i * m / n };
    let lo = |i: usize| center(i).saturating_sub(half);
    let hi = |i: usize| (center(i) + half).min(m);
    let mut off = Vec::with_capacity(n + 2);
    let mut total = 0usize;
    for i in 0..=n {
        off.push(total);
        total += hi(i) - lo(i) + 1;
    }
    const INF: u32 = u32::MAX / 2;
    let mut cost = vec![INF; total];
    let mut dir = vec![Op::Diag; total];
    let at = |i: usize, j: usize| off[i] + (j - lo(i));
    for i in 0..=n {
        for j in lo(i)..=hi(i) {
            if i == 0 && j == 0 {
                cost[at(0, 0)] = 0;
                continue;
            }
            let mut best = INF;
            let mut op = Op::Diag;
            if i > 0 && j > 0 && j > lo(i - 1) && j - 1 <= hi(i - 1) {
                let c = cost[at(i - 1, j - 1)] + u32::from(s[i - 1] != w[j - 1]);
                if c < best {
                    best = c;
                    op = Op::Diag;
                }
            }
            if i > 0 && j >= lo(i - 1) && j <= hi(i - 1) {
                let c = cost[at(i - 1, j)] + 1;
                if c < best {
                    best = c;
                    op = Op::Del;
                }
            }
            if j > lo(i) {
                let c = cost[at(i, j - 1)] + 1;
                if c < best {
                    best = c;
                    op = Op::Ins;
                }
            }
            cost[at(i, j)] = best;
            dir[at(i, j)] = op;
        }
    }
    let (mut i, mut j) = (n, m);
    let mut ops = Vec::new();
    while i > 0 || j > 0 {
        let op = dir[at(i, j)];
        ops.push((op, i, j));
        match op {
            Op::Diag => {
                i -= 1;
                j -= 1;
            }
            Op::Del => i -= 1,
            Op::Ins => j -= 1,
        }
    }
    ops.reverse();
    ops
}

/// Decides the first and last word of each sentence. score = 1 − edit distance / characters in the sentence (0 when below 0).
pub fn assign_lines(lines: &[String], words: &[Word]) -> Vec<LineAlign> {
    if lines.is_empty() {
        return Vec::new();
    }
    let mut s: Vec<char> = Vec::new();
    let mut line_of_s: Vec<usize> = Vec::new();
    let mut line_len = vec![0usize; lines.len()];
    for (li, l) in lines.iter().enumerate() {
        let n = normalize(l);
        line_len[li] = n.len();
        line_of_s.extend(std::iter::repeat_n(li, n.len()));
        s.extend(n);
    }
    let mut w: Vec<char> = Vec::new();
    let mut word_of_w: Vec<usize> = Vec::new();
    for (wi, word) in words.iter().enumerate() {
        let n = normalize(&word.text);
        word_of_w.extend(std::iter::repeat_n(wi, n.len()));
        w.extend(n);
    }
    if words.is_empty() {
        return vec![
            LineAlign {
                first: 0,
                last: 0,
                score: 0.0
            };
            lines.len()
        ];
    }
    let ops = align_chars(&s, &w);

    let mut votes = vec![vec![0u32; lines.len()]; words.len()];
    for &(op, i, j) in &ops {
        if op == Op::Diag {
            votes[word_of_w[j - 1]][line_of_s[i - 1]] += 1;
        }
    }
    let mut line_of_word = vec![0usize; words.len()];
    let mut prev = 0usize;
    for (wi, v) in votes.iter().enumerate() {
        let best = v
            .iter()
            .enumerate()
            .max_by_key(|&(li, &c)| (c, std::cmp::Reverse(li)));
        let li = match best {
            Some((li, &c)) if c > 0 => li,
            _ => prev,
        };
        prev = prev.max(li);
        line_of_word[wi] = prev;
    }

    let mut cost = vec![0u32; lines.len()];
    for &(op, i, j) in &ops {
        match op {
            Op::Diag => {
                if s[i - 1] != w[j - 1] {
                    cost[line_of_s[i - 1]] += 1;
                }
            }
            Op::Del => cost[line_of_s[i - 1]] += 1,
            Op::Ins => cost[line_of_word[word_of_w[j - 1]]] += 1,
        }
    }

    let mut out: Vec<LineAlign> = Vec::with_capacity(lines.len());
    let mut last_seen = 0usize;
    for li in 0..lines.len() {
        let idx: Vec<usize> = (0..words.len())
            .filter(|&k| line_of_word[k] == li)
            .collect();
        let score = if line_len[li] == 0 {
            1.0
        } else {
            (1.0 - cost[li] as f32 / line_len[li] as f32).max(0.0)
        };
        match (idx.first(), idx.last()) {
            (Some(&f), Some(&l)) => {
                last_seen = l;
                out.push(LineAlign {
                    first: f,
                    last: l,
                    score,
                });
            }
            _ => out.push(LineAlign {
                first: last_seen,
                last: last_seen,
                score: 0.0,
            }),
        }
    }
    out
}

const WIN: usize = 960;
const HOP: usize = 480;
const MARGIN: f32 = 0.6;

/// Returns the middle (seconds) of the continuous stretch with the lowest 20ms-window RMS between the last word end of sentence i and the first word start of sentence i+1 (widened by MARGIN on both sides).
/// Returns one fewer than the number of sentences.
pub fn cut_points(samples: &[f32], aligns: &[LineAlign], words: &[Word]) -> Vec<f32> {
    aligns
        .windows(2)
        .map(|p| {
            let (a, b) = (words[p[0].last].end, words[p[1].first].start);
            let (a, b) = if a <= b { (a, b) } else { (b, a) };
            let lo = (a - MARGIN).max(words[p[0].last].start.min(a));
            let hi = (b + MARGIN).min(words[p[1].first].end.max(b));
            quietest_center(samples, lo, hi)
        })
        .collect()
}

fn quietest_center(samples: &[f32], from: f32, to: f32) -> f32 {
    let lo = ((from * RATE) as usize).min(samples.len());
    let hi = ((to * RATE) as usize).min(samples.len());
    if hi < lo + WIN {
        return (from + to) / 2.0;
    }
    let rms: Vec<f32> = (lo..=hi - WIN)
        .step_by(HOP)
        .map(|st| (samples[st..st + WIN].iter().map(|v| v * v).sum::<f32>() / WIN as f32).sqrt())
        .collect();
    let (mi, &min) =
        rms.iter().enumerate().fold(
            (0, &f32::MAX),
            |acc, (i, v)| if v < acc.1 { (i, v) } else { acc },
        );
    let thr = min * 1.5 + 1e-4;
    let (mut a, mut b) = (mi, mi);
    while a > 0 && rms[a - 1] <= thr {
        a -= 1;
    }
    while b + 1 < rms.len() && rms[b + 1] <= thr {
        b += 1;
    }
    let start = lo + a * HOP;
    let end = lo + b * HOP + WIN;
    (start + end) as f32 / 2.0 / RATE
}

#[cfg(test)]
mod tests {
    use super::*;

    // A piece of real `whisper-cli -m large-v3-turbo-q5_0 -l ko -ml 1 -sow -ojf` output
    // ("진시황이 중국을 통일했습니다. 그는 ..." made with `say -v Yuna`; only the `tokens` arrays were removed).
    const SAMPLE: &str = r#"{
	"transcription": [
		{ "timestamps": { "from": "00:00:00,000", "to": "00:00:00,060" }, "offsets": { "from": 0, "to": 60 }, "text": "" },
		{ "timestamps": { "from": "00:00:00,060", "to": "00:00:00,440" }, "offsets": { "from": 60, "to": 440 }, "text": " 진시황이" },
		{ "timestamps": { "from": "00:00:00,440", "to": "00:00:00,770" }, "offsets": { "from": 440, "to": 770 }, "text": " 중국을" },
		{ "timestamps": { "from": "00:00:00,770", "to": "00:00:01,820" }, "offsets": { "from": 770, "to": 1820 }, "text": " 통일했습니다." }
	]
}"#;

    #[test]
    fn parses_whisper_json() {
        let w = parse_whisper_json(SAMPLE).unwrap();
        assert_eq!(
            w,
            vec![
                Word {
                    text: "진시황이".into(),
                    start: 0.06,
                    end: 0.44
                },
                Word {
                    text: "중국을".into(),
                    start: 0.44,
                    end: 0.77
                },
                Word {
                    text: "통일했습니다.".into(),
                    start: 0.77,
                    end: 1.82
                },
            ]
        );
    }
}
