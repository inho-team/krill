use std::path::PathBuf;
use std::process::Command;

fn ffmpeg_prefix() -> PathBuf {
    if let Some(d) = std::env::var_os("FFMPEG_DIR") {
        return PathBuf::from(d);
    }
    if let Ok(o) = Command::new("brew").args(["--prefix", "ffmpeg"]).output() {
        let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
        if o.status.success() && !s.is_empty() {
            return PathBuf::from(s);
        }
    }
    PathBuf::from("/opt/homebrew/opt/ffmpeg")
}

fn main() {
    println!("cargo:rerun-if-changed=src/lib.rs");
    println!("cargo:rerun-if-changed=cpp/decoder.h");
    println!("cargo:rerun-if-changed=cpp/decoder.cpp");
    println!("cargo:rerun-if-env-changed=FFMPEG_DIR");

    let prefix = ffmpeg_prefix();
    let include = prefix.join("include");
    if !include.join("libavformat/avformat.h").is_file() {
        panic!(
            "FFmpeg 헤더를 찾을 수 없다: {} (brew install ffmpeg, 또는 FFMPEG_DIR로 지정)",
            include.display()
        );
    }

    cxx_build::bridge("src/lib.rs")
        .file("cpp/decoder.cpp")
        .std("c++17")
        .flag("-isystem")
        .flag(include.to_str().expect("FFmpeg 경로가 UTF-8이 아니다"))
        .flag_if_supported("-Wall")
        .flag_if_supported("-Wextra")
        .compile("vengine-footage-cpp");

    println!(
        "cargo:rustc-link-search=native={}",
        prefix.join("lib").display()
    );
    for lib in ["avformat", "avcodec", "avutil", "swscale"] {
        println!("cargo:rustc-link-lib=dylib={lib}");
    }
}
