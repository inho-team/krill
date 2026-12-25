use super::voice;
use crate::args::NarrationCmd;
use vengine_cli::narration;
use vengine_core::{Episode, Error};
use vengine_render::Failure;

/// 내레이션 하위 명령 cmd를 실행하고 결과를 명령줄 형식으로 출력한다.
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
            eprintln!("내레이션 화자 일관성: {report}");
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
                            Failure::Other(format!("문장 파일을 교체하지 않았다. {msg}"))
                        }
                        other => other,
                    });
                }
            };
            println!("split.json을 썼다");
            println!("문장별 목소리: {report}");
            if low.is_empty() {
                Ok(())
            } else {
                Err(Failure::LowConfidence(low))
            }
        }
        NarrationCmd::Draft { episode, out, cps } => {
            if !(cps.is_finite() && cps > 0.0) {
                return Err(Failure::Validation(vec![format!(
                    "--cps는 0보다 커야 한다: {cps}"
                )]));
            }
            let d = narration::draft(&episode, out.as_deref(), cps)?;
            for (id, secs) in &d.lines {
                println!("{id}  {secs:.1}초");
            }
            let stills = d.dir.parent().unwrap_or(&d.dir).join("stills");
            println!(
                "임시 WAV {}개(합계 {:.1}초)를 썼다: {}",
                d.lines.len(),
                d.total,
                d.dir.display()
            );
            println!("회차 audio/는 건드리지 않았다. 확인할 때는 --audio로 이 폴더를 준다:");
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
