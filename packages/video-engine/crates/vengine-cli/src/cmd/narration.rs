use super::voice;
use crate::args::NarrationCmd;
use vengine_cli::narration;
use vengine_core::{Episode, Error};
use vengine_render::Failure;

/// Runs the narration subcommand cmd and prints the result for the command line.
pub(crate) fn narration_cmd(cmd: NarrationCmd) -> std::result::Result<(), Failure> {
    match cmd {
        NarrationCmd::Split {
            full,
            episode,
            model,
            speaker,
        } => {
            let ep: Episode =
                serde_json::from_slice(&std::fs::read(&episode).map_err(Error::from)?)
                    .map_err(Error::from)?;
            let report = voice::inspect(&full, &episode)?;
            eprintln!("narration speaker consistency: {report}");
            let dir = ep.paths(&episode).audio_dir;
            let ids: Vec<String> = ep.lines.iter().map(|line| line.id.clone()).collect();
            let previous = narration::Recordings::keep(&dir, &ids)?;
            let split =
                narration::split_speaker(&full, &episode, model.as_deref(), speaker.as_deref())
                    .map_err(Failure::from);
            let checked =
                split.and_then(|low| voice::lines(&dir, &episode).map(|report| (low, report)));
            let (low, report) = match checked {
                Ok(done) => done,
                Err(err) => {
                    previous.restore()?;
                    return Err(match err {
                        Failure::Other(msg) => {
                            Failure::Other(format!("the sentence files were not replaced. {msg}"))
                        }
                        other => other,
                    });
                }
            };
            println!("wrote split.json");
            println!("voice per sentence: {report}");
            if low.is_empty() {
                Ok(())
            } else {
                Err(Failure::LowConfidence(low))
            }
        }
        NarrationCmd::Draft { episode, out, cps } => {
            if !(cps.is_finite() && cps > 0.0) {
                return Err(Failure::Validation(vec![format!(
                    "--cps must be greater than 0: {cps}"
                )]));
            }
            let d = narration::draft(&episode, out.as_deref(), cps)?;
            for (id, secs) in &d.lines {
                println!("{id}  {secs:.1}s");
            }
            let stills = d.dir.parent().unwrap_or(&d.dir).join("stills");
            println!(
                "wrote {} draft WAVs ({:.1}s in total): {}",
                d.lines.len(),
                d.total,
                d.dir.display()
            );
            println!(
                "The episode's audio/ was not touched. To check with these files, pass this folder with --audio:"
            );
            println!(
                "  vengine check \"{}\" --audio \"{}\"",
                episode.display(),
                d.dir.display()
            );
            println!(
                "  vengine render \"{}\" --audio \"{}\" --stills \"{}\" --stills-only",
                episode.display(),
                d.dir.display(),
                stills.display()
            );
            println!(
                "  vengine frame \"{}\" --audio \"{}\" --at n01.end-0.3 --out frame.png",
                episode.display(),
                d.dir.display()
            );
            Ok(())
        }
    }
}
