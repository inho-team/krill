use super::{Error, Result};
use std::ffi::{c_int, c_void};
use std::ptr::{null, null_mut};

const SWS_BICUBIC: c_int = 4;
pub(super) const PADDING: usize = 64;

unsafe extern "C" {
    fn sws_getContext(
        sw: c_int,
        sh: c_int,
        src: c_int,
        dw: c_int,
        dh: c_int,
        dst: c_int,
        flags: c_int,
        src_filter: *mut c_void,
        dst_filter: *mut c_void,
        param: *const f64,
    ) -> *mut c_void;
    fn sws_scale(
        ctx: *mut c_void,
        src: *const *const u8,
        strides: *const c_int,
        y: c_int,
        height: c_int,
        dst: *const *mut u8,
        dst_strides: *const c_int,
    ) -> c_int;
    fn sws_freeContext(ctx: *mut c_void);
    fn av_get_pix_fmt(name: *const std::ffi::c_char) -> c_int;
}

/// 고정 해상도 size의 rgba를 FFmpeg 기본 보간으로 변환한다. 두 버퍼 끝에는 SIMD 읽기 여유를 둔다.
pub(super) fn yuv420(mut rgba: Vec<u8>, size: (u32, u32)) -> Result<Vec<u8>> {
    if !matches!(size, (1920, 1080) | (1080, 1920))
        || rgba.len() != size.0 as usize * size.1 as usize * 4
    {
        return Err(Error::Ffmpeg(format!(
            "RGBA 프레임 크기가 잘못됐다: {size:?}, {}바이트",
            rgba.len()
        )));
    }
    let (w, h) = (size.0 as c_int, size.1 as c_int);
    let pixels = rgba.len() / 4;
    let bytes = pixels * 3 / 2;
    rgba.reserve_exact(PADDING);
    rgba.resize(rgba.len() + PADDING, 0);
    let mut output = vec![0u8; bytes + PADDING];
    let src = [rgba.as_ptr(), null(), null(), null()];
    let base = output.as_mut_ptr();
    let dst = [
        base,
        base.wrapping_add(pixels),
        base.wrapping_add(pixels + pixels / 4),
        null_mut(),
    ];
    let rows = unsafe {
        let ctx = sws_getContext(
            w,
            h,
            av_get_pix_fmt(c"rgba".as_ptr()),
            w,
            h,
            av_get_pix_fmt(c"yuv420p".as_ptr()),
            SWS_BICUBIC,
            null_mut(),
            null_mut(),
            null(),
        );
        if ctx.is_null() {
            return Err(Error::Ffmpeg("색상 변환기를 만들 수 없다".into()));
        }
        let rows = sws_scale(
            ctx,
            src.as_ptr(),
            [w * 4, 0, 0, 0].as_ptr(),
            0,
            h,
            dst.as_ptr(),
            [w, w / 2, w / 2, 0].as_ptr(),
        );
        sws_freeContext(ctx);
        rows
    };
    if rows != h {
        return Err(Error::Ffmpeg(format!(
            "YUV 변환 행 수가 다르다: {rows}/{h}"
        )));
    }
    output.truncate(bytes);
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    /// 입력 길이가 틀리거나 지원하지 않는 크기이면 변환기 호출 전에 거부한다.
    #[test]
    fn rejects_invalid_buffers() {
        assert!(yuv420(vec![0; 4], (1920, 1080)).is_err());
        assert!(yuv420(vec![0; 4], (1, 1)).is_err());
    }

    /// 가로와 세로 화면에서 RGB와 알파를 바꾸며 FFmpeg가 출력한 세 평면과 바이트 단위로 비교한다.
    #[test]
    fn matches_ffmpeg_planes() {
        for size in [(1920, 1080), (1080, 1920)] {
            let rgba: Vec<u8> = (0..size.0 * size.1 * 4)
                .map(|i: u32| (i.wrapping_mul(0x9e3779b1) >> 24) as u8)
                .collect();
            let mut ffmpeg = Command::new("ffmpeg")
                .args([
                    "-v",
                    "error",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgba",
                    "-s",
                    &format!("{}x{}", size.0, size.1),
                    "-i",
                    "pipe:0",
                    "-pix_fmt",
                    "yuv420p",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let input = ffmpeg.stdin.take().unwrap();
            let expected = std::thread::scope(|s| {
                s.spawn(|| {
                    let mut writer = input;
                    writer.write_all(&rgba).unwrap();
                });
                ffmpeg.wait_with_output().unwrap()
            });
            assert!(expected.status.success());
            assert!(yuv420(rgba, size).unwrap() == expected.stdout);
        }
    }
}
