#!/bin/sh
# `vengine narration split`의 화자 검사에 필요한 파이썬 패키지와 화자 모델을 받는다.
set -eu
cd "$HOME"
uv run --no-project --with sherpa-onnx==2.0.4 --with praat-parselmouth==0.4.7 --with numpy==2.5.5 python -c 'import numpy, sherpa_onnx, parselmouth'
name=3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
cache_dir=${VENGINE_CACHE_DIR:-"$HOME/.cache/video-engine"}
mkdir -p "$cache_dir"
cd "$cache_dir"
temp=$(mktemp "./voice.XXXXXX")
trap 'rm -f "$temp"' EXIT
curl -fsSL "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/$name" -o "$temp"
echo "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b  $temp" | shasum -a 256 -c -
mv "$temp" "$name"
