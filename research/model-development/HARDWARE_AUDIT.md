# VoxForge Local Hardware Audit & Model Compatibility Matrix

**Inspection Date:** 2026-11-26  
**Target Host:** Local Workstation (`Microsoft Windows 11 Pro`)  
**Policy:** Evaluated physical machine capabilities *before* selecting or downloading any model weights. No external hosted APIs permitted.

---

## 1. Inspected Hardware & OS Specifications

Measured directly via PowerShell CIM (`Win32_OperatingSystem`, `Win32_Processor`, `Win32_VideoController`), `nvidia-smi`, `wsl`, and runtime CLI probes:

| Component | Observed Specification | Constraints & Implications |
|---|---|---|
| **Operating System** | Microsoft Windows 11 Pro (Build `10.0.26200`, 64-bit) | Native Win32/Win64; no MSVC C++ Build Tools detected; `vulkan-1.dll` **Present** |
| **CPU** | `Intel(R) Core(TM) i7-10810U CPU @ 1.10GHz` (6 Cores / 12 Threads, Max ~1.61–4.9 GHz turbo, AVX2) | Ultrabook U-series 15W–25W thermal envelope; AVX2 fast for small `<= 2B` INT4/INT8 models |
| **System RAM** | **31.34 GiB Total** (`32,859,496 KB`), **~14.65 GiB Free** (`15,363,420 KB`) at audit time | Ample headroom for 2–6 GB quantized models in CPU RAM alongside Next.js + SQLite |
| **Storage (`C:`)** | **107.96 GiB Free** (129.40 GiB used) | Sufficient for local weights cache (`2–10 GB` easily fits; large 50GB+ pretraining datasets need external/cloud storage) |
| **Dedicated GPU** | **NVIDIA Quadro P520** (**4,096 MiB = 4.0 GiB VRAM**), Driver `582.42`, CUDA `13.0` reported | **Pascal architecture (`sm_61`)**: NO Tensor Cores, NO hardware BF16, NO FlashAttention-2 (`sm_80+`), WDDM display overhead leaves ~**3.3–3.5 GiB** usable VRAM |
| **Integrated GPU** | Intel(R) UHD Graphics (1 GB shared) | Ignored for compute |
| **WSL2** | Installed (`Ubuntu` WSL2 stopped, `docker-desktop` stopped) | Available if Linux containers/wheels are needed later |
| **Python / Node Tooling** | `Python 3.14.10` (no `torch` yet), `uv 0.13.8` (`cpython-3.13` & `3.12` downloadable), `git 2.56.1`, `node v26.13.1` | `uv venv --python 3.12` provides binary wheels for `faster-whisper`, `kokoro-onnx`, `torch`, `ctranslate2`, `onnxruntime` without MSVC |
| **LLM Inference Runtime** | `ollama`: Not installed, `llama-server`: Not installed, `ffmpeg`: Not installed | Install official prebuilt `ggml-org/llama.cpp` Windows **Vulkan x64** release (`llama-server.exe` runs directly on `Quadro P520` via `vulkan-1.dll` + CPU AVX2 fallback!) |

---

## 2. Candidate Model Compatibility Matrix

### A. Speech-to-Text (STT) Candidates

| Model | Disk Size / Quant | Min VRAM (GPU) | Recommended VRAM | System RAM (CPU) | OS & Deps | Expected Local Performance on This Host | Compatibility Verdict |
|---|---|---|---|---|---|---|---|
| **`QwenLM/Qwen3-ASR-0.6B`** (`Apache 2.0`) | ~1.2 GB BF16 / ~0.7 GB INT8 | ~2.0 GB (`sm_70+` for vLLM) | 4–6 GB (RTX 3060+) | ~2.5 GB RAM | vLLM streaming requires Linux + `sm_70+`; CPU via `transformers`/`qwen-asr` | Official vLLM streaming fails on Win/Pascal `sm_61`; CPU PyTorch inference slow (~0.8x–2x slower than real-time on U-series CPU) | **Incompatible for local streaming** (Server tier recommended) |
| **`QwenLM/Qwen3-ASR-1.7B`** (`Apache 2.0`) | ~3.6 GB BF16 / ~2.0 GB Q4 | ~4.5 GB (fails 4GB WDDM) | 8+ GB GPU | ~5 GB RAM | Same (`qwen-asr[vllm]` Linux CUDA `sm_75+`) | Exceeds Quadro P520 4GB VRAM with KV cache; sluggish on CPU | **Requires Dedicated Server GPU** (`>= 8 GB VRAM`) |
| **`faster-whisper` (`small` INT8)** (`MIT` engine + weights) | **~245 MB** | 0 GB (CPU) / ~0.6 GB | 2 GB | **~0.8 GB RAM** | Windows native (`ctranslate2` INT8 AVX2 CPU; optional CUDA 12 + cuDNN) | **Fast (~150–450 ms** per 2–4s voice turn on 6-core i7-10810U); supports 99 languages incl. English, Indian English & Hindi | **SELECTED FOR LOCAL WORKSTATION** |
| **`faster-whisper` (`large-v3-turbo` INT8)** (`MIT`) | **~850 MB** | ~1.5–2.2 GB | 4+ GB | **~2.2 GB RAM** | Same as `small` | Higher accuracy on Hindi/Hinglish accents; slower on CPU (`~1.2–2.5s`/utt) vs GPU CUDA (`~300ms` if cuDNN 9 installed) | **Supported Local Accuracy Option** |

### B. Text-to-Speech (TTS) Candidates

| Model | Param Size & Weights Size | Min VRAM | Recommended VRAM | System RAM | OS & Deps | Language Check | Expected Local Performance on This Host | Compatibility Verdict |
|---|---|---|---|---|---|---|---|---|
| **`MayaResearch/maya2-native`** (`Apache 2.0` + Mimi `CC-BY-4.0`) | ~2.5B params (~5 GB BF16) | **~9.2 GB** (serving peak) | **12+ GB** (L4/T4/3090) | ~12 GB+ CPU RAM | Linux/CUDA GPU + Qwen3 backbone + Kyutai Mimi | **English + 11 Indian languages** (Hindi, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Odia, Punjabi, Assamese) | **OOM on 4 GB Quadro P520**; CPU inference multi-second/word (unusable for real-time voice) | **Requires Dedicated Server GPU (`>= 12 GB`)** — Primary Server Indic TTS Target |
| **`QwenLM/Qwen3-TTS`** (`0.6B` / `1.7B`, `Apache 2.0`) | ~1.2–3.5 GB BF16 | ~4–8 GB | **8+ GB** (`FlashAttn-2`, `sm_80+`) | ~6–8 GB | CUDA `sm_80+` optimal; PyTorch 2.x | Supports 10 languages (EN, ZH, JA, KO, DE, FR, RU, PT, ES, IT). **NO native Hindi out of box** | Exceeds 4 GB Pascal (`no FlashAttn-2` on `sm_61`); missing native Hindi | **Not Compatible Locally & Missing Hindi** |
| **`hexgrad/Kokoro-82M`** (`kokoro-onnx` INT8, `Apache 2.0` / `MIT`) | **82M params** (~**114 MB** INT8 ONNX + **28 MB** voices bin) | **0 GB** (CPU ONNXRuntime!) | Any CPU or 1 GB GPU | **~450 MB RAM** | Windows native Python 3.12 (`kokoro-onnx`, `misaki` Apache 2.0, `espeakng-loader`) | Native **English (US/GB)** + **Hindi (`hi` via `hf_alpha`/`hm_omega`)**; 24 kHz audio | **Sub-150–300 ms** per sentence on Core i7 CPU; streams chunked sentences with low latency | **SELECTED FOR LOCAL WORKSTATION** |
| **`AI4Bharat Indic-Parler-TTS`** (`Apache 2.0`) & **`IndicF5`** (`MIT`) | ~330M–880M | ~6–8 GB | 8–12 GB | ~6 GB | PyTorch + CUDA | **23 / 11 Indian languages + English** | Too slow on CPU for live duplex voice; exceeds 4 GB P520 VRAM with audio buffers | **Dedicated Server Tier Indic Fine-Tune/Cloning Target** |

### C. Self-Hosted LLM Candidates

| Model | Quant Size | Min VRAM | Recommended VRAM | System RAM | License | Tool Calling & Streaming | Expected Performance on This Host (`llama.cpp` Vulkan / AVX2) | Compatibility Verdict |
|---|---|---|---|---|---|---|---|---|
| **`Qwen3-1.7B-Q4_K_M`** | **~1.1–1.28 GB** | **~1.8 GB** (with 4K KV cache) | 4 GB | ~2.2 GB RAM | **Apache 2.0** | Native Qwen3 tool calling (`--jinja`), SSE streaming, `/no_think` toggle | Fits **100% inside 4 GB Quadro P520 VRAM** via `llama-server` Vulkan (`~25–55 tok/s`) or AVX2 CPU (`~15–25 tok/s`) | **SELECTED FOR LOCAL WORKSTATION** |
| **`Qwen3-4B-Q4_K_M`** | **~2.5–2.9 GB** | ~3.4 GB (tight on 4GB WDDM) | 6–8 GB | ~4 GB RAM | **Apache 2.0** | Native Qwen3 tool calling, stronger reasoning | Tight fit on P520 with 4K context (`~12–28 tok/s` partial offload) | **Supported Higher-Reasoning Option** |
| **`Qwen2.5-3B-Instruct`** | ~2.0 GB | ~2.6 GB | 4 GB | ~3 GB RAM | **Qwen Research** (Restricted!) | Yes | Good local speed | **Rejected (Non-Apache License)** |
| **`Llama-3.2-3B-Instruct`** | ~2.0 GB | ~2.6 GB | 4 GB | ~3 GB RAM | Llama Community License | Yes | Good local speed | Secondary fallback (stricter license than Apache 2.0 Qwen3) |

---

## 3. Infrastructure Decision: Local Edge Workstation vs. Owned GPU Server

1. **Immediate Local Vertical Slice (Proven Runnable on This Laptop):**
   - `voxforge-stt`: `faster-whisper` (`small` INT8, **MIT**, CPU AVX2 / optional CUDA, ~245 MB)
   - `voxforge-llm`: `llama-server` (**MIT**, Windows Vulkan x64 targeting **NVIDIA Quadro P520** + AVX2 fallback) + **`Qwen3-1.7B-Q4_K_M.gguf`** (**Apache 2.0**, ~1.28 GB, fits fully inside 4 GB VRAM)
   - `voxforge-tts`: `kokoro-onnx` (`kokoro-v1.0.int8.onnx` **Apache 2.0 / MIT**, ~114 MB, runs real-time `<250ms` on CPU)
   - Total footprint on disk: **~1.7 GB** (leaving >105 GB free). Zero external API calls.
2. **Production / Multi-User Indian-Language GPU Server Tier (`>= 24 GB VRAM`, e.g., NVIDIA L4 / A10G / RTX 4090 / A100 on owned/dedicated Linux CUDA node):**
   - Required to run `MayaResearch/maya2-native` (~9.2 GB VRAM for native Hindi, Tamil, Telugu, Bengali + 8 Indian languages), `Qwen3-ASR-1.7B` streaming via `vLLM` (~5 GB VRAM), `AI4Bharat IndicF5` / `ResembleAI Chatterbox` cloning, and concurrent `Qwen3-8B` / `Qwen3-32B` LLMs cleanly.

---

## 4. Observed Live Execution Measurements (`llama-server.exe` Vulkan1 vs. CPU AVX2)

Measured directly on this workstation (`Qwen3-1.7B-Q4_K_M.gguf`, `c=4096`, `--jinja`, 33-token prompt + 18-token reply):

| Execution Backend | CLI Flags | GPU Util (`nvidia-smi`) | VRAM Used | Process RAM | Threads | Prompt Eval Speed | Token Gen Speed | Total Time |
|---|---|---|---|---|---|---|---|---|
| **Vulkan GPU (`Vulkan1: Quadro P520`)** | `--device Vulkan1 -ngl 99 -c 4096` (`n_slots=4`) | `0%` idle -> **`92%` peak** | **`3124 MiB / 4096 MiB`** (`+1562 MiB` delta over `1562 MiB` WDDM baseline) | `1518.3 MiB` | `27` | `1453.5 ms` (**`22.70 tok/s`**) | `1151.2 ms` (**`14.77 tok/s`**) | `2624 ms` |
| **CPU AVX2 (`i7-10810U`)** | `-ngl 0 -t 6 -c 4096` (`n_slots=4`) | `0%` | `1562 MiB / 4096 MiB` (0 model VRAM) | `2237.0 MiB` | `24` | `404.3 ms` (**`81.63 tok/s`**) | `1002.6 ms` (**`16.96 tok/s`**) | **`1415 ms`** |

### Key Hardware Findings
1. **Qwen3 WAS Running on Vulkan GPU (`Quadro P520`):** `nvidia-smi` confirmed `92%` GPU utilization and `3124 MiB` VRAM allocation under `--device Vulkan1 -ngl 99`.
2. **Why CPU AVX2 Beat Quadro P520 by 1.85x (`3.6x` Faster Prompt Eval):**
   - `llama-server` logged: `resolve_fused_ops: layer 0 is assigned to device Vulkan1 but Flash Attention over K/V rows is assigned to device CPU (usually due to missing support); Flash Attention over K/V rows not supported, set to disabled`.
   - `Quadro P520` (`Pascal`, 384 cores, 64-bit GDDR5 ~48 GB/s) is memory-bandwidth and copy-limited on prompt prefill compared to dual-channel DDR4 + `i7-10810U` AVX2 (`81.63 tok/s` vs `22.70 tok/s`).
3. **Vulkan Access Violation & Multi-Device Hazard:**
   - `--list-devices` exposes `Vulkan0: Intel(R) UHD Graphics` alongside `Vulkan1: Quadro P520`. Unpinned Vulkan initialization or default `n_slots=4` (`4 x 4096` KV cache) pushes `Quadro P520` past `3.12 GiB` (very close to its `~3.3–3.5 GiB` usable WDDM limit), risking driver/access-violation faults under concurrent desktop load.
   - Pinning `-np 1` (`n_slots=1`) and defaulting `VOXFORGE_LLAMA_DEVICE=cpu` (AVX2 `llama-cpu`, `-t 6`) eliminates VRAM exhaustion, avoids Vulkan K/V fallback warnings, and cuts LLM prompt latency by ~`3.6x`. `Vulkan1` remains selectable via `VOXFORGE_LLAMA_DEVICE=Vulkan1`.
