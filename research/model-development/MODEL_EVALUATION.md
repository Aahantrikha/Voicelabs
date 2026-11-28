# VoxForge Model Evaluation & Benchmarking Framework

## 1. End-to-End Evaluation Metrics

Every candidate or fine-tuned model MUST pass objective metrics prior to deployment across `voxforge-stt`, `voxforge-llm`, and `voxforge-tts`:

### A. Speech-to-Text (`voxforge-stt`) Metrics
- **WER / CER (Word / Character Error Rate):** Measured independently across:
  - Clean US/UK English (`LibriSpeech test-clean` baseline)
  - **Indian English** (`Mozilla Common Voice en-IN` + internal accent test set)
  - **Hindi** (`IndicVoices HI` + `FLEURS hi_in`)
  - **Hinglish Code-Switching & Noisy 8 kHz Telephony** (order IDs, rupee figures, pincodes, proper nouns)
- **Latency:** Real-Time Factor (`RTFx = inference_time / audio_duration`, target `RTFx <= 0.25` locally / `<= 0.08` GPU server) and End-of-Turn Finalization Latency (`<= 350 ms`).

### B. Conversational Reasoning (`voxforge-llm`) Metrics
- **Tool-Calling F1 & Schema Validity:** Exact JSON validity (`>= 99%`) and correct tool selection/arguments across multi-hop calls (`lookup_order_status`, `transfer_to_number`, webhooks).
- **Voice Appropriateness Score:** Conciseness (`<= 3` short spoken sentences, zero unpronounceable markdown/tables/code blocks unless requested).
- **Speed:** Time-to-First-Token (`TTFT <= 350 ms` locally, `<= 150 ms` server GPU) and throughput (`>= 20 tok/s`).

### C. Text-to-Speech (`voxforge-tts`) Metrics
- **Round-Trip Intelligibility (`ASR-WER on TTS output`):** Synthesized speech fed through reference ASR must retain `WER <= 5%`.
- **Perceptual Quality:** `UTMOS` / `DNSMOS` automated naturalness proxy (`>= 3.8`) + blind ABX human listening tests on Hindi/English prosody.
- **Speaker Similarity (`SECS`):** Cosine similarity on ECAPA-TDNN / WavLM speaker embeddings (`>= 0.80` for Stage B/C cloned voices).
- **Streaming TTFA:** First `pcm_16000` chunk delivery latency (`<= 300 ms` local CPU, `<= 120 ms` GPU server).

### D. Full-Duplex Pipeline Benchmarks
- **Mouth-to-Ear Turn Latency:** Mic VAD end -> final STT -> LLM first sentence -> TTS first PCM16 chunk (`<= 1.2s` workstation / `<= 550ms` GPU server).
- **Barge-In Cut Latency:** `audio_chunk RMS > VAD threshold` -> `interruption` frame + AudioWorklet buffer flush (`<= 120 ms`).
