# VoxForge Real Human Speech & Model Quality Benchmarks

**Evaluation Date:** 2026-11-27  
**Dataset:** [`research/eval-data/human-speech/manifest.json`](../eval-data/human-speech/manifest.json) (`21` recordings: `indian_english_audio_2`, `google/fleurs hi_in`, `librispeech_asr_dummy`, plus noise/speed/pause/long/code-switching stress variants)

---

## 1. Indian English & Hindi STT Comparison (`CPU`, `6` Threads)

| Model | License | Indian English WER / CER (Avg ms) | Hindi WER / CER (Avg ms) | Key Findings |
|---|---|---|---|---|
| **`faster-whisper-base` (`74M` INT8)** | MIT | `20.17%` / `13.85%` (`1657 ms`) | `104.93%` / `105.05%` (`4066 ms`) | Fast EN CPU RTF (`0.38`); fails Hindi (outputs Urdu/Arabic or Romanized text). |
| **`faster-whisper-small` (`244M` INT8, `beam=2`)** | MIT | `7.41%` / `2.25%` (`4629 ms`) | `60.80%` / `21.13%` (`7739 ms`) | Accurate EN (`0%` on fast/paused/long), but slow on CPU (`~4.6–7.7s`) and hit an `88.9s` repetition loop on unhinted code-switching. |
| **`faster-whisper-small` (`beam=1, condition_on_previous_text=False`)** | MIT | **`7.41%` / `2.25%`** (`4141 ms`) | `57.80%` / `22.70%` (`8501 ms`) | Eliminated repetition loop (`88.9s` → `29.7s`), kept `0.0%` WER on paused/fast/long Indian English. |
| **`IndicConformer-120M ONNX` (`hi/model.onnx`)** | **CC-BY-4.0** | N/A (Hindi model; EN via Whisper) | **`9.25%` / `2.60%` (`1206 ms`)** | **Breakthrough:** **11.3x lower Hindi WER** & **3.4x faster** than `faster-whisper-base`; wired into `voxforge-stt` for `language=hi`! |

*`Qwen3-ASR-0.6B` (`Apache 2.0`):* Inspected on HF (`safetensors`); vLLM streaming requires Linux + CUDA `sm_70+` (incompatible with Windows `Quadro P520` Pascal `sm_61` for live streaming).

---

## 2. Production Routing Implemented in [`services/voxforge_stt/app.py`](../../services/voxforge_stt/app.py)

- Added `condition_on_previous_text=False, best_of=1` to `faster-whisper` to prevent repetition loops.
- Added automatic routing to **`IndicConformer-120M ONNX`** (`run_indic_hi`) whenever `language_code` is Hindi (`hi`), delivering **`9.25%` WER** in **`1.2s`** locally offline.
