#[cfg(frame_swscale)]
mod convert;

use std::io::{Read, Write};
#[cfg(target_os = "macos")]
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};

use vengine_error::Error;
type Result<T> = std::result::Result<T, Error>;

/// 검토용 인코더 선택과 실제 FFmpeg 인코더를 구분한다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum EncoderChoice {
    #[default]
    X264,
    VideoToolbox,
    Nvenc,
    Auto,
}

/// 명령행의 name을 지원하는 인코더로 변환한다.
impl std::str::FromStr for EncoderChoice {
    type Err = String;

    /// name은 사용자가 지정한 인코더 이름이다.
    fn from_str(name: &str) -> std::result::Result<Self, String> {
        match name {
            "libx264" => Ok(Self::X264),
            "videotoolbox" => Ok(Self::VideoToolbox),
            "nvenc" => Ok(Self::Nvenc),
            "auto" => Ok(Self::Auto),
            _ => Err(format!("지원하지 않는 인코더입니다. {name}")),
        }
    }
}

thread_local! {
    static CHOICE: std::cell::Cell<EncoderChoice> = const { std::cell::Cell::new(EncoderChoice::X264) };
}

struct Restore(EncoderChoice);
impl Drop for Restore {
    /// 렌더가 중단되어도 이전 선택을 복원한다.
    fn drop(&mut self) {
        CHOICE.set(self.0);
    }
}

/// 현재 스레드에서 render를 호출하는 동안에만 choice를 사용한다.
pub fn with_encoder<T>(choice: EncoderChoice, render: impl FnOnce() -> T) -> T {
    let _restore = Restore(CHOICE.replace(choice));
    render()
}

/// FFmpeg에 전달하는 실제 영상 코덱이다.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Codec {
    X264,
    VideoToolbox,
    Nvenc,
}

impl Codec {
    /// 진단과 영상 출력에서 동일한 인코딩 설정을 사용한다.
    fn args(self) -> &'static [&'static str] {
        match self {
            Self::X264 => &["-c:v", "libx264", "-preset", "medium", "-crf", "18"],
            Self::VideoToolbox => &["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-b:v", "8M"],
            Self::Nvenc => &["-c:v", "h264_nvenc", "-b:v", "8M"],
        }
    }

    /// size 해상도와 fps 프레임률로 합성 영상을 인코딩해 장치 오류를 확인한다.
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
                "{} 검사 실패: {}",
                self.args()[1],
                String::from_utf8_lossy(&output.stderr).trim()
            )))
        }
    }
}

/// choice에 맞는 가속기를 probe로 검사하고 자동 모드에서만 소프트웨어 인코더로 대체한다.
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

/// 1080p 30fps 시험 인코딩 결과와 실패 사유를 JSON으로 반환한다.
pub fn inspect_encoders() -> serde_json::Value {
    let mut result = serde_json::json!({"width":1920,"height":1080,"fps":30,"encoders":{}});
    for codec in [Codec::X264, Codec::VideoToolbox, Codec::Nvenc] {
        let error = codec.probe((1920, 1080), 30).err().map(|e| e.to_string());
        result["encoders"][codec.args()[1]] =
            serde_json::json!({"available":error.is_none(),"error":error});
    }
    result
}

/// 프레임 송신 끝을 한 곳에서 소유해 닫을 때 FFmpeg에 EOF를 전달한다.
enum FrameInput {
    Pipe(ChildStdin),
    #[cfg(target_os = "macos")]
    Socket(UnixStream),
}

impl FrameInput {
    /// 한 프레임의 data 바이트를 순서대로 모두 보낸다.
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

/// writer에 data를 순서대로 쓰고 버퍼가 일시적으로 부족할 때만 남은 부분을 다시 보낸다.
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

/// 송신 소켓과 FFmpeg 표준 입력에 연결할 수신 소켓을 준비한다.
#[cfg(target_os = "macos")]
fn frame_socket() -> std::io::Result<(FrameInput, Stdio)> {
    use rustix::net::sockopt::{set_socket_recv_buffer_size, set_socket_send_buffer_size};
    use std::os::fd::OwnedFd;

    let (sender, receiver) = UnixStream::pair()?;
    set_socket_send_buffer_size(&sender, FRAME_BUFFER_BYTES)?;
    set_socket_recv_buffer_size(&receiver, FRAME_BUFFER_BYTES)?;
    Ok((FrameInput::Socket(sender), OwnedFd::from(receiver).into()))
}

/// command의 표준 입력에 프레임 전송 경로를 연결하고 자식 프로세스와 송신 끝을 반환한다.
fn spawn_encoder(mut command: Command) -> std::io::Result<(Child, Option<FrameInput>)> {
    #[cfg(target_os = "macos")]
    match frame_socket() {
        Ok((sender, receiver)) => {
            let child = command.stdin(receiver).spawn()?;
            eprintln!("frame_transport=unix_socket");
            return Ok((child, Some(sender)));
        }
        Err(error) => eprintln!("프레임 소켓 설정 실패: {error}"),
    }
    let mut child = command.stdin(Stdio::piped()).spawn()?;
    let sender = child.stdin.take().map(FrameInput::Pipe);
    eprintln!("frame_transport=pipe");
    Ok((child, sender))
}

/// 렌더 작업자와 FFmpeg가 공유하는 프레임 입력 형식이다.
#[derive(Clone, Copy)]
pub enum FrameInputFormat {
    Rgba,
    #[cfg(frame_swscale)]
    Yuv420p((u32, u32)),
}

impl FrameInputFormat {
    /// size가 지원되는 기본 x264 출력에만 작업자 색상 변환을 적용한다.
    pub fn for_render(size: (u32, u32)) -> Self {
        match (CHOICE.get(), size) {
            #[cfg(frame_swscale)]
            (EncoderChoice::X264, (1920, 1080) | (1080, 1920)) => Self::Yuv420p(size),
            _ => Self::Rgba,
        }
    }

    /// FFmpeg rawvideo 입력에 사용할 픽셀 형식 이름을 반환한다.
    fn name(self) -> &'static str {
        match self {
            Self::Rgba => "rgba",
            #[cfg(frame_swscale)]
            Self::Yuv420p(_) => "yuv420p",
        }
    }

    /// 렌더용 RGBA 화면에 필요한 bytes만큼 초기화하고 변환 시 추가로 읽는 공간도 미리 확보한다.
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

    /// 렌더가 끝난 rgba 바이트를 선택한 입력 형식으로 준비한다.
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
    /// 정상 종료(finish)가 아니면 ffmpeg를 끝내고 거둔 뒤 잘린 출력 파일을 지운다.
    fn drop(&mut self) {
        if !self.finished {
            drop(self.stdin.take());
            let _ = self.child.kill();
            let _ = self.child.wait();
            let _ = std::fs::remove_file(&self.out);
        }
    }
}

/// 목표 음량(LUFS)과 트루 피크 상한(dBTP). 검수와 같은 값을 쓰도록 `ops/rules.json`의 `audio`에서 읽는다.
pub fn targets() -> (f64, f64) {
    let a = vengine_policy::audio();
    (a.target_lufs, a.true_peak_db)
}
/// 사전 리미터의 샘플 피크 상한(dBFS). 트루 피크(-1.5 dBTP) 아래에 샘플 사이 피크 여유를 남긴다.
const LIMIT_DB: f64 = -3.0;

struct Loudness {
    i: String,
    tp: String,
    lra: String,
    thresh: String,
    offset: String,
}

/// `pre`(사전 필터 체인)를 거친 신호의 loudnorm 1차 측정값. 무음이면 None.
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
        .ok_or_else(|| Error::Ffmpeg("loudnorm JSON 없음".into()))?;
    let end = err[start..]
        .find('}')
        .ok_or_else(|| Error::Ffmpeg("loudnorm JSON 없음".into()))?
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

/// 최종 오디오 필터. 2회 통과 선형 loudnorm(I=-14, TP=-1.5, LRA=11)이 기본이다.
/// 목표까지 올리면 피크가 TP 상한을 넘는 신호(평균은 낮고 순간 피크가 큰 TTS 음성)는 선형 모드로 목표에 닿지 못하므로, 먼저 필요한 만큼 키우고 리미터로 피크만 누른 뒤 그 결과를 다시 측정해 선형 loudnorm을 건다.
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

/// 정규화할 원본 WAV와 그대로 복사할 AAC 트랙을 구분한다.
#[derive(Clone, Copy)]
pub enum AudioInput<'a> {
    Wav(&'a Path),
    Aac(&'a Path),
}

impl AudioInput<'_> {
    /// FFmpeg가 열 입력 경로를 반환한다.
    fn path(&self) -> &Path {
        match self {
            Self::Wav(path) | Self::Aac(path) => path,
        }
    }
}

/// 완성한 movie에서 AAC를 aac로 복사해 인코더 지연과 마지막 패킷 길이를 보존한다.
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
/// FFmpeg 9.1의 자체 AAC 인코더는 nmr(기본값)과 twoloop 방식에서 소리와 무음이 번갈아 나오면 끝없이 돈다.
/// 맥에서는 시스템 인코더를 쓰고, 없는 곳에서는 멈추지 않는 fast 방식을 쓴다.
#[cfg(target_os = "macos")]
const AAC_CODEC: &[&str] = &["-c:a", "aac_at"];
#[cfg(not(target_os = "macos"))]
const AAC_CODEC: &[&str] = &["-c:a", "aac", "-aac_coder", "fast"];

/// FFmpeg 명령 command에 audio의 음량 보정과 공통 출력 옵션을 적용한다.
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

/// wav를 기존 필터로 보정해 aac에 저장한다.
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

/// 준비한 FFmpeg 명령 command를 실행해 out에 저장하고 실패한 이유를 전달한다.
fn finish_file(mut command: Command, out: &Path) -> Result<()> {
    let result = command.arg(out).output()?;
    if !result.status.success() {
        return Err(Error::Ffmpeg(
            String::from_utf8_lossy(&result.stderr).into_owned(),
        ));
    }
    Ok(())
}

/// dir에서 wav 음량 보정과 render 영상 생성을 병행한 뒤 두 트랙을 out에 복사한다.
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
            .map_err(|_| Error::Ffmpeg("음성 인코딩 작업이 중단됐다".into()))?;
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
    /// 출력 경로 out에 프레임 크기 size, 초당 프레임 수 fps, 음원 audio_wav를 사용해 인코딩을 시작한다.
    pub fn start(out: &Path, size: (u32, u32), fps: u32, audio_wav: &Path) -> Result<Self> {
        Self::start_input(
            out,
            size,
            fps,
            Some(AudioInput::Wav(audio_wav)),
            FrameInputFormat::Rgba,
        )
    }

    /// 출력 out의 해상도 size와 프레임률 fps, 음원 audio_wav에 맞춰 작업자와 같은 입력 형식으로 시작한다.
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

    /// size와 fps에 맞춰 audio를 결합할 out의 렌더 인코더를 연다.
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

    /// 현재 렌더가 독립 구간을 지원하는 소프트웨어 인코더인지 확인한다.
    pub fn supports_segments() -> bool {
        CHOICE.get() == EncoderChoice::X264
    }

    /// size 크기의 초당 fps 프레임을 format으로 받아 무음 구간 out을 만든다.
    pub fn start_segment(
        out: &Path,
        size: (u32, u32),
        fps: u32,
        format: FrameInputFormat,
    ) -> Result<Self> {
        Self::start_input(out, size, fps, None, format)
    }

    /// list의 구간을 재압축 없이 연결하고 audio_wav를 한 번만 정규화해 out에 저장한다.
    pub fn join_segments(list: &Path, audio_wav: &Path, out: &Path) -> Result<()> {
        Self::join_with_audio(list, AudioInput::Wav(audio_wav), out)
    }

    /// list의 영상 구간과 audio를 out에 결합한다.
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

    /// 출력 out의 해상도 size와 프레임률 fps, 음원 audio_wav 및 원시 픽셀 형식 format을 설정한다.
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

    /// 시작할 때 정한 입력 형식에 맞춰 준비한 한 프레임의 바이트 data를 전달한다.
    pub fn push(&mut self, data: &[u8]) -> Result<()> {
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| Error::Ffmpeg("인코더가 이미 닫혔다".into()))?;
        if let Err(e) = stdin.write_all(data) {
            drop(self.stdin.take());
            let _ = self.child.kill();
            let _ = self.child.wait();
            let mut msg = String::new();
            if let Some(mut se) = self.child.stderr.take() {
                let _ = se.read_to_string(&mut msg);
            }
            return Err(Error::Ffmpeg(format!("프레임 전달 실패: {e}: {msg}")));
        }
        Ok(())
    }

    /// 프레임 입력을 닫고 인코더가 출력을 완료했는지 확인한다.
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

    /// 일부 바이트를 받은 뒤 버퍼 부족을 재현하는 송신기다.
    #[cfg(target_os = "macos")]
    struct BusyWriter {
        bytes: Vec<u8>,
        failures: usize,
    }

    #[cfg(target_os = "macos")]
    impl Write for BusyWriter {
        /// 첫 바이트를 받은 뒤 지정된 횟수만큼 data 쓰기를 거절한다.
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            if !self.bytes.is_empty() && self.failures > 0 {
                self.failures -= 1;
                return Err(rustix::io::Errno::NOBUFS.into());
            }
            self.bytes.push(data[0]);
            Ok(1)
        }

        /// 별도 버퍼가 없으므로 즉시 완료한다.
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// 부분 전송 후 중복 없이 복구하고 지속적인 버퍼 부족에는 실패하는지 확인한다.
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

    /// 소켓 버퍼보다 큰 RGBA 프레임이 자식 표준 입력에 그대로 도착하고 EOF로 끝나는지 확인한다.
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

    /// 자식이 입력을 읽지 않고 종료하면 송신자가 쓰기 오류를 받는지 확인한다.
    #[cfg(target_os = "macos")]
    #[test]
    fn socket_reports_early_reader_exit() {
        let (mut child, sender) = spawn_encoder(Command::new("/usr/bin/true")).unwrap();
        let mut sender = sender.unwrap();
        assert!(matches!(sender, FrameInput::Socket(_)));
        assert!(child.wait().unwrap().success());
        assert!(sender.write_all(&[0; 4]).is_err());
    }

    /// 장치 검사 실패 시 자동 모드에서만 대체 인코더를 선택하는지 확인한다.
    #[test]
    fn fallback_requires_auto() {
        let unavailable = |_| Err(Error::Ffmpeg("장치 없음".into()));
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

    /// 장치 인코더와 표준 크기 밖의 입력에는 기존 RGBA 전송을 유지한다.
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

    /// 중첩 호출을 마친 뒤 원래 선택과 기본 인코더를 복원하는지 확인한다.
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
