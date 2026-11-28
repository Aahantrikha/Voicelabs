# VoxForge Indian English TTS Benchmark Report

**Date:** 2026-11-27  
**Generated WAV Samples:** [`research/eval-data/tts-comparison/`](../eval-data/tts-comparison/) (`tts_benchmark.json`, `9` WAV files across `3` identical Indian English prompts)

---

## 1. Benchmark Sentences

1. `s1_greeting`: *"Namaste! Welcome to VoxForge customer support. How can I assist you today?"*
2. `s2_order`: *"Your order ORD-4092 has been dispatched via BlueDart from Mumbai and will arrive by 6 PM."*
3. `s3_nums`: *"Please pay 1,450 rupees using UPI before Friday, or call +91 80456 81234."*

---

## 2. Candidate Models, Licenses & Measured CPU Performance (`i7-10810U`, `6` Threads)

| Model | License & Commercial Rights | Params / Size | Hardware Fit (`4 GB` P520 + `i7` CPU) | First Chunk Latency (`s1 / s2 / s3`) | Total Synth (`s1 / s2 / s3`) & RTF | Accent & Naturalness Assessment |
|---|---|---|---|---|---|---|
| **`Kokoro-82M` (`af_heart` US / `bf_emma` UK)** | **Apache 2.0** (`kokoro-onnx` MIT; commercial OK) | `82M` (`325 MB` FP32) | Runs real-time on CPU (`0.79–0.94` RTF) | `4434 / 6708 / 9605 ms` (US) · `4206 / 5709 / 8616 ms` (UK) | `0.83–0.94` RTF (non-streaming intra-sentence) | Clean prosody, **but American/British accent** — pronounces `"Namaste"`, `"Mumbai"`, `"BlueDart"` with foreign stress patterns. |
| **`Pocket-TTS Indian English` (`prasadvittaldev/pocket-tts-indian-english-male-indictts`)** | **MIT** (commercial OK; 246 hrs Indian English IndicTTS fine-tune) | `~110M` (`219 MB` BF16 / `90.5 MB` INT4) | Runs **`0.89–1.09` RTF** on CPU with `generate_audio_stream` | **`461 / 404 / 353 ms`** (**9.6x–27.2x faster TTFA!**) | `5403 / 6180 / 5292 ms` (`0.89–1.09` RTF) | **Authentic Indian English male voice** trained on 24 Indian speakers; native rhythm on `"Namaste"`, `"Mumbai"`, `"rupees"`, `"UPI"`. Fixed single male speaker. |
| **`Indic Tiny TTS` (`sulabhkatiyar/indic-tiny-tts-hindi`)** | **CC-BY-4.0** (commercial OK w/ attribution) | `22.5M` (~`109 MB` ONNX total) | Fast x86 CPU (`~7x` real-time claimed) | N/A for English | N/A for English | **Hindi/Indic languages only** (Devanagari script — no Indian English model in the 12-language collection). |
| **`AI4Bharat Indic Parler-TTS`** | **Apache 2.0** (commercial OK) | `~900M` (`3.75 GB` safetensors) | **Exceeds `4 GB` P520 usable WDDM VRAM**; too slow on CPU for live voice | Not runnable real-time on local edge | Dedicated `>= 8–12 GB` CUDA GPU required | High expressive multi-speaker Indian English + Indic quality on GPU server tier. |

---

## 3. Recommendation

- **Immediate Workstation Upgrade Path:** `Pocket-TTS Indian English` (`MIT`, `353–461 ms` first chunk) provides genuine Indian-accented English + sub-500ms streaming TTFA on CPU with zero GPU VRAM required, complementing `Kokoro-82M` (female / Hindi / multi-voice).
- **GPU Server Tier:** Deploy `AI4Bharat Indic Parler-TTS` / `MayaResearch/maya2-native` on `>= 12 GB` CUDA GPUs for multi-speaker expressive Indian English + 11 Indian languages.
