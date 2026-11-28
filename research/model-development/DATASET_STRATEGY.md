# VoxForge Training & Evaluation Dataset Strategy

**Strict Policy:** Clearly separates Stage A (pretrained model weights used as-is), Stage B (fine-tuning datasets for domain/Indic adaptation), and Stage C (large-scale pretraining corpora required to train models from random initialization). Every dataset MUST pass license & consent verification before ingestion.

---

## 1. Stage-by-Stage Data Requirements

### Stage A: Downloaded Pretrained Open-Weight Models (No Training Data Consumed Locally)
- Uses existing Apache 2.0 / MIT checkpoints (`faster-whisper` MIT, `Qwen3-1.7B` Apache 2.0, `Kokoro-82M` Apache 2.0) directly for immediate self-hosted inference.

### Stage B: Domain & Indic Fine-Tuning Datasets (100 – 2,500 Hours)
Target use case: Indian English, Hindi, Hinglish (code-switched Hindi + English), regional accents, telephony 8 kHz robustness, order/UPI/pincode entity accuracy.

| Dataset / Source | Language Coverage | Size | License Verification | Approved For Commercial Fine-Tuning? | Notes |
|---|---|---|---|---|---|
| **AI4Bharat IndicVoices / IndicVoices-R** | 22 Indian languages (conversational + read) | ~1,400–7,000 hrs | Check HuggingFace card per split (`CC-BY-4.0`) | **Yes (with attribution)** | High-priority Indic conversational ASR & TTS adaptation |
| **Mozilla Common Voice (en-IN / hi / ta / te / bn)** | Crowd-sourced Indian English & Indic | Hundreds of hrs | **CC0-1.0 (Public Domain)** | **Yes (unrestricted)** | Clean multi-speaker voice accent diversity |
| **IITM / AI4Bharat IndicTTS** | 13 Indian languages | ~200+ hrs studio clean | **CC-BY-4.0 / Academic splits** | **Verify per subset (exclude NC splits)** | Studio speech suitable for acoustic fine-tuning |
| **MUCS / ULCA / Bhashini Open Corpora** | Hindi, Marathi, Tamil, Telugu, Gujarati, Bengali, Odia | 500–2,000 hrs | Government Open Data (`CC-BY-4.0` mostly) | Verify per release | Strong Hindi-English code-switched telephony acoustics |
| **VoxForge Consented Proprietary Recordings (Internal Studio + Opt-In Calls)** | Customer support Hinglish + voice artist studio recordings | Growing `100 -> 2,000+ hrs` | **100% Owned IP + Signed Speaker Consent** | **Yes (Full Proprietary Ownership)** | Essential for unique brand voices & real 8 kHz telephony acoustics |
| **Excluded Reference Datasets (`Emilia`, `LibriTTS-NC`, Academic NC corpora)** | Multilingual in-the-wild | Massive | **CC-BY-NC** / unknown provenance | **PROHIBITED for Stage B/C commercial training** | Retained on exclusion blocklist |

### Stage C: Training From Random Initialization (From Scratch)
Building foundational VoxForge speech models without inheriting third-party checkpoints requires massive clean, time-aligned audio + text:
1. **Proprietary Foundation ASR (Conformer / Speech-LLM):** **20,000 – 100,000+ hours** (including noisy/reverberant telephony augmentation, codecs G.711/Opus, speaker diversity `>= 10,000` speakers).
2. **Proprietary Neural Audio Codec (Mimi/SNAC/RVQ equivalent):** **50,000+ hours** multi-domain clean + noisy audio (`24 kHz`–`48 kHz`) for perceptual reconstruction parity.
3. **Proprietary Zero-Shot / Conversational TTS:** **10,000 – 50,000 hours** high-SNR (`>= 30 dB`), diarized, punctuation-rich, expressive conversational speech.
4. **Proprietary Instruction-Tuned Voice LLM:** **100B–1T+ text tokens + multi-turn tool-use / audio-grounded trajectories** (`RedPajama/FineWeb` commercial splits + proprietary function-calling & customer-care dialogues).

---

## 2. Consent, Provenance & Preprocessing Pipeline

- **Data Provenance Manifest (`dataset_manifest.json`):** Every audio shard tracks `{ source_id, license_spdx, commercial_ok, consent_doc_hash, sample_rate_hz, snr_db, diarized_speaker_id }`. Automated ingest gate **rejects** any dataset lacking verified `commercial_ok: true` or consent attestation.
- **Audio Hygiene:** `ffmpeg` normalization (`24 kHz` mono PCM WAV for TTS, `16 kHz` for ASR), Silero VAD segmentation, PESQ/DNSMOS SNR filtering (`>= 22 dB` studio / augmented `8 kHz` copies for ASR), forced phoneme/word alignment QA, PII redaction (PAN/Aadhaar/card digits) prior to LLM/ASR fine-tuning storage.
