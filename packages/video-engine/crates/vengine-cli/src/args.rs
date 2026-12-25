use std::path::PathBuf;

use clap::{Parser, Subcommand};
use vengine_cli::narration;

#[derive(Parser)]
#[command(name = "vengine", about = "장면 JSON과 내레이션 WAV로 영상을 만든다")]
pub(crate) struct Cli {
    #[command(subcommand)]
    pub(crate) cmd: Cmd,
}

#[derive(Subcommand)]
pub(crate) enum Cmd {
    /// episode.json을 렌더한다
    Render {
        /// 검토본의 인코더를 선택한다. libx264, videotoolbox, nvenc, auto를 지원한다.
        #[arg(long, default_value = "libx264", conflicts_with_all = ["page_numbers", "stills_only"])]
        encoder: vengine_core::encode::EncoderChoice,
        episode: PathBuf,
        /// 문장별 WAV 폴더(기본: episode 폴더의 audio/)
        #[arg(long)]
        audio: Option<PathBuf>,
        /// 출력 mp4(기본: episode 폴더의 out.mp4)
        #[arg(long)]
        out: Option<PathBuf>,
        /// 장면별 대표 프레임 PNG를 저장할 폴더
        #[arg(long)]
        stills: Option<PathBuf>,
        /// --stills만 쓰고 멈춘다(mp4·srt·wav를 만들지 않는다)
        #[arg(long, requires = "stills")]
        stills_only: bool,
        /// 테마 폴더
        #[arg(long)]
        themes: Option<PathBuf>,
        /// 화면 우측 하단의 장면 번호(episode.json 장면 순서, 1부터)를 끈다. 검토본은 기본으로 그리고 게시본은 끈다
        #[arg(long = "no-page-numbers", action = clap::ArgAction::SetFalse)]
        page_numbers: bool,
        /// 렌더 진행 상황을 표준 오류에 JSON 줄로 쓴다({"type":"progress","frame":n,"total":N})
        #[arg(long)]
        progress: bool,
    },
    /// 렌더하지 않고 렌더 전 검사(스키마·rights/source·시각·단어 참조)만 한다(문제가 있으면 종료 코드 2)
    Check {
        episode: PathBuf,
        /// 문장별 WAV 폴더(기본: episode의 audio_dir 또는 episode 폴더의 audio/). WAV가 하나도 없으면 시각 검사는 건너뛴다
        #[arg(long)]
        audio: Option<PathBuf>,
        /// 장면 준비(prepare)까지 한다: 사진·클립·지도 데이터·테마 파일을 실제로 읽는다(느리다)
        #[arg(long)]
        deep: bool,
        /// 테마 폴더(--deep에서 쓴다)
        #[arg(long)]
        themes: Option<PathBuf>,
        /// 결과를 JSON 객체 하나로 표준 출력에 쓴다(종료 코드는 같다)
        #[arg(long)]
        json: bool,
    },
    /// 한 시각의 프레임을 PNG로 저장한다
    Frame {
        episode: PathBuf,
        /// 시각: 초(12.5) 또는 n03.start, n03.end-0.3, n19@단어
        #[arg(long, allow_hyphen_values = true)]
        at: String,
        /// 출력 PNG
        #[arg(long)]
        out: PathBuf,
        /// 문장별 WAV 폴더(기본: episode의 audio_dir 또는 episode 폴더의 audio/)
        #[arg(long)]
        audio: Option<PathBuf>,
        /// 테마 폴더
        #[arg(long)]
        themes: Option<PathBuf>,
        /// 화면 우측 하단의 장면 번호를 끈다(검토본은 기본으로 그린다. 게시본은 끈다)
        #[arg(long = "no-page-numbers", action = clap::ArgAction::SetFalse)]
        page_numbers: bool,
        /// 결과를 JSON 객체 하나로 표준 출력에 쓴다
        #[arg(long)]
        json: bool,
    },
    /// episode.json 필드 목록을 보인다. 종류를 주면(chart, map, episode, line, scene ...) 그 필드만
    Schema {
        kind: Option<String>,
        /// JSON으로 쓴다
        #[arg(long)]
        json: bool,
    },
    /// 내레이션 분할과 임시 WAV
    Narration {
        #[command(subcommand)]
        cmd: NarrationCmd,
    },
    /// 지도 원본 데이터
    Data {
        #[command(subcommand)]
        cmd: DataCmd,
    },
}

#[derive(Subcommand)]
pub(crate) enum DataCmd {
    /// 나라 경계(ne_50m)와 음영 래스터(SR_HR)를 ~/.cache/video-engine에 받는다(없을 때만)
    Fetch,
    /// map 장면 `imagery`(위성 사진)의 카메라 경로에 필요한 타일만 ~/.cache/video-engine/imagery에 받는다(없을 때만)
    Imagery {
        episode: PathBuf,
        /// 문장 WAV 폴더(기본: episode의 audio). 내레이션 전이면 `vengine narration draft`의 draft/audio
        #[arg(long)]
        audio: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
pub(crate) enum NarrationCmd {
    /// 전체 WAV를 문장별 audio/<id>.wav로 자른다(점수 0.8 미만이 있으면 종료 코드 3)
    Split {
        full: PathBuf,
        episode: PathBuf,
        /// whisper ggml 모델(기본: ~/.cache/video-engine/whisper/ggml-large-v3-turbo-q5_0.bin)
        #[arg(long)]
        model: Option<PathBuf>,
        /// 대화형 회차: 이 화자의 전체 WAV를 그 화자의 문장으로만 자른다(다른 화자의 WAV·split.json 항목은 그대로)
        #[arg(long)]
        speaker: Option<String>,
    },
    /// 내레이션 전 확인용: 문장마다 낭독 길이를 어림한 임시 WAV(조용한 음, 48kHz 모노)와 어림 words.json을 쓴다. 회차 audio/는 건드리지 않는다
    Draft {
        episode: PathBuf,
        /// 출력 폴더(기본: episode 폴더의 draft/audio). 회차 WAV 폴더는 거부한다
        #[arg(long)]
        out: Option<PathBuf>,
        /// 초당 글자 수(공백·문장부호 제외)
        #[arg(long, default_value_t = narration::DRAFT_CPS)]
        cps: f32,
    },
}
