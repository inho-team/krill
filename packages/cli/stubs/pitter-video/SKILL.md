---
name: pitter-video
description: 'Make videos with the video engine in the Pitter app: check an episode.json, preview a single frame, render the MP4 with subtitles, make a 3D model (GLB) for a scene, and split a narration recording into sentence files, on the computer where Pitter runs. Use when the user asks to render, check or preview a video from an episode.json and Pitter is installed, or names the Pitter video engine. Not for editing existing video files (use ffmpeg), for writing the script or designing the scenes, or for uploading the result.'
---

# Pitter video

Before running any other `pitter` command, load the guide that matches the installed Pitter app and follow it:

```bash
pitter skills get pitter-video
```

If `pitter` is not found, or it does not know this guide, tell the user that the pitter command is not installed or is out of date. Skip the render step but continue the work itself if it does not depend on the video. Do not guess commands or look for Pitter's files yourself.
