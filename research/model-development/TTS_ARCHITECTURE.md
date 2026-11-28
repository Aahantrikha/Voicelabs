# VoxForge Text-to-Speech (`voxforge-tts`) Architecture

## 1. Verified Candidate Analysis & Licensing Check

We evaluated both requested open-weight TTS candidates alongside lightweight workstation alternatives, verifying exact language lists and weight/dependency licenses against repository sources:

| Candidate | Params / Footprint | Native Language Verification | Licenses (Weights + Code + G2P Deps) | Local Workstation Verdict (`Quadro P520 4GB`) | Role in VoxForge |
|---|---|---|---|---|---|
| **`MayaResearch/maya2-native`** | ~2.5B params (`Qwen3-1.7B` backbone + depth decoder + Kyutai Mimi), **~9.2 GB VRAM** serving peak | **Verified:** English + **11 Indian languages** (Hindi, Tamil, Telugu, Bengali, Assamese, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi) | **Apache 2.0** (weights & inference); Kyutai Mimi codec: **CC-BY-4.0** (permissive w/ attribution) | Exceeds 4 GB WDDM VRAM & lacks BF16 hardware | **Primary Dedicated Server Tier Multilingual Indian TTS (`>= 12 GB VRAM` L4/A10G/3090)** |
| **`QwenLM/Qwen3-TTS`** (`0.6B` / `1.7B`) | ~1.2–3.5 GB weights, **~8 GB VRAM** + `FlashAttention-2` | **Verified Gap:** Core base supports **10 languages (EN, ZH, JA, KO, DE, FR, RU, PT, ES, IT)**. **Hindi is NOT supported natively out of the box.** | **Apache 2.0** | Needs `>= 8 GB` `sm_80+` GPU & lacks native Hindi | Deferred (optional server English/CN/EU model if fine-tuned; **not** primary Hindi path) |
| **`AI4Bharat Indic-Parler-TTS`** | ~880M params, **~6–8 GB VRAM** | **Verified:** **23 Indian languages + English** (prompt-controlled style/emotion) | **Apache 2.0** | Slow on CPU; exceeds 4 GB VRAM with decode buffers | **Dedicated Server Prompt-Controlled Indian TTS** |
| **`AI4Bharat IndicF5`** | ~330M params (F5 flow-matching), **~6–10 GB VRAM** | **Verified:** **11 Indian languages** (HI, TA, TE, BN, MR, GU, KN, ML, OR, PA, AS) w/ reference clip | **MIT** | Needs server GPU (`8+ GB` recommended) for real-time | **Dedicated Server Zero-Shot Indian Voice Cloning** |
| **`hexgrad/Kokoro-82M` (`kokoro-onnx` INT8)** | **82M params** (~**114 MB** INT8 ONNX + **28 MB** voice embeddings) | **Verified:** Native English (US/UK presets `af_heart`, `am_michael`, `bf_emma`, `bm_george`) + **Hindi (`hi` via `hf_alpha`, `hm_omega`)** | Weights: **Apache 2.0**; `kokoro-onnx`: **MIT**; English G2P (`misaki`): **Apache 2.0**; Fallback Hindi G2P (`espeak-ng` / `espeakng-loader`): **GPL-3.0** | **Runs real-time on Core i7 CPU (`0 GB VRAM`), <250ms sentence TTFA** | **Active Workstation & Edge Production TTS** |

> [!WARNING]
> **License Hygiene Finding (`espeak-ng` GPL-3.0 Isolation):** Kokoro's English G2P (`misaki`) is Apache 2.0, while its fallback phonemizer (`espeak-ng` via `espeakng-loader`) is **GPL-3.0**. For clean commercial redistribution without copyleft propagation into Next.js/proprietary TypeScript code:
> 1. `voxforge-tts` runs strictly as a decoupled microservice over HTTP (`127.0.0.1:8102`), not statically/dynamically linked into proprietary Node binaries.
> 2. English uses pure Apache-2.0 `misaki`; for Hindi production SaaS distribution, Phase B (`Training Pipeline`) replaces `espeak-ng` with an in-house Apache-2.0 grapheme-to-phoneme lexicon / neural G2P trained over Indic dictionaries (`IndicNLP`/`AI4Bharat` rules).

---

## 2. Internal Service Architecture (`voxforge-tts`)

- **Transport:** FastAPI microservice (`http://127.0.0.1:8102`) authenticated via `x-voxforge-service-token`.
- **Resampling & Streaming Contract:**
  - Kokoro synthesizes natively at `24,000 Hz` float32 PCM -> `voxforge-tts` resamples cleanly to `16,000 Hz` 16-bit signed LE PCM (`pcm_16000`) for WebSocket agents (or encodes WAV/PCM for Speech Studio).
  - **Sentence-Boundary Streaming (`/v1/tts/stream`):** Splits incoming agent responses at clause/punctuation delimiters (`.,!?;\n`), synthesizes sentence-by-sentence sequentially over `StreamingResponse(media_type="application/octet-stream")`, and flushes each `16 kHz PCM16` chunk immediately so the browser plays sentence #1 while sentence #2 synthesizes (~150–300ms TTFA even on CPU).
  - **Immediate Barge-In Cancelation:** Aborting the HTTP request stream cancels remaining queued sentences instantaneously without wasting compute.

---

## 3. Multi-Tier Engine Pluggability
`voxforge-tts` implements a clean backend router:
- `kokoro_onnx` (Local workstation & low-cost CPU nodes: EN + HI baseline).
- `maya2_native` (Future GPU inference node HTTP backend when deployed on `>=12 GB VRAM` L4/A10G Linux server for expressive 11-language Indian speech + Hinglish).
- `indic_parler` / `indic_f5` (Server GPU backend for fine-tuned Indian regional voices).
