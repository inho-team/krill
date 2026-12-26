use std::path::{Path, PathBuf};

use vengine_cli::data;
use vengine_core::{Episode, Error, Timeline};
use vengine_render::Failure;

pub(crate) fn schema_cmd(kind: Option<&str>, json: bool) -> std::result::Result<(), Failure> {
    use vengine_cli::schema;
    if json {
        let v = schema::to_json(kind).map_err(|m| Failure::Validation(vec![m]))?;
        println!("{}", serde_json::to_string_pretty(&v).map_err(Error::from)?);
    } else {
        print!(
            "{}",
            schema::to_text(kind).map_err(|m| Failure::Validation(vec![m]))?
        );
    }
    Ok(())
}

pub(crate) fn data_fetch() -> std::result::Result<(), Failure> {
    let dir = vengine_map::cache_dir()?;
    for step in data::fetch(&dir)? {
        match step {
            data::Step::Exists(p) => println!("already there: {}", p.display()),
            data::Step::Downloaded(p) => println!("downloaded: {}", p.display()),
        }
    }
    Ok(())
}

pub(crate) fn data_imagery(
    episode: &Path,
    audio: Option<PathBuf>,
) -> std::result::Result<(), Failure> {
    let text = std::fs::read_to_string(episode).map_err(Error::from)?;
    let ep: Episode = serde_json::from_str(&text).map_err(Error::from)?;
    let audio_dir = audio.unwrap_or_else(|| ep.paths(episode).audio_dir);
    let tl = Timeline::build(&ep, &audio_dir)?;
    let size = ep.format.aspect.size();
    let mut any = false;
    let mut failed = 0usize;
    for (i, s) in ep.scenes.iter().enumerate() {
        let Some((src, ids)) = vengine_map::imagery::needed_tiles(s, &tl, size)? else {
            continue;
        };
        any = true;
        println!("scene {}: {}, checking {} tiles", i + 1, src.id, ids.len());
        let rep = data::fetch_tiles(src, &ids)?;
        println!(
            "  already there {}, downloaded {}, out of coverage {}, failed {}",
            rep.existed,
            rep.downloaded,
            rep.outside,
            rep.failed.len()
        );
        if rep.outside > 0 {
            println!(
                "  tiles out of coverage are left empty and the map plate shows there ({} covers: {})",
                src.id, src.coverage
            );
        }
        if let Some(m) = &rep.server_message {
            println!("  server response: {m}");
        }
        for u in rep.failed.iter().take(5) {
            println!("  failed: {u}");
        }
        if !rep.failed.is_empty() {
            if src.coverage == "worldwide" {
                println!(
                    "  this may be a server error. Run the same command again later to download only the missing tiles"
                );
            } else {
                println!(
                    "  {} covers: {}. Outside it, use the worldwide source (s2cloudless-2016)",
                    src.id, src.coverage
                );
            }
        }
        failed += rep.failed.len();
    }
    if !any {
        println!("no map scene uses imagery");
    }
    if failed > 0 {
        return Err(Failure::Other(format!(
            "failed to download {failed} satellite photo tiles"
        )));
    }
    Ok(())
}
