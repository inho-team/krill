# Production modules

`vengine_core` places scenes and audio according to the episode, timeline and theme. It keeps the existing `audio`, `wav`, `encode`, `Encoder` and `Error` paths.

- `vengine-error` provides the production error type and has no dependency inside the engine.
- `vengine-audio` uses only the shared errors. `Mixer::new(1.0).mix()` returns 48,000 silent samples. It returns an error when a WAV is missing or the external decoder fails.
- `vengine-encode` uses only the audio sample rate, the policy and the shared errors. Pass the output path, size, frame rate and WAV to `Encoder::start`. Send RGBA frames with `push` and complete the MP4 with `finish`. Failures to run FFmpeg or send frames are reported to the caller.
- The drawing tools and palette of `atelier::Canvas` live in `brush` and `palette`. People are in `portrait`, `features` and `hair`, print looks and textures in `print` and `texture`, and scenery in `landscape`. `illustration` uses the mask and material map to set the drawing order.

Scene implementations and QA verdicts may depend on this layer. The production base does not refer to them. Check it in `packages/video-engine/` with `cargo test -p vengine-core -p vengine-audio -p vengine-encode -p vengine-error`.

## Frame output and encoder diagnostics

A video render draws as many frames ahead as the available parallelism and processes text boxes and RGBA in frame order. It starts the next job each time a frame is delivered. When called inside a Rayon worker it runs serially so that it does not wait on its own pool. On standard error, draw_sum_ms is the sum of the drawing time of each job, and ordered_wait_ms, push_ms and finish_ms are the time spent waiting for results, writing frames and closing the encoder. Parallel jobs overlap, so do not add these numbers up as total time.

- `vengine inspect-encoders` encodes two frames at 1920×1080, 30fps and prints as JSON whether each codec worked and why it failed.
- The default encoder is libx264 medium CRF 18. For review, `vengine render episode.json --encoder videotoolbox` or `--encoder nvenc` checks the actual resolution and frame rate, then encodes with a target of 8 Mbps. It fails when the chosen device is unavailable.
- `--encoder auto` tries VideoToolbox, then NVENC, and uses libx264 when both fail. Once encoding has started, the codec does not change even on failure. The actual choice appears in the encoder field on standard error. Encoder options cannot be combined with `--no-page-numbers` or `--stills-only`. The production pipeline uses the existing default.

On macOS, RGBA goes to FFmpeg's standard input through a pair of connected Unix domain sockets. It requests 512 KiB each for the send and receive buffers. When the operating system refuses the buffer settings, or on another operating system, a regular pipe is used. `frame_transport` on standard error shows the path actually chosen. When a socket write is partial, only the remaining bytes are sent. For ENOBUFS errors only, each frame waits 1, 2, 4, 8, 16 and 32 ms in turn and retries. If it still fails, encoding stops and the incomplete output is cleaned up.

## Reusing photos and terrain when preparing scenes

With `VENGINE_SCENE_CACHE` set, `check --deep`, `frame` and `render` share photos after resizing and alpha processing, and the reduced terrain for globes. Color grading is applied after the photo is restored. Full-resolution terrain and flat map plates are not written to this store. Map scenes in the same process share border coordinates when the GeoJSON source (up to 8MiB) matches the one parsed just before.

- `scene::raster::RasterSlot` tells results apart by the source content, the executable, the conversion kind, the channel count, and the photo size and fit mode or the terrain reduction factor. On reading it verifies the checksum and size, and rebuilds from the source on failure. Scene validation and reading the source happen every time.
- `vengine-prepare-v1` in the cache path holds at most 64 files. The pixels of one file are limited to 32MiB, and a result assigned to the same slot replaces the previous file. It can hold unpublished images, so use a private folder. Deleting this folder resets only the preparation cache.
- `prepare_cache image hit` or `prepare_cache shade hit` on standard error means that result was reused. Check it in `packages/video-engine/` with `cargo test -p vengine-core -p vengine-image -p vengine-map --locked`.
