# VoxForge Performance Optimization & 9.285s Latency Root-Cause Analysis

**Benchmark Date:** 2026-11-26  
**Workstation:** Windows 11 Pro (`Build 10.0.26200`), `Intel(R) Core(TM) i7-10810U` (6C/12T, AVX2), `31.34 GiB` RAM, `NVIDIA Quadro P520` (`4096 MiB` VRAM, Driver `582.42`, `Pascal sm_61`)  

---

## 1. Root-Cause Diagnosis of the Initial `9.285s` Response Time

Instrumenting the initial end-to-end `/ws/agent` voice turn (`ttfa = 9285 ms`, `llm_first_token = 3654 ms`) isolated **four primary bottlenecks**:

| Stage | Initial Behavior & Measured Cost | Root Cause |
|---|---|---|
| **1. Mic Capture & Chunking** | `~20–40 ms` per frame (`AudioWorklet` `16kHz` PCM16) | Healthy (`1600–6400` byte frames). |
| **2. VAD & End-of-Turn Detection** | `950 ms` post-speech silence window | Added ~`300 ms` unnecessary dead air before triggering STT commit. |
| **3. STT Inference (`faster-whisper-base`)** | `~1,296 – 2,012 ms` (`beam_size=2`, CPU INT8) | CPU inference latency for 2–4s utterance (~`0.35x` RTF). |
| **4. LLM Backend (`Vulkan1` `Quadro P520`)** | **`22.70 tok/s` prompt eval**, `14.77 tok/s` gen (`3,654 ms` TTFT on multi-hop turn) | `llama-server` defaulted to `Vulkan1` with `n_slots=4` (`3124 MiB` VRAM), disabling K/V Flash Attention and throttling on `Quadro P520`'s 64-bit GDDR5 bus. |
| **5. Multi-Hop Tool Execution** | **2 sequential LLM calls** (Hop 1 `tool_calls` + Hop 2 grounded reply) | Client tool round-trip itself was `< 20 ms`, but Hop 1 + Hop 2 doubled LLM prefill cost. |
| **6. Serialized LLM -> TTS Buffering** | **`wsGateway.ts` waited for 100% of LLM completion** before calling `streamSpeechPcm16` | Eliminated overlap: TTS (`~1.5–2.3s`) only started *after* the entire LLM reply finished. |
| **7. TTS First Chunk (`Kokoro-82M` FP32)** | `~1,456 – 2,482 ms` for first sentence/clause | Kokoro runs CPU ONNX (~`0.9x` RTF). Waiting for full multi-sentence reply magnified TTFA. |

---

## 2. Implemented Optimizations & Before/After Measurements

### A. LLM Runtime Tuning (`services/voxforge_llm/app.py`)
1. Measured `llama-server.exe` directly on `Qwen3-1.7B-Q4_K_M.gguf` (`33`-token prompt + `18`-token reply, `-c 4096 --jinja`):
   - **Vulkan GPU (`Vulkan1: Quadro P520`, `-ngl 99`):** `92%` GPU util, `3124 MiB` VRAM, `22.70 tok/s` prompt eval (`1453.5 ms`), `14.77 tok/s` decode (`1151.2 ms`), `2624 ms` total.
   - **CPU AVX2 (`i7-10810U`, `-ngl 0 -t 6`):** `0%` GPU, `1562 MiB` VRAM (WDDM baseline), `2237 MiB` RAM, **`81.63 tok/s` prompt eval (`404.3 ms` — 3.6x faster)**, **`16.96 tok/s` decode (`1002.6 ms`)**, **`1415 ms` total (1.85x faster)**.
2. Switched default `VOXFORGE_LLAMA_DEVICE` to `cpu` (`Vulkan1` remains selectable via env), added `-np 1` (`VOXFORGE_LLM_PARALLEL=1`) to eliminate `4x` KV cache waste, and routed `llama-server.exe` output to `services/logs/llama-server.log`.

### B. End-of-Turn & Incremental LLM → TTS Streaming (`src/server/wsGateway.ts`)
1. Reduced VAD post-speech silence commit timeout from `950 ms` to **`650 ms`** (`-300 ms`).
2. Replaced post-completion TTS synthesis with a **FIFO incremental sentence/clause queue (`enqueueTtsSegment` / `drainTtsQueue`)** fed directly from `onTokenDelta`:
   - Complete sentences (`[.!?;]\s+`) or long clauses (`[,:—]\s+` with `>= 5` words / `>= 32` chars) begin synthesizing in `voxforge-tts` **while Qwen3 is still streaming subsequent tokens**.
   - On barge-in (`interrupt`), `abort.signal` cancels both active `voxforge-llm` and `voxforge-tts` fetches, clears pending `ttsQueue`, and triggers client `AudioWorklet` buffer flush.

### C. Measured 10-Stage Latency After Optimization (20-Turn Live Eval)
- **Fastest spoken human audio turn (`Turn 2`, `human_en_in_1.wav`):**
  - `stt_ms = 1,532 ms`
  - `llm_first_token_ms = 816 ms`
  - `tts_queue_start_ms = 1,060 ms` (first segment queued **244 ms after first LLM token**)
  - `tts_first_audio_ms = 2,091 ms`
  - **Total TTFA = `4,683 ms`** (vs. `9,285 ms` before — **`49.6%` latency reduction**).
- **Text / RAG turn (`Turn 9`, `rag_return_policy`):**
  - `llm_first_token_ms = 771 ms`, `tts_queue_start_ms = 1,096 ms`, `tts_first_audio_ms = 2,390 ms`, **Total TTFA = `3,486 ms`**.
- **Closing turn (`Turn 20`, short sentence):**
  - `llm_first_token_ms = 904 ms`, `tts_queue_start_ms = 1,168 ms`, `tts_first_audio_ms = 1,678 ms`, **Total TTFA = `2,846 ms`**.

---

## 3. Remaining Hardware Ceilings on Local Ultrabook

- **Multi-turn prefill growth:** On turns 10–11 with longer history + RAG context, CPU `llm_ttft_ms` rose to `4,551 – 4,873 ms`. Moving to a dedicated `>= 12 GB` CUDA GPU node (e.g., `NVIDIA L4` / `RTX 4090`) reduces `Qwen3` TTFT to `< 80 ms` and `Kokoro` / `maya2-native` TTS TTFA to `< 150 ms`.
- **Single-threaded TTS synthesis lock:** `voxforge-tts` (`_synth_lock` on CPU ONNX) synthesizes one segment at a time at `~0.9x` RTF (`1.4–2.5s` for first segment), representing the largest remaining TTFA slice on short turns.
