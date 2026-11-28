# VoxForge Voice Library, Cloning (`voxforge-voice`) & Consent Safeguards

## 1. Role of `voxforge-voice`
`voxforge-voice` owns:
1. Self-hosted preset speaker embeddings (`voices-v1.0.bin` for Kokoro local presets + metadata for server Indic presets).
2. Consent-gated custom speaker onboarding, acoustic validation (duration, SNR/clipping, sample rate normalization), and reference feature extraction (`16 kHz` / `24 kHz` clean WAV + speaker embedding / voice profile manifest).
3. Routing speaker identities to the active TTS backend (`kokoro_onnx` preset blend locally, zero-shot `IndicF5` / `Chatterbox` on dedicated GPU server).

---

## 2. Candidate Voice Cloning Models & License Audit

| Candidate | Mechanism | License Audit | VRAM | Indic Readiness | Production Eligibility |
|---|---|---|---|---|---|
| **`AI4Bharat IndicF5`** | Diffusion / Flow-Matching zero-shot (3–10s audio + transcript) | **MIT License** (1,417h AI4Bharat Indic datasets) | ~6–10 GB | Native **11 Indian languages** | **Approved (Server GPU Tier)** |
| **`ResembleAI Chatterbox`** | 350–500M Llama-style TTS + paralinguistic tags | **MIT Code & MIT Weights** | ~6–10 GB | English primary (+ multilingual) | **Approved (Server GPU Tier)** |
| **`MayaResearch maya2-native`** | Speaker style / voice prompts + depth Mimi tokens | **Apache 2.0** (+ Mimi CC-BY-4.0) | ~9.2 GB (`12+ GB` GPU) | Native **EN + 11 Indian languages** | **Approved (Primary Server Indic Tier)** |
| **`SWivid / F5-TTS`** | Diffusion Transformer zero-shot | Code MIT, **Pretrained weights CC-BY-NC** (Emilia dataset) | ~3–4 GB | English/Chinese | **REJECTED for commercial SaaS** (unless retrained from scratch on clean commercial data!) |
| **Preset Embedding Blending (`Kokoro-82M`)** | Deterministic convex interpolation across licensed Apache-2.0 voice vectors in `voices-v1.0.bin` | **Apache 2.0** | **0 GB GPU** (CPU) | EN + HI | **Approved (Immediate Local Edge Customization)** |

---

## 3. Ethical & Legal Consent Safeguards (Mandatory Enforcement)

VoxForge prohibits unauthorized voice cloning:
1. **Explicit Consent Attestation Gate:** `/api/voices/clone` and `voxforge-voice /v1/voices/clone` reject creation unless `consentVerified === true`, a written/recorded consent statement is attached, and speaker ownership metadata is stored with UTC timestamp (`consentRecordedAt`).
2. **Acoustic Quality & Identity Gate:** Input clips validated for minimum duration (`>= 3s`, `<= 5 MB`), non-silence, PCM integrity, and anti-spoofing audit logging in PostgreSQL/SQLite.
3. **Speaker Embedding Watermarking & Access Isolation:** Custom voice vectors are strictly scoped to `workspaceId`; cross-tenant voice cloning IDOR is prevented (`OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }]`).
4. **Prohibition on Protected Public Figures / Unconsented Biometrics:** UI checkbox, API validation, and Workspace audit trail enforce legal attestation prior to indexing any reference speaker audio.
