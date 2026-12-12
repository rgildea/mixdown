#!/usr/bin/env bash
# Spike #609: test audio for the gapless probe. Needs ffmpeg with libmp3lame (brew install ffmpeg).
# One continuous 441 Hz sine (exactly 100 samples a cycle at 44.1 kHz), cut into two tracks at a sample boundary, so a
# perfect join is an unbroken sine: any silence, overlap or click at the join is the player's (or the encoder's).
# Each track is encoded the ways a studio uploads: WAV, FLAC, MP3 (LAME, with its gapless header), AAC in M4A (as the
# client preview copy is made, ADR 0026) and raw AAC.
set -euo pipefail
cd "$(dirname "$0")"
SECS="${SECS:-6}"
mkdir -p audio
src=audio/source.wav
ffmpeg -v error -y -f lavfi -i "sine=frequency=441:sample_rate=44100:duration=$((SECS * 2))" -af "volume=-6dB" -ac 2 -c:a pcm_s16le "$src"
n=$((SECS * 44100))
for part in a b; do
  start=$([ "$part" = a ] && echo 0 || echo "$n")
  ffmpeg -v error -y -i "$src" -af "atrim=start_sample=$start:end_sample=$((start + n)),asetpts=N/SR/TB" -c:a pcm_s16le "audio/$part.wav"
  ffmpeg -v error -y -i "audio/$part.wav" -c:a flac "audio/$part.flac"
  ffmpeg -v error -y -i "audio/$part.wav" -c:a libmp3lame -b:a 320k "audio/$part.mp3"
  ffmpeg -v error -y -i "audio/$part.wav" -c:a aac -b:a 256k -movflags +faststart "audio/$part.m4a"
  # Raw AAC (ADTS), as some uploads come: no container, so nowhere to say how much padding to trim.
  ffmpeg -v error -y -i "audio/$part.wav" -c:a aac -b:a 256k -f adts "audio/$part.aac"
done
rm "$src"
# The screen-lock test (iPhone): three 30 s WAV tracks cut from one 90 s tone.
ffmpeg -v error -y -f lavfi -i "sine=frequency=441:sample_rate=44100:duration=90" -af "volume=-6dB" -ac 2 -c:a pcm_s16le audio/long.wav
for i in 0 1 2; do
  p=$(echo a b c | cut -d" " -f$((i + 1)))
  ffmpeg -v error -y -i audio/long.wav -af "atrim=start_sample=$((i * 1323000)):end_sample=$(((i + 1) * 1323000)),asetpts=N/SR/TB" -c:a pcm_s16le "audio/long-$p.wav"
done
rm audio/long.wav
ls -l audio
