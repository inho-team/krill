use std::path::PathBuf;
use std::process::Command;

/// Links the frame converter only when the FFmpeg shared libraries can be found on Apple Silicon.
fn main() {
    println!("cargo:rustc-check-cfg=cfg(frame_swscale)");
    println!("cargo:rerun-if-env-changed=FFMPEG_DIR");
    if std::env::var("TARGET").as_deref() != Ok("aarch64-apple-darwin") {
        return;
    }
    let prefix = std::env::var_os("FFMPEG_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            let out = Command::new("brew")
                .args(["--prefix", "ffmpeg"])
                .output()
                .ok()?;
            out.status
                .success()
                .then(|| PathBuf::from(String::from_utf8_lossy(&out.stdout).trim()))
        })
        .unwrap_or_else(|| PathBuf::from("/opt/homebrew/opt/ffmpeg"));
    let lib = prefix.join("lib");
    if lib.join("libswscale.dylib").is_file() && lib.join("libavutil.dylib").is_file() {
        println!("cargo:rustc-link-search=native={}", lib.display());
        println!("cargo:rustc-link-lib=dylib=swscale");
        println!("cargo:rustc-link-lib=dylib=avutil");
        println!("cargo:rustc-cfg=frame_swscale");
    }
}
