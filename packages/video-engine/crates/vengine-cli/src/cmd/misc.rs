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
            data::Step::Exists(p) => println!("이미 있다: {}", p.display()),
            data::Step::Downloaded(p) => println!("받았다: {}", p.display()),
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
        println!("장면 {}: {} 타일 {}개 확인", i + 1, src.id, ids.len());
        let rep = data::fetch_tiles(src, &ids)?;
        println!(
            "  이미 있음 {}, 받음 {}, 범위 밖 {}, 실패 {}",
            rep.existed,
            rep.downloaded,
            rep.outside,
            rep.failed.len()
        );
        if rep.outside > 0 {
            println!(
                "  범위 밖 타일은 비워 두고 그 자리에 지도 판이 보인다({} 범위: {})",
                src.id, src.coverage
            );
        }
        if let Some(m) = &rep.server_message {
            println!("  서버 응답: {m}");
        }
        for u in rep.failed.iter().take(5) {
            println!("  실패: {u}");
        }
        if !rep.failed.is_empty() {
            if src.coverage == "전 세계" {
                println!(
                    "  서버 오류일 수 있다. 잠시 뒤 같은 명령을 다시 실행하면 못 받은 타일만 받는다"
                );
            } else {
                println!(
                    "  {} 범위는 {}다. 범위 밖이면 전 세계 출처(s2cloudless-2016)를 쓴다",
                    src.id, src.coverage
                );
            }
        }
        failed += rep.failed.len();
    }
    if !any {
        println!("imagery를 쓰는 map 장면이 없다");
    }
    if failed > 0 {
        return Err(Failure::Other(format!(
            "위성 사진 타일 {failed}개를 받지 못했다"
        )));
    }
    Ok(())
}
