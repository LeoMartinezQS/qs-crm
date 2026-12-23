"""Makes both sides of a pretend call with free computer voices: you.wav and them.wav (16 kHz).

pip install piper-tts numpy
python make_test_call.py <voice folder> <call.txt> <out folder> [times]
"""
import sys, wave, pathlib
import numpy as np
from piper import PiperVoice, SynthesisConfig

voice_dir, script, out = map(pathlib.Path, sys.argv[1:4])
times = int(sys.argv[4]) if len(sys.argv) > 4 else 1
voice = PiperVoice.load(str(next(voice_dir.glob("*.onnx"))))
rate = voice.config.sample_rate
sides = {"you": [], "them": []}
gap = np.zeros(9600, np.int16)
for line in script.read_text().splitlines():
    who, text = line.split(": ", 1)
    cfg = SynthesisConfig(speaker_id=3 if who == "you" else 60)
    raw = np.concatenate([np.frombuffer(c.audio_int16_bytes, np.int16) for c in voice.synthesize(text, cfg)])
    n = len(raw) * 16000 // rate
    s = np.interp(np.arange(n) * rate / 16000, np.arange(len(raw)), raw).astype(np.int16)
    other = "them" if who == "you" else "you"
    sides[who] += [s, gap]
    sides[other] += [np.zeros(n, np.int16), gap]
out.mkdir(parents=True, exist_ok=True)
for who, parts in sides.items():
    with wave.open(str(out / f"{who}.wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        for _ in range(times):
            for p in parts:
                w.writeframes(p.tobytes())
