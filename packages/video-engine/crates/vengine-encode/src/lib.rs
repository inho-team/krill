#[cfg(frame_swscale)]
mod convert;

use std::io::{Read, Write};
#[cfg(target_os = "macos")]
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};

use vengine_error::Error;
type Result<T> = std::result::Result<T, Error>;

/// Separates the encoder choice for review from the actual FFmpeg encoder.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum EncoderChoice {
    #[default]
    X264,
    VideoToolbox,
    Nvenc,
    Auto,
}

/// Converts the command-line name to a supported encoder.
impl std::str::FromStr for EncoderChoice {
    type Err = String;

    /// name is the encoder name given by the user.
    fn from_str(name: &str) -> std::result::Result<Self, String> {
        match name {
            "libx264" => Ok(Self::X264),
            "videotoolbox" => Ok(Self::VideoToolbox),
            "nvenc" => Ok(Self::Nvenc),
            "auto" => Ok(Self::Auto),
            _ => Err(format!("unsupported encoder: {name}")),
        }
    }
}

thread_local! {
    static CHOICE: std::cell::Cell<EncoderChoice> = const { std::cell::Cell::new(EncoderChoice::X264) };
}

struct Restore(EncoderChoice);
impl Drop for Restore {
    /// Restores the previous choice even when the render is interrupted.
    fn drop(&mut self) {
        CHOICE.set(self.0);
    }
}

/// Uses choice only while render is called on the current thread.
pub fn with_encoder<T>(choice: EncoderChoice, render: impl FnOnce() -> T) -> T {
    let _restore = Restore(CHOICE.replace(choice));
    render()
}

/// The actual video codec passed to FFmpeg.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Codec {
    X264,
    VideoToolbox,
    Nvenc,
}

impl Codec {
    /// Diagnostics and video output use the same encoding settings.
    fn args(self) -> &'static [&'static str] {
        match self {
            Self::X264 => &["-c:v", "libx264", "-preset", "medium", "-crf", "18"],
            Self::VideoToolbox => &["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-b:v", "8M"],
            Self::Nvenc => &["-c:v", "h264_nvenc", "-b:v", "8M"],
        }
    }

    /// Encodes a synthetic video at the size resolution and fps frame rate to detect device errors.
    fn probe(self, size: (u32, u32), fps: u32) -> Result<()> {
        let source = format!("color=black:s={}x{}:r={fps},format=rgba", size.0, size.1);
        let output = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                &source,
                "-frames:v",
                "2",
                "-pix_fmt",
                "yuv420p",
            ])
            .args(self.args())
            .args(["-f", "null", "-"])
            .stdin(Stdio::null())
            .output()?;
        if output.status.success() {
            Ok(())
        } else {
            Err(Error::Ffmpeg(format!(
                "{} check failed: {}",
                self.args()[1],
                String::from_utf8_lossy(&output.stderr).trim()
            )))
        }
    }
}

/// Checks the accelerator for choice with probe and falls back to the software encoder only in auto mode.
fn select_codec(choice: EncoderChoice, probe: impl Fn(Codec) -> Result<()>) -> Result<Codec> {
    let codec = match choice {
        EncoderChoice::X264 => return Ok(Codec::X264),
        EncoderChoice::VideoToolbox => Codec::VideoToolbox,
        EncoderChoice::Nvenc => Codec::Nvenc,
        EncoderChoice::Auto => {
            for candidate in [Codec::VideoToolbox, Codec::Nvenc] {
                if probe(candidate).is_ok() {
                    return Ok(candidate);
                }
            }
            return Ok(Codec::X264);
        }
    };
    probe(codec)?;
    Ok(codec)
}

/// Returns the results of a 1080p 30fps test encode and the failure reasons as JSON.
pub fn inspect_encoders() -> serde_json::Value {
    let mut result = serde_json::json!({"width":1920,"height":1080,"fps":30,"encoders":{}});
    for codec in [Codec::X264, Codec::VideoToolbox, Codec::Nvenc] {
        let error = codec.probe((1920, 1080), 30).err().map(|e| e.to_string());
        result["encoders"][codec.args()[1]] =
            serde_json::json!({"available":error.is_none(),"error":error});
    }
    result
}

/// Owns the sending end of the frames in one place so that closing it gives FFmpeg EOF.
enum FrameInput {
    Pipe(ChildStdin),
    #[cfg(target_os = "macos")]
    Socket(UnixStream),
}

impl FrameInput {
    /// Sends all data bytes of one frame in order.
    fn write_all(&mut self, data: &[u8]) -> std::io::Result<()> {
        match self {
            Self::Pipe(pipe) => pipe.write_all(data),
            #[cfg(target_os = "macos")]
            Self::Socket(socket) => write_frame(socket, data),
        }
    }
}

#[cfg(target_os = "macos")]
const FRAME_BUFFER_BYTES: usize = 512 * 1024;

/// Writes data to writer in order and resends the rest only when the buffer is briefly full.
#[cfg(target_os = "macos")]
fn write_frame(writer: &mut impl Write, mut data: &[u8]) -> std::io::Result<()> {
    const MAX_RETRIES: u32 = 6;
    let mut retries = 0;
    while !data.is_empty() {
        match writer.write(data) {
            Ok(0) => return Err(std::io::ErrorKind::WriteZero.into()),
            Ok(written) => data = &data[written..],
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error)
                if error.raw_os_error() == Some(rustix::io::Errno::NOBUFS.raw_os_error())
                    && retries < MAX_RETRIES =>
            {
                std::thread::sleep(std::time::Duration::from_millis(1 << retries));
                retries += 1;
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// Prepares the sending socket and the receiving socket to connect to FFmpeg's standard input.
#[cfg(target_os = "macos")]
fn frame_socket() -> std::io::Result<(FrameInput, Stdio)> {
    use rustix::net::sockopt::{set_socket_recv_buffer_size, set_socket_send_buffer_size};
    use std::os::fd::OwnedFd;

    let (sender, receiver) = UnixStream::pair()?;
    set_socket_send_buffer_size(&sender, FRAME_BUFFER_BYTES)?;
    set_socket_recv_buffer_size(&receiver, FRAME_BUFFER_BYTES)?;
    Ok((FrameInput::Socket(sender), OwnedFd::from(receiver).into()))
}

/// Connects the frame transport to the command's standard input and returns the child process and the sending end.
fn spawn_encoder(mut command: Command) -> std::io::Result<(Child, Option<FrameInput>)> {
    #[cfg(target_os = "macos")]
    match frame_socket() {
        Ok((sender, receiver)) => {
            let child = command.stdin(receiver).spawn()?;
            eprintln!("frame_transport=unix_socket");
            return Ok((child, Some(sender)));
        }
        Err(error) => eprintln!("failed to set up the frame socket: {error}"),
    }
    let mut child = command.stdin(Stdio::piped()).spawn()?;
    let sender = child.stdin.take().map(FrameInput::Pipe);
    eprintln!("frame_transport=pipe");
    Ok((child, sender))
}

/// Frame input format shared by the render workers and FFmpeg.
#[derive(Clone, Copy)]
pub enum FrameInputFormat {
    Rgba,
    #[cfg(frame_swscale)]
    Yuv420p((u32, u32)),
}

impl FrameInputFormat {
    /// Applies color conversion in the workers only for the default x264 output with a supported size.
    pub fn for_render(size: (u32, u32)) -> Self {
        match (CHOICE.get(), size) {
            #[cfg(frame_swscale)]
            (EncoderChoice::X264, (1920, 1080) | (1080, 1920)) => Self::Yuv420p(size),
            _ => Self::Rgba,
        }
    }

    /// Returns the pixel format name for FFmpeg rawvideo input.
    fn name(self) -> &'static str {
        match self {
            Self::Rgba => "rgba",
            #[cfg(frame_swscale)]
            Self::Yuv420p(_) => "yuv420p",
        }
    }

    /// Initializes the bytes needed for an RGBA render screen and reserves the extra space that conversion reads.
    pub fn rgba_buffer(self, bytes: usize) -> Vec<u8> {
        let padding = match self {
            Self::Rgba => 0,
            #[cfg(frame_swscale)]
            Self::Yuv420p(_) => convert::PADDING,
        };
        let mut data = vec![0; bytes + padding];
        data.truncate(bytes);
        data
    }

    /// Prepares the rendered rgba bytes in the selected input format.
    pub fn prepare(self, rgba: Vec<u8>) -> Result<Vec<u8>> {
        match self {
            Self::Rgba => Ok(rgba),
            #[cfg(frame_swscale)]
            Self::Yuv420p(size) => convert::yuv420(rgba, size),
        }
    }
}

pub struct Encoder {
    child: Child,
    stdin: Option<FrameInput>,
    out: PathBuf,
    finished: bool,
}

impl Drop for Encoder {
    /// Unless it ended normally (finish), kills and reaps ffmpeg and removes the truncated output file.
    fn drop(&mut self) {
        if !self.finished {
            drop(self.stdin.take());
            let _ = self.child.kill();
            let _ = self.child.wait();
            let _ = std::fs::remove_file(&self.out);
        }
    }
}

/// Target loudness (LUFS) and true peak ceiling (dBTP). Read from `audio` in `ops/rules.json` so that review uses the same values.
pub fn targets() -> (f64, f64) {
    let a = vengine_policy::audio();
    (a.target_lufs, a.true_peak_db)
}
/// Sample peak ceiling of the pre-limiter (dBFS). Leaves room for inter-sample peaks below the true peak (-1.5 dBTP).
const LIMIT_DB: f64 = -3.0;

struct Loudness {
    i: String,
    tp: String,
    lra: String,
    thresh: String,
    offset: String,
}

/// First-pass loudnorm measurement of the signal after `pre` (the pre-filter chain). None for silence.
fn loudnorm_measure(audio_wav: &Path, pre: Option<&str>) -> Result<Option<Loudness>> {
    let (target_i, target_tp) = targets();
    let measure = format!("loudnorm=I={target_i}:TP={target_tp}:LRA=11:print_format=json");
    let af = match pre {
        Some(p) => format!("{p},{measure}"),
        None => measure,
    };
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-nostats", "-i"])
        .arg(audio_wav)
        .args(["-af", &af, "-f", "null", "-"])
        .output()?;
    if !out.status.success() {
        return Err(Error::Ffmpeg(String::from_utf8_lossy(&out.stderr).into()));
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let start = err
        .rfind('{')
        .ok_or_else(|| Error::Ffmpeg("no loudnorm JSON".into()))?;
    let end = err[start..]
        .find('}')
        .ok_or_else(|| Error::Ffmpeg("no loudnorm JSON".into()))?
        + start;
    let v: serde_json::Value = serde_json::from_str(&err[start..=end])?;
    let g = |k: &str| {
        v[k].as_str()
            .filter(|x| x.parse::<f64>().is_ok_and(f64::is_finite))
            .map(str::to_string)
    };
    let (Some(i), Some(tp), Some(lra), Some(thresh), Some(offset)) = (
        g("input_i"),
        g("input_tp"),
        g("input_lra"),
        g("input_thresh"),
        g("target_offset"),
    ) else {
        return Ok(None);
    };
    Ok(Some(Loudness {
        i,
        tp,
        lra,
        thresh,
        offset,
    }))
}

/// Final audio filter. The default is two-pass linear loudnorm (I=-14, TP=-1.5, LRA=11).
/// A signal whose peak would exceed the TP ceiling at the target (TTS speech with a low average and high momentary peaks) cannot reach the target in linear mode, so it is first amplified as needed, only its peaks are pressed down with a limiter, and the result is measured again for linear loudnorm.
fn loudness_filter(audio_wav: &Path) -> Result<Option<String>> {
    let Some(m) = loudnorm_measure(audio_wav, None)? else {
        return Ok(None);
    };
    let (target_i, target_tp) = targets();
    let (i, tp): (f64, f64) = (
        m.i.parse().unwrap_or(target_i),
        m.tp.parse().unwrap_or(target_tp),
    );
    let gain = target_i - i;
    let (pre, m) = if tp + gain > target_tp {
        let limit = 10f64.powf(LIMIT_DB / 20.0);
        let pre = format!(
            "volume={gain:.2}dB,alimiter=limit={limit:.4}:level=false:attack=1:release=50:asc=0"
        );
        match loudnorm_measure(audio_wav, Some(&pre))? {
            Some(m2) => (Some(pre), m2),
            None => return Ok(None),
        }
    } else {
        (None, m)
    };
    let ln = format!(
        "loudnorm=I={target_i}:TP={target_tp}:LRA=11:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true",
        m.i, m.tp, m.lra, m.thresh, m.offset
    );
    Ok(Some(match pre {
        Some(p) => format!("{p},{ln}"),
        None => ln,
    }))
}

/// Distinguishes a source WAV to normalize from an AAC track to copy as is.
#[derive(Clone, Copy)]
pub enum AudioInput<'a> {
    Wav(&'a Path),
    Aac(&'a Path),
}

impl AudioInput<'_> {
    /// Returns the input path for FFmpeg to open.
    fn path(&self) -> &Path {
        match self {
            Self::Wav(path) | Self::Aac(path) => path,
        }
    }
}

/// Copies the AAC from the finished movie to aac, keeping the encoder delay and the last packet length.
pub fn extract_audio(movie: &Path, aac: &Path) -> Result<()> {
    let result = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-nostdin",
            "-y",
            "-advanced_editlist",
            "0",
            "-i",
        ])
        .arg(movie)
        .args([
            "-map",
            "0:a:0",
            "-c:a",
            "copy",
            "-movie_timescale",
            &vengine_audio::wav::SAMPLE_RATE_HZ.to_string(),
            "-f",
            "mp4",
        ])
        .arg(aac)
        .output()?;
    if !result.status.success() {
        return Err(Error::Ffmpeg(
            String::from_utf8_lossy(&result.stderr).into_owned(),
        ));
    }
    Ok(())
}

const AAC_BITRATE: &str = "192k";
/// FFmpeg 9.1's own AAC encoder loops forever in nmr (default) and twoloop modes when sound and silence alternate.
/// Uses the system encoder on a Mac, and elsewhere the fast mode, which does not hang.
#[cfg(target_os = "macos")]
const AAC_CODEC: &[&str] = &["-c:a", "aac_at"];
#[cfg(not(target_os = "macos"))]
const AAC_CODEC: &[&str] = &["-c:a", "aac", "-aac_coder", "fast"];

/// Applies the loudness correction for audio and the shared output options to the FFmpeg command.
fn audio_args(command: &mut Command, audio: AudioInput<'_>) -> Result<()> {
    let AudioInput::Wav(audio_wav) = audio else {
        command.args(["-c:a", "copy", "-movflags", "+faststart"]);
        return Ok(());
    };
    if let Some(filter) = loudness_filter(audio_wav)? {
        command.arg("-af").arg(filter);
    }
    command.args(AAC_CODEC);
    command.args([
        "-b:a",
        AAC_BITRATE,
        "-ar",
        &vengine_audio::wav::SAMPLE_RATE_HZ.to_string(),
        "-movflags",
        "+faststart",
    ]);
    Ok(())
}

/// Corrects wav with the existing filter and saves it to aac.
fn encode_track(wav: &Path, aac: &Path) -> Result<()> {
    let mut command = Command::new("ffmpeg");
    command
        .args(["-v", "error", "-nostdin", "-y", "-i"])
        .arg(wav);
    audio_args(&mut command, AudioInput::Wav(wav))?;
    command.args([
        "-movie_timescale",
        &vengine_audio::wav::SAMPLE_RATE_HZ.to_string(),
    ]);
    finish_file(command, aac)
}

/// Runs the prepared FFmpeg command, saves to out and passes on the reason for a failure.
fn finish_file(mut command: Command, out: &Path) -> Result<()> {
    let result = command.arg(out).output()?;
    if !result.status.success() {
        return Err(Error::Ffmpeg(
            String::from_utf8_lossy(&result.stderr).into_owned(),
        ));
    }
    Ok(())
}

/// Corrects the loudness of wav and makes the video with render in parallel in dir, then copies both tracks into out.
pub fn parallel_tracks(
    dir: &Path,
    wav: &Path,
    out: &Path,
    render: impl FnOnce(&Path) -> Result<()>,
) -> Result<()> {
    let video = dir.join("video.mp4");
    let audio = dir.join("audio.m4a");
    std::thread::scope(|scope| -> Result<()> {
        let job = std::thread::Builder::new().spawn_scoped(scope, || encode_track(wav, &audio))?;
        let result = render(&video);
        let track = job
            .join()
            .map_err(|_| Error::Ffmpeg("the audio encoding job was aborted".into()))?;
        result?;
        track
    })?;
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut command = Command::new("ffmpeg");
    command
        .args(["-v", "error", "-nostdin", "-y", "-i"])
        .arg(video)
        .arg("-i")
        .arg(audio)
        .args([
            "-map",
            "0:v",
            "-map",
            "1:a",
            "-c",
            "copy",
            "-b:a",
            AAC_BITRATE,
            "-movflags",
            "+faststart",
        ]);
    finish_file(command, out)
}

impl Encoder {
    /// Starts encoding to the output path out with frame size size, frame rate fps and audio audio_wav.
    pub fn start(out: &Path, size: (u32, u32), fps: u32, audio_wav: &Path) -> Result<Self> {
        Self::start_input(
            out,
            size,
            fps,
            Some(AudioInput::Wav(audio_wav)),
            FrameInputFormat::Rgba,
        )
    }

    /// Starts with the same input format as the workers for the output out, resolution size, frame rate fps and audio audio_wav.
    pub fn start_render(
        out: &Path,
        size: (u32, u32),
        fps: u32,
        audio_wav: &Path,
    ) -> Result<(Self, FrameInputFormat)> {
        let format = FrameInputFormat::for_render(size);
        let encoder = Self::start_input(out, size, fps, Some(AudioInput::Wav(audio_wav)), format)?;
        Ok((encoder, format))
    }

    /// Opens a render encoder for out that combines audio, for size and fps.
    pub fn start_with_audio(
        out: &Path,
        size: (u32, u32),
        fps: u32,
        audio: AudioInput<'_>,
    ) -> Result<Self> {
        Self::start_input(
            out,
            size,
            fps,
            Some(audio),
            FrameInputFormat::for_render(size),
        )
    }

    /// Checks whether the current render uses a software encoder that supports independent segments.
    pub fn supports_segments() -> bool {
        CHOICE.get() == EncoderChoice::X264
    }

    /// Takes frames of size at fps in format and makes the silent segment out.
    pub fn start_segment(
        out: &Path,
        size: (u32, u32),
        fps: u32,
        format: FrameInputFormat,
    ) -> Result<Self> {
        Self::start_input(out, size, fps, None, format)
    }

    /// Joins the segments in list without recompression, normalizes audio_wav only once and saves to out.
    pub fn join_segments(list: &Path, audio_wav: &Path, out: &Path) -> Result<()> {
        Self::join_with_audio(list, AudioInput::Wav(audio_wav), out)
    }

    /// Combines the video segments in list and audio into out.
    pub fn join_with_audio(list: &Path, audio: AudioInput<'_>, out: &Path) -> Result<()> {
        if let Some(dir) = out.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut command = Command::new("ffmpeg");
        command
            .args([
                "-hide_banner",
                "-v",
                "error",
                "-nostdin",
                "-y",
                "-f",
                "concat",
                "-i",
            ])
            .arg(list)
            .arg("-i")
            .arg(audio.path())
            .args(["-map", "0:v", "-map", "1:a", "-c:v", "copy"]);
        audio_args(&mut command, audio)?;
        finish_file(command, out)
    }

    /// Sets the resolution size, frame rate fps, audio audio_wav and raw pixel format format for the output out.
    fn start_input(
        out: &Path,
        size: (u32, u32),
        fps: u32,
        audio_wav: Option<AudioInput<'_>>,
        format: FrameInputFormat,
    ) -> Result<Self> {
        let codec = select_codec(CHOICE.get(), |c| c.probe(size, fps))?;
        eprintln!("encoder={}", codec.args()[1]);
        eprintln!("frame_format={}", format.name());
        if let Some(dir) = out.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut command = Command::new("ffmpeg");
        command
            .args([
                "-hide_banner",
                "-v",
                "error",
                "-y",
                "-f",
                "rawvideo",
                "-pix_fmt",
                format.name(),
                "-s",
            ])
            .arg(format!("{}x{}", size.0, size.1))
            .arg("-r")
            .arg(fps.to_string())
            .args(["-i", "pipe:0"]);
        if let Some(wav) = audio_wav {
            command
                .arg("-i")
                .arg(wav.path())
                .args(["-map", "0:v", "-map", "1:a"]);
        }
        command.args(["-pix_fmt", "yuv420p"]).args(codec.args());
        if let Some(wav) = audio_wav {
            audio_args(&mut command, wav)?;
        } else {
            command.arg("-movie_timescale").arg(fps.to_string());
        }
        command.arg(out).stderr(Stdio::piped());
        let (child, stdin) = spawn_encoder(command)?;
        Ok(Encoder {
            child,
            stdin,
            out: out.to_path_buf(),
            finished: false,
        })
    }

    /// Sends the bytes data of one frame prepared in the input format chosen at the start.
    pub fn push(&mut self, data: &[u8]) -> Result<()> {
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| Error::Ffmpeg("the encoder is already closed".into()))?;
        if let Err(e) = stdin.write_all(data) {
            drop(self.stdin.take());
            let _ = self.child.kill();
            let _ = self.child.wait();
            let mut msg = String::new();
            if let Some(mut se) = self.child.stderr.take() {
                let _ = se.read_to_string(&mut msg);
            }
            return Err(Error::Ffmpeg(format!("failed to send a frame: {e}: {msg}")));
        }
        Ok(())
    }

    /// Closes the frame input and checks that the encoder completed the output.
    pub fn finish(mut self) -> Result<()> {
        drop(self.stdin.take());
        let mut msg = String::new();
        if let Some(mut se) = self.child.stderr.take() {
            let _ = se.read_to_string(&mut msg);
        }
        let status = self.child.wait()?;
        if status.success() {
            self.finished = true;
            Ok(())
        } else {
            Err(Error::Ffmpeg(msg))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sender that reproduces a full buffer after receiving some bytes.
    #[cfg(target_os = "macos")]
    struct BusyWriter {
        bytes: Vec<u8>,
        failures: usize,
    }

    #[cfg(target_os = "macos")]
    impl Write for BusyWriter {
        /// After the first byte, refuses to write data the given number of times.
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            if !self.bytes.is_empty() && self.failures > 0 {
                self.failures -= 1;
                return Err(rustix::io::Errno::NOBUFS.into());
            }
            self.bytes.push(data[0]);
            Ok(1)
        }

        /// Completes immediately because there is no separate buffer.
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// Checks that it recovers without duplicates after a partial send and fails when the buffer stays full.
    #[cfg(target_os = "macos")]
    #[test]
    fn resumes_partial_write_with_bounded_retries() {
        let mut writer = BusyWriter {
            bytes: Vec::new(),
            failures: 1,
        };
        write_frame(&mut writer, b"rgba").unwrap();
        assert_eq!(writer.bytes, b"rgba");
        writer.failures = usize::MAX;
        assert!(write_frame(&mut writer, b"x").is_err());
        assert_eq!(writer.bytes, b"rgba");
    }

    /// Checks that an RGBA frame larger than the socket buffer reaches the child's standard input unchanged and ends with EOF.
    #[cfg(target_os = "macos")]
    #[test]
    fn socket_preserves_rgba_and_eof() {
        let mut command = Command::new("/bin/cat");
        command.stdout(Stdio::piped());
        let (child, sender) = spawn_encoder(command).unwrap();
        let mut sender = sender.unwrap();
        assert!(matches!(sender, FrameInput::Socket(_)));
        let reader = std::thread::spawn(move || child.wait_with_output().unwrap());
        let rgba: Vec<u8> = (0..FRAME_BUFFER_BYTES * 2)
            .map(|i| (i % 251) as u8)
            .collect();
        sender.write_all(&rgba).unwrap();
        drop(sender);
        let output = reader.join().unwrap();
        assert!(output.status.success());
        assert!(output.stdout == rgba);
    }

    /// Checks that the sender gets a write error when the child exits without reading its input.
    #[cfg(target_os = "macos")]
    #[test]
    fn socket_reports_early_reader_exit() {
        let (mut child, sender) = spawn_encoder(Command::new("/usr/bin/true")).unwrap();
        let mut sender = sender.unwrap();
        assert!(matches!(sender, FrameInput::Socket(_)));
        assert!(child.wait().unwrap().success());
        assert!(sender.write_all(&[0; 4]).is_err());
    }

    /// Checks that only auto mode picks a fallback encoder when the device check fails.
    #[test]
    fn fallback_requires_auto() {
        let unavailable = |_| Err(Error::Ffmpeg("no device".into()));
        assert_eq!(
            select_codec(EncoderChoice::Auto, unavailable).unwrap(),
            Codec::X264
        );
        assert!(select_codec(EncoderChoice::Nvenc, unavailable).is_err());
        assert!(select_codec(EncoderChoice::VideoToolbox, unavailable).is_err());
        assert_eq!(
            select_codec(EncoderChoice::Auto, |_| Ok(())).unwrap(),
            Codec::VideoToolbox
        );
        assert!("unknown".parse::<EncoderChoice>().is_err());
    }

    /// Keeps the existing RGBA transport for device encoders and input outside the standard sizes.
    #[test]
    fn render_input_matches_encoder() {
        assert_eq!(FrameInputFormat::for_render((1280, 720)).name(), "rgba");
        for choice in [
            EncoderChoice::Auto,
            EncoderChoice::VideoToolbox,
            EncoderChoice::Nvenc,
        ] {
            with_encoder(choice, || {
                assert_eq!(FrameInputFormat::for_render((1920, 1080)).name(), "rgba")
            });
        }
        let expected = if cfg!(frame_swscale) {
            "yuv420p"
        } else {
            "rgba"
        };
        assert_eq!(FrameInputFormat::for_render((1080, 1920)).name(), expected);
    }

    /// Checks that nested calls restore the original choice and the default encoder.
    #[test]
    fn restores_encoder() {
        with_encoder(EncoderChoice::Auto, || {
            with_encoder(EncoderChoice::Nvenc, || {
                assert_eq!(CHOICE.get(), EncoderChoice::Nvenc)
            });
            assert_eq!(CHOICE.get(), EncoderChoice::Auto);
        });
        assert_eq!(CHOICE.get(), EncoderChoice::X264);
    }
}
