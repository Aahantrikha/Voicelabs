# VoxForge Proprietary Voice AI Foundation Model Roadmap

**Company Objective:** Transition completely from third-party API consumption to full ownership of the inference stack (Phase 1), fine-tuned regional/domain models (Phase 2), and proprietary from-scratch speech & audio foundation models trained in-house (Phase 3).

---

## Phase 1 (Current Milestone — Weeks 1–4): Independent Open-Weight Inference Stack
- **Status:** Implementing right now.
- **Architecture:** `voxforge-orchestrator` (TypeScript/WebSockets) -> `voxforge-stt` (`faster-whisper` MIT) -> `voxforge-llm` (`llama.cpp` Vulkan/CPU + `Qwen3-1.7B` Apache 2.0) -> `voxforge-tts` (`kokoro-onnx` INT8 Apache 2.0/MIT) -> `voxforge-voice`.
- **Infrastructure:** Runs 100% locally offline on workstation (`31.3 GB RAM`, `Quadro P520 4GB`) and scales trivially to owned `L4`/`RTX 4090` GPU nodes running `Qwen3-8B`, `Qwen3-ASR-1.7B`, and `MayaResearch/maya2-native` (`Apache 2.0`) for native 11-language Indian voice synthesis.
- **Estimated CapEx/OpEx:** `$0` per-API-token fees; self-hosted compute only (`~$0.50–$1.20/hr` per L4/A10G cloud GPU or owned workstation).

---

## Phase 2 (Months 2–4): Proprietary Fine-Tuned Vertical & Indic Models (Stage B)
*Clearly labeled as fine-tuned open backbones, NOT trained from scratch.*
- **Owned Data Curation Engine:** Studio recordings of consented Indian voice talent (Hindi, Indian English, Tamil, Telugu, Bengali) + opt-in noisy `8 kHz` telephony ASR dataset (`1,500+ hrs`).
- **Model Releases:**
  - `VoxASR-Indic-v1`: Fine-tuned `Qwen3-ASR-1.7B` / `Whisper-large-v3-turbo` reducing Hinglish + UPI/order entity WER by `>30%` over base weights.
  - `VoxTTS-Indic-v1`: Fine-tuned `maya2-native` / `Indic-Parler-TTS` / `Chatterbox` on proprietary clean speaker recordings, adding custom brand voices & Apache-2.0 G2P (`espeak-ng` replacement).
  - `VoxLLM-Voice-4B/8B`: Qwen3 fine-tuned explicitly for sub-second voice turn pacing, RAG citation accuracy, and structured tool calling.
- **Estimated GPU Budget:** `2x–4x A100 80GB` rented/owned (`~$2,000 – $6,000` total training cost).

---

## Phase 3 (Months 6–12+): True Proprietary Foundation Models From Random Initialization (Stage C)
*Built from scratch with random weight initialization on 100% commercially clean, consented VoxForge corpora.*
- **Milestones:**
  1. **`VoxCodec-12Hz` (`~150M` params):** Proprietary causal low-bitrate neural audio codec built cleanly without restrictive upstream codec terms (`50k hrs` multi-domain audio).
  2. **`VoxASR-Foundation` (`~400M` params):** Streaming causal Conformer-AED trained from scratch (`25k–50k hrs` Indian English + 12 Indian languages + telephony codecs) achieving `<= 80 ms` endpointing latency.
  3. **`VoxTTS-Foundation` (`~1.5B` params):** Causal dual-stream Speech-LM + flow-matching waveform decoder trained from scratch on `20k+ hrs` clean consented speech, supporting native voice cloning from 5-second clips and inline prosody control (`[laugh]`, `[pause]`, Hinglish code-switching).
- **Compute & Team Infrastructure:**
  - Dedicated `16x–32x H100 80GB` cluster (or reserved DGX cloud slice), high-speed NVMe dataset lake (`100 TB+`), automated `WER`/`UTMOS`/`SECS` CI harness.
  - Estimated Stage C pretraining compute budget: **`$50,000 – $150,000`**.
