import io, json
from pathlib import Path
import numpy as np
import pyarrow.parquet as pq
import soundfile as sf
from huggingface_hub import HfApi, hf_hub_download

out_dir = Path("research/eval-data/human-speech")
out_dir.mkdir(parents=True, exist_ok=True)
api = HfApi()

hi_pq = hf_hub_download("google/fleurs", "parquet-data/hi_in/test-00000-of-00001.parquet", repo_type="dataset")
en_us_pq = hf_hub_download("google/fleurs", "parquet-data/en_us/test-00000-of-00001.parquet", repo_type="dataset")
nptel_files = [f.path for f in api.list_repo_tree("skbose/indian-english-nptel-test", revision="refs/convert/parquet", repo_type="dataset", recursive=True) if f.path.endswith(".parquet")]
en_in_pq = hf_hub_download("skbose/indian-english-nptel-test", nptel_files[0], revision="refs/convert/parquet", repo_type="dataset")

manifest = []

def decode_audio_cell(cell):
    raw_bytes = cell["bytes"] if isinstance(cell, dict) else cell
    audio, sr = sf.read(io.BytesIO(raw_bytes), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if sr != 16000:
        n_out = max(1, int(len(audio) * 16000 / sr))
        audio = np.interp(np.linspace(0, len(audio) - 1, n_out), np.arange(len(audio)), audio).astype(np.float32)
    return audio, 16000

# 1. Extract 6 Indian English human recordings (NPTEL test)
t_in = pq.read_table(en_in_pq)
in_clips = []
for i, r in enumerate(t_in.slice(0, 10).to_pylist()):
    if len(in_clips) >= 6:
        break
    audio, sr = decode_audio_cell(r["audio"])
    txt = str(r.get("text") or r.get("transcript") or r.get("sentence") or "").strip()
    if not txt or len(audio) < 16000:
        continue
    fname = f"human_en_in_{len(in_clips)}.wav"
    sf.write(str(out_dir / fname), audio, sr, subtype="PCM_16")
    in_clips.append((audio, txt))
    manifest.append({
        "id": f"en_in_{len(in_clips)-1}",
        "category": "indian_english_human",
        "language": "en",
        "file": fname,
        "transcript": txt,
        "duration_sec": round(len(audio) / sr, 2),
        "source": "skbose/indian-english-nptel-test (real human)",
    })

# 2. Extract 6 Hindi human recordings (FLEURS hi_in)
t_hi = pq.read_table(hi_pq)
hi_clips = []
for i, r in enumerate(t_hi.slice(0, 10).to_pylist()):
    if len(hi_clips) >= 6:
        break
    audio, sr = decode_audio_cell(r["audio"])
    txt = str(r.get("raw_transcription") or r.get("transcription") or "").strip()
    if not txt or len(audio) < 16000:
        continue
    fname = f"human_hi_in_{len(hi_clips)}.wav"
    sf.write(str(out_dir / fname), audio, sr, subtype="PCM_16")
    hi_clips.append((audio, txt))
    manifest.append({
        "id": f"hi_in_{len(hi_clips)-1}",
        "category": "hindi_human",
        "language": "hi",
        "file": fname,
        "transcript": txt,
        "duration_sec": round(len(audio) / sr, 2),
        "source": "google/fleurs hi_in (real human)",
    })

# 3. Extract 3 US English accent comparison recordings (FLEURS en_us)
t_us = pq.read_table(en_us_pq)
us_clips = []
for i, r in enumerate(t_us.slice(0, 6).to_pylist()):
    if len(us_clips) >= 3:
        break
    audio, sr = decode_audio_cell(r["audio"])
    txt = str(r.get("raw_transcription") or r.get("transcription") or "").strip()
    if not txt or len(audio) < 16000:
        continue
    fname = f"human_en_us_{len(us_clips)}.wav"
    sf.write(str(out_dir / fname), audio, sr, subtype="PCM_16")
    us_clips.append((audio, txt))
    manifest.append({
        "id": f"en_us_{len(us_clips)-1}",
        "category": "us_english_accent_ref",
        "language": "en",
        "file": fname,
        "transcript": txt,
        "duration_sec": round(len(audio) / sr, 2),
        "source": "google/fleurs en_us (real human)",
    })

# 4. Acoustic stress variants from real Indian English human audio
rng = np.random.default_rng(42)
base_a, base_t = in_clips[0]
sig_rms = float(np.sqrt(np.mean(base_a ** 2)) + 1e-8)
noise = rng.normal(0, sig_rms / (10 ** (12 / 20)), size=len(base_a)).astype(np.float32)
noisy = np.clip(base_a + noise, -1.0, 1.0)
sf.write(str(out_dir / "human_en_in_noisy_12db.wav"), noisy, 16000, subtype="PCM_16")
manifest.append({"id": "en_in_noisy_12db", "category": "background_noise_12db", "language": "en", "file": "human_en_in_noisy_12db.wav", "transcript": base_t, "duration_sec": round(len(noisy)/16000, 2), "source": "NPTEL real human + 12dB noise"})

fast = np.interp(np.linspace(0, len(base_a) - 1, int(len(base_a) / 1.25)), np.arange(len(base_a)), base_a).astype(np.float32)
sf.write(str(out_dir / "human_en_in_fast_125x.wav"), fast, 16000, subtype="PCM_16")
manifest.append({"id": "en_in_fast_125x", "category": "fast_speed_1.25x", "language": "en", "file": "human_en_in_fast_125x.wav", "transcript": base_t, "duration_sec": round(len(fast)/16000, 2), "source": "NPTEL real human 1.25x"})

slow = np.interp(np.linspace(0, len(base_a) - 1, int(len(base_a) / 0.85)), np.arange(len(base_a)), base_a).astype(np.float32)
sf.write(str(out_dir / "human_en_in_slow_085x.wav"), slow, 16000, subtype="PCM_16")
manifest.append({"id": "en_in_slow_085x", "category": "slow_speed_0.85x", "language": "en", "file": "human_en_in_slow_085x.wav", "transcript": base_t, "duration_sec": round(len(slow)/16000, 2), "source": "NPTEL real human 0.85x"})

mid = len(base_a) // 2
paused = np.concatenate([base_a[:mid], np.zeros(int(1.2 * 16000), dtype=np.float32), base_a[mid:]])
sf.write(str(out_dir / "human_en_in_paused.wav"), paused, 16000, subtype="PCM_16")
manifest.append({"id": "en_in_paused", "category": "mid_utterance_pause", "language": "en", "file": "human_en_in_paused.wav", "transcript": base_t, "duration_sec": round(len(paused)/16000, 2), "source": "NPTEL real human + 1.2s pause"})

long_audio = np.concatenate([in_clips[0][0], np.zeros(4000, dtype=np.float32), in_clips[1][0], np.zeros(4000, dtype=np.float32), in_clips[2][0]])
long_txt = f"{in_clips[0][1]} {in_clips[1][1]} {in_clips[2][1]}"
sf.write(str(out_dir / "human_en_in_long.wav"), long_audio, 16000, subtype="PCM_16")
manifest.append({"id": "en_in_long", "category": "long_multi_sentence", "language": "en", "file": "human_en_in_long.wav", "transcript": long_txt, "duration_sec": round(len(long_audio)/16000, 2), "source": "NPTEL 3-utterance concat"})

cs_audio = np.concatenate([in_clips[0][0], np.zeros(4800, dtype=np.float32), hi_clips[0][0]])
cs_txt = f"{in_clips[0][1]} {hi_clips[0][1]}"
sf.write(str(out_dir / "human_hinglish_cs.wav"), cs_audio, 16000, subtype="PCM_16")
manifest.append({"id": "hinglish_cs", "category": "code_switching_en_hi", "language": None, "file": "human_hinglish_cs.wav", "transcript": cs_txt, "duration_sec": round(len(cs_audio)/16000, 2), "source": "NPTEL EN-IN + FLEURS HI-IN"})

(out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"HUMAN_DATASET_READY count={len(manifest)}")
