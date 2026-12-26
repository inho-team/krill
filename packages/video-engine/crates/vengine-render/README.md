# Using the scene cache while revising an episode

A default render neither reads nor writes the cache. When you revise the same episode repeatedly, set `VENGINE_SCENE_CACHE=/absolute/path/to/revision-cache` in `.env` at the repository root and the production pipeline uses it. When you run the CLI directly, set the environment variable of the same name. The cache holds unpublished video and text information, so use a local folder that only you can access.

```sh
export VENGINE_SCENE_CACHE="$HOME/.cache/vengine-edits/my-episode"
vengine render "$D/episode.json" --out "$D/out.mp4"
```

- The first time can take longer because it stores the pixels and the review text boxes of every frame. The folder keeps only one file per frame number. Sharing the path with another episode makes them replace each other's cache. There is no size limit, and it needs several GB or more depending on length and visual complexity. After the render you may delete `vengine-frames-v1` in the chosen folder.
- Changed scenes and the transitions connected to them are drawn again. Subtitle text is applied to the frames where that subtitle shows. Changes to the executable, audio and word times, theme, scene boundaries, source list or shared episode settings can invalidate the whole cache. The episode cache is skipped when there are external map tiles or 3D scenes. Empty the cache if you replaced system fonts or dynamic libraries.
- Even with a cache, input validation, scene preparation, audio mixing and joining the final file run every time. A frame that fails verification on reading is drawn again. `scene_cache` on standard error shows the number of frames reused (`hits`), stored (`writes`) and failed to store (`errors`).

## Reusing the AAC track

When the scene cache is open, continuous and segmented encoding can use the same AAC track. After the first render, the audio track of the MP4 is extracted without recompression and stored in `vengine-frames-v1/audio.bin`. Only one such file is kept, and tracks over 128MiB are not stored.

- When the final mix WAV, the loudness and peak targets, the executable, the FFmpeg version information and the parallelism match, loudness measurement and AAC encoding are skipped. Changes to narration, background music and sound effects are detected from the final mix.
- `audio_cache hit` on standard error means that the restored track was used. When the cache is missing or damaged, it encodes the usual way and prints `audio_cache miss saved` once it is stored. The finished MP4 is kept even if storing the cache fails.

## Reusing H.264 segments for review

With `VENGINE_SEGMENT_CACHE=on` together with the frame cache path, a default libx264 render is encoded in 5-second pieces. The last 1–2 frames join the segment before them. It is not used with hardware encoders or auto mode. When omitted or set to `off`, the existing continuous encoding is used.

- If even one frame key differs, that segment is encoded again. On reuse, the silent video and the text boxes are verified together. A damaged segment is restored from the frame cache or drawn again. Without a stored AAC, loudness correction and AAC encoding are applied once to the whole audio.
- `segment_cache` on standard error shows how many frames were reused and encoded. `scene_cache` counts only the frames left after segment reuse. Segment files are stored in the same folder as frames.
- Each segment resets the key frame and compression state, so the first render can be slower and the pixels and file size can differ from continuous encoding. Turn this option off for publish renders that need the existing compression result.
