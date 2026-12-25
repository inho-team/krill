use std::{collections::BTreeMap, io};
use vengine_chart::cue_track::{Cue, Track};
#[derive(serde::Deserialize)]
struct Input {
    fps: u32,
    frames: u32,
    tracks: BTreeMap<String, Vec<Cue>>,
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input: Input = serde_json::from_reader(io::stdin().lock())?;
    if input.fps == 0 {
        return Err("invalid fps".into());
    }
    let mut output = BTreeMap::new();
    for (name, cues) in input.tracks {
        let track = Track::new(cues)?;
        output.insert(
            name,
            (0..input.frames)
                .map(|i| track.sample(i as f64 / input.fps as f64))
                .collect::<Vec<_>>(),
        );
    }
    serde_json::to_writer(io::stdout().lock(), &output)?;
    Ok(())
}
