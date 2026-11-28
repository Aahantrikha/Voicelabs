# VoxForge Model Training Pipeline (Stage A vs. Stage B vs. Stage C)

This document strictly distinguishes model integration (Stage A), fine-tuning on licensed datasets (Stage B), and training from random initialization (Stage C). **Fine-tuning pretrained weights is never classified as training from scratch.**

---

## 1. Three Explicit Development Tiers

| Stage | Definition | Base Initialization | Compute Hardware | Timeline & Cost |
|---|---|---|---|---|
| **Stage A: Pretrained Open-Weight Self-Hosting** | Deploy commercially licensed open weights via internal inference services (`voxforge-stt`, `tts`, `llm`, `voice`) | Pretrained checkpoints (`faster-whisper`, `Kokoro-82M`, `Qwen3-1.7B`, server `maya2-native` / `Qwen3-ASR`) | Local workstation (`4 GB` GPU / 32 GB RAM) -> L4/RTX 4090 server (`24 GB VRAM`) | Immediate (`$0` training compute; infrastructure cost only) |
| **Stage B: Fine-Tuned Models on Our Licensed Datasets** | Supervised fine-tuning (SFT / LoRA / DPO / Acoustic Refiner) adapting Stage A open backbones to Hinglish telephony, Indian voices, and VoxForge tool schemas | Pretrained Stage A weights (`Qwen3-ASR`, `Qwen3-8B`, `Indic-Parler-TTS` / `Maya2` / custom Kokoro voice vectors) | `1x–4x NVIDIA A100 80GB` or `H100 80GB` cloud/owned training node | Weeks (`$500 – $5,000` per fine-tuning campaign) |
| **Stage C: Models Trained From Random Initialization** | Full architecture initialization (`xavier`/`kaiming` random weights) trained exclusively on VoxForge's own curated/licensed datasets & proprietary neural codec | **None (Random weights)** | Multi-node `8x H100 80GB` InfiniBand cluster (`64–256 GPUs` for LLM pretraining; `8–32 H100s` for Codec + TTS/ASR) | Months (`$50,000 – $500,000+` compute + data curation budget) |

---

## 2. Stage B Fine-Tuning Workflows (Immediate Next Engineering Track)

### A. Hinglish & Telephony ASR Fine-Tuning (`Stage B-STT`)
1. Base: `Qwen3-ASR-0.6B` / `1.7B` or `Whisper-large-v3-turbo` (Apache 2.0 / MIT).
2. Data: 500–2,000 hours commercial Hinglish + `8 kHz` G.711/Opus augmented customer-service speech.
3. Method: LoRA rank `r=32` across attention/projector layers or full decoder SFT (`bf16`, AdamW, cosine LR `1e-4 -> 1e-6`, SpecAugment + telephony noise injection).
4. Hardware: `1x–2x A100 80GB` (`~12–36 GPU hours`, **~$40–$150**).

### B. Brand-Consistent & Hindi/Indic TTS Fine-Tuning (`Stage B-TTS`)
1. Base: `MayaResearch/maya2-native` / `Indic-Parler-TTS` / `ResembleAI Chatterbox` (Apache 2.0 / MIT).
2. Data: `20–100 hours` studio-recorded Hindi & Indian-English multi-emotion voice talent with explicit commercial IP buyout.
3. Method: Speaker-encoder conditioning + depth decoder SFT (`bf16`, flow/codec token cross-entropy + multi-resolution STFT adversarial discriminator fine-tuning).
4. Hardware: `2x–4x A100 80GB` (`~48–120 GPU hours`, **~$150–$450**).

### C. Function-Calling Voice LLM Alignment (`Stage B-LLM`)
1. Base: `Qwen3-4B` / `Qwen3-8B` (Apache 2.0).
2. Data: `50k–200k` multi-turn spoken conversation & JSON tool-calling trajectories formatted for concise 1–3 sentence oral delivery (avoiding markdown tables/bullet spam in spoken replies).
3. Hardware: `1x–2x A100 80GB` QLoRA/BF16 SFT + GRPO/DPO latency-conciseness reward (`~8–24 GPU hours`).

---

## 3. Stage C Proprietary From-Scratch Architecture Plan

Training proprietary foundation models from random initialization requires building three core components in sequence:
1. **VoxCodec (24 kHz Ultra-Low-Bitrate RVQ Acoustic Codec, Stage C-1):**
   - Architecture: Convolutional SEANet encoder + Residual Vector Quantizer (RVQ, `12.5 Hz` / `25 Hz` frame rate, semantic distillation head).
   - Compute: `8x H100 80GB` for ~10–14 days on `50k hrs` (`~2,000–2,700 H100 GPU hours`, **~$6,000–$9,000**).
2. **VoxConformer / VoxASR (50k-hr From-Scratch Multilingual ASR, Stage C-2):**
   - Architecture: Causal Chunked Conformer Encoder (`~300M` params) + CTC + Autoregressive Transformer Decoder trained with CTC/AED hybrid loss from random weights.
   - Compute: `8x–16x H100 80GB` for ~14–21 days (`~3,500–6,000 H100 GPU hours`, **~$10,000–$20,000**).
3. **VoxSpeech-TTS (2B Causal Acoustic Language Model, Stage C-3):**
   - Architecture: Dual-transformer (AR coarse semantic/acoustic token predictor + fast flow-matching / depth acoustic decoder over VoxCodec) trained from scratch on `20k+ hrs` licensed conversational speech.
   - Compute: `16x–32x H100 80GB` for ~21–30 days (`~10,000–20,000 H100 GPU hours`, **~$30,000–$65,000**).
