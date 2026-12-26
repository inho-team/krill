use std::path::PathBuf;

use clap::{Parser, Subcommand};
use vengine_cli::narration;

#[derive(Parser)]
#[command(
    name = "vengine",
    about = "Makes a video from scene JSON and narration WAVs"
)]
pub(crate) struct Cli {
    #[command(subcommand)]
    pub(crate) cmd: Cmd,
}

#[derive(Subcommand)]
pub(crate) enum Cmd {
    /// Render episode.json
    Render {
        /// Encoder for the review copy: libx264, videotoolbox, nvenc or auto
        #[arg(long, default_value = "libx264", conflicts_with_all = ["page_numbers", "stills_only"])]
        encoder: vengine_core::encode::EncoderChoice,
        episode: PathBuf,
        /// Folder of the sentence WAVs (default: audio/ in the episode folder)
        #[arg(long)]
        audio: Option<PathBuf>,
        /// Output mp4 (default: out.mp4 in the episode folder)
        #[arg(long)]
        out: Option<PathBuf>,
        /// Folder for a representative frame PNG of each scene
        #[arg(long)]
        stills: Option<PathBuf>,
        /// Write only --stills and stop (no mp4, srt or wav)
        #[arg(long, requires = "stills")]
        stills_only: bool,
        /// Theme folder
        #[arg(long)]
        themes: Option<PathBuf>,
        /// Turn off the scene number at the bottom right (order of scenes in episode.json, from 1). Review copies show it by default; turn it off for publish copies
        #[arg(long = "no-page-numbers", action = clap::ArgAction::SetFalse)]
        page_numbers: bool,
        /// Write render progress to standard error as JSON lines ({"type":"progress","frame":n,"total":N})
        #[arg(long)]
        progress: bool,
    },
    /// Run only the checks before a render (schema, rights/source, times, word references), without rendering (exit code 2 when there is a problem)
    Check {
        episode: PathBuf,
        /// Folder of the sentence WAVs (default: the episode's audio_dir, or audio/ in the episode folder). Without any WAV, the time checks are skipped
        #[arg(long)]
        audio: Option<PathBuf>,
        /// Also prepare the scenes: actually reads the photos, clips, map data and theme files (slow)
        #[arg(long)]
        deep: bool,
        /// Theme folder (used with --deep)
        #[arg(long)]
        themes: Option<PathBuf>,
        /// Write the result to standard output as one JSON object (same exit code)
        #[arg(long)]
        json: bool,
    },
    /// Save the frame at one time as a PNG
    Frame {
        episode: PathBuf,
        /// Time: seconds (12.5), or n03.start, n03.end-0.3, n19@word
        #[arg(long, allow_hyphen_values = true)]
        at: String,
        /// Output PNG
        #[arg(long)]
        out: PathBuf,
        /// Folder of the sentence WAVs (default: the episode's audio_dir, or audio/ in the episode folder)
        #[arg(long)]
        audio: Option<PathBuf>,
        /// Theme folder
        #[arg(long)]
        themes: Option<PathBuf>,
        /// Turn off the scene number at the bottom right (review copies show it by default; turn it off for publish copies)
        #[arg(long = "no-page-numbers", action = clap::ArgAction::SetFalse)]
        page_numbers: bool,
        /// Write the result to standard output as one JSON object
        #[arg(long)]
        json: bool,
    },
    /// Show the fields of episode.json. With a kind (chart, map, episode, line, scene ...), only its fields
    Schema {
        kind: Option<String>,
        /// Write as JSON
        #[arg(long)]
        json: bool,
    },
    /// Split narration and make placeholder WAVs
    Narration {
        #[command(subcommand)]
        cmd: NarrationCmd,
    },
    /// Source data for maps
    Data {
        #[command(subcommand)]
        cmd: DataCmd,
    },
}

#[derive(Subcommand)]
pub(crate) enum DataCmd {
    /// Download country borders (ne_50m) and the shaded relief raster (SR_HR) to ~/.cache/video-engine (only when missing)
    Fetch,
    /// Download only the tiles that the camera paths of map scene `imagery` (satellite photos) need to ~/.cache/video-engine/imagery (only when missing)
    Imagery {
        episode: PathBuf,
        /// Folder of the sentence WAVs (default: the episode's audio). Before the narration exists, use draft/audio from `vengine narration draft`
        #[arg(long)]
        audio: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
pub(crate) enum NarrationCmd {
    /// Cut a full WAV into audio/<id>.wav per sentence (exit code 3 when a score is below 0.8)
    Split {
        full: PathBuf,
        episode: PathBuf,
        /// whisper ggml model (default: ~/.cache/video-engine/whisper/ggml-large-v3-turbo-q5_0.bin)
        #[arg(long)]
        model: Option<PathBuf>,
        /// Conversation episodes: cut this speaker's full WAV into that speaker's sentences only (other speakers' WAVs and split.json entries stay)
        #[arg(long)]
        speaker: Option<String>,
    },
    /// For checking before the narration exists: write a placeholder WAV per sentence with an estimated reading time (quiet sound, 48kHz mono) and an estimated words.json. The episode's audio/ is not touched
    Draft {
        episode: PathBuf,
        /// Output folder (default: draft/audio in the episode folder). The episode's WAV folder is refused
        #[arg(long)]
        out: Option<PathBuf>,
        /// Characters per second (without spaces and punctuation)
        #[arg(long, default_value_t = narration::DRAFT_CPS)]
        cps: f32,
    },
}
