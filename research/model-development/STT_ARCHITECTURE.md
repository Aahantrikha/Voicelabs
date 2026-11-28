# VoxForge Speech-to-Text (`voxforge-stt`) Architecture

## 1. Strategic Objective
Replace hosted ElevenLabs Scribe / OpenAI Whisper transcription APIs with an internal, low-latency, multi-backend `voxforge-stt` inference service running self-hosted open-weight models and scaling seamlessly from local workstations to owned GPU clusters.

---

## 2. Candidate Benchmark & Tradeoff Evaluation

| Model / Engine | License (Engine + Weights) | Languages | Native Streaming | Local Compatibility (`i7-10810U` + `Quadro P520 4GB`) | Expected Latency (2–4s Utterance) | Hindi / Indian English Quality | Selected Role |
|---|---|---|---|---|---|---|---|
| **`faster-whisper` (`small` INT8)** | **MIT** (CTranslate2 MIT + OpenAI Whisper weights MIT) | 99 languages (EN, HI, TA, TE, BN, MR, GU, KN, ML, PA) | Chunked VAD + overlapping sliding window | **Runs natively (`~245 MB` disk, `~0.8 GB` CPU RAM)** | **150–450 ms** on 6-core CPU (`int8`) | Strong general English & Indian English; good Hindi baseline | **Active Edge/Workstation Default** |
| **`faster-whisper` (`large-v3-turbo` INT8)** | **MIT** | Same 99 languages | Chunked VAD | Runs on CPU (`~850 MB` disk, `~2.2 GB` RAM); ideal on `>=4 GB CUDA cuDNN9` GPU | ~1.2–2.2s on U-series CPU; **~200–350 ms** on RTX/T4/L4 GPU | Noticeably lower WER on Hindi, Hinglish code-switching & accents | **High-Accuracy Server Option** |
| **`QwenLM/Qwen3-ASR-0.6B` & `1.7B`** | **Apache 2.0** (code + weights) | 52 languages/dialects incl. Hindi & multi-accent English | **Requires Linux CUDA `vLLM` backend** | Not compatible with Pascal `sm_61` WDDM Windows streaming; `1.7B` needs >=4.5–8 GB GPU VRAM | `~92 ms` TTFT on Linux RTX/L4/A10G + `vLLM` | Outperforms stock Whisper on Asian/Hindi FLEURS benchmarks & accented English | **Primary Dedicated GPU Cluster Candidate (`Stage A -> Stage B` Hinglish fine-tune)** |

---

## 3. Production Service Design (`voxforge-stt`)

### Protocol & Internal Authentication
- **Endpoint:** Local HTTP + WebSocket service (`http://127.0.0.1:8101`, `ws://127.0.0.1:8101`).
- **Auth:** Requires `x-voxforge-service-token` HMAC/shared-secret header matching `VOXFORGE_INTERNAL_SECRET` (timing-safe comparison).
- **APIs Exposed:**
  - `GET /health`: Reports loaded model ID, compute device (`cpu` / `cuda`), language readiness, and offline state.
  - `POST /v1/stt`: Multipart file or WAV upload returning `{ text, language_code, words: [{ text, start, end, type }], duration_ms, inference_ms, model_id, backend }`.
  - `WS /ws/stt`: Full-duplex real-time PCM16 (`16,000 Hz` mono LE) socket accepting `{ message_type: "input_audio_chunk", audio_base_64, commit, sample_rate }` and emitting `session_started`, `partial_transcript` (periodic window hypothesis on active speech), and `committed_transcript_with_timestamps`.

### Real-Time Audio Pipeline
1. **Input Normalization:** Browser `pcm-capture-processor.js` downsamples Web Audio mic input to `16 kHz PCM16` mono LE (`chunk = 2048` @ 48 kHz -> ~42ms frames).
2. **Energy + Hangover VAD:** `voxforge-stt` and `wsGateway` apply RMS VAD + silence hangover (`750–950 ms`) and a `15 s` max utterance buffer cap to bound latency and RAM.
3. **Decoding Engine (`CTranslate2 INT8`):** Avoids Python GIL during beam search; runs with `beam_size=1`–`3`, `vad_filter=True` (Silero/energy gating), and domain/language bias (`language="en"` or `"hi"` or auto-detect).
4. **Word Timestamps & Diarization Roadmap:** Word timestamps come directly from Whisper cross-attention DTW (`word_timestamps=True`); server-tier speaker diarization pairs cleanly with local `pyannote-audio` / `sherpa-onnx` embeddings (`CC0`/`Apache 2.0`).

---

## 4. Development & Fine-Tuning Trajectory
- **Stage A (Immediate Self-Hosted Pretrained):** `faster-whisper` (`small` INT8 locally, `large-v3-turbo` / `Qwen3-ASR-0.6B` on GPU servers).
- **Stage B (Fine-Tuned Proprietary Hinglish & Call-Center ASR):** LoRA / full SFT fine-tuning on licensed Indian datasets (AI4Bharat IndicVoices, Mozilla Common Voice Hindi, licensed synthetic/call-center transcripts) to solve domain entities (UPI IDs, pincodes, Hinglish code-switching).
- **Stage C (From-Scratch Custom Architecture):** Proprietary Conformer-AED / Speech-LLM ASR trained from random initialization once dataset volume (`>= 20k+` hours audio) justifies multi-node H100 compute. See [`DATASET_STRATEGY.md`](DATASET_STRATEGY.md) and [`TRAINING_PIPELINE.md`](TRAINING_PIPELINE.md).
