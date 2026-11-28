# VoxForge Large Language Model (`voxforge-llm`) Architecture

## 1. Model Selection & Commercial Licensing Verification

Because Voice Agents require low Time-to-First-Token (TTFT), structured function/tool calling, and clean Apache/permissive commercial rights:

| Model | Params & Q4_K_M Disk Size | Est. Memory (4K Context) | License | Tool Calling & Streaming | Compatibility on Local Machine (`Quadro P520 4GB + 31.3GB RAM`) | Verdict |
|---|---|---|---|---|---|---|
| **`Qwen/Qwen3-1.7B` (`unsloth/Qwen3-1.7B-GGUF` `Q4_K_M`)** | 1.7B (**1.03 GiB** file) | **~1.7–2.1 GB** | **Apache 2.0** | Native Qwen3 tool calling (`--jinja` in `llama.cpp`), SSE deltas, `<think>` suppression (`/no_think`) for low-latency speech | **Fits 100% inside 4 GB Quadro P520 Vulkan VRAM** + fast AVX2 CPU | **Selected Local Default** |
| **`Qwen/Qwen3-4B` (`Q4_K_M`)** | 4.0B (~2.5 GB file) | ~3.3–3.8 GB | **Apache 2.0** | Native tool calling + higher reasoning accuracy | Fits cleanly on `6–8 GB` GPUs or hybrid Vulkan/RAM offload on P520 | **Selected High-Accuracy Local Upgrade** |
| **`Qwen/Qwen2.5-1.5B-Instruct`** | 1.5B (~1.0 GB) | ~1.6 GB | **Apache 2.0** | ChatML tool calling | Fast everywhere | Backup lightweight model |
| **`Qwen/Qwen2.5-3B-Instruct`** | 3.0B (~2.0 GB) | ~2.7 GB | **Qwen Research License** | Restricted commercial terms vs Apache 2.0 | Runs on 4 GB | **Rejected (License)** |
| **`meta-llama/Llama-3.2-3B-Instruct`** | 3.2B (~2.0 GB) | ~2.8 GB | **Llama 3.2 Community License** | Function calling supported | Runs cleanly (`llama.cpp`), requires `"Built with Llama"` notice | Secondary fallback only |
| **`Qwen3-8B` / `Qwen3-32B`** | 8B / 32B (~5–20 GB) | ~8–24 GB VRAM | **Apache 2.0** | Best multi-hop tool + Hindi/Hinglish coherence | Exceeds 4 GB VRAM | **Dedicated Server (`vLLM` / `SGLang` L4/A10G/H100)** |

---

## 2. Inference Engine Choice: `llama.cpp` (`llama-server.exe`) vs. `vLLM`

- **Why `llama.cpp` (`ggml-org/llama.cpp`, MIT License) for Local Windows + Quadro P520:**
  - `vLLM` does **not** run natively on Windows WDDM nor on Pascal `sm_61` GPUs (requires Linux CUDA `sm_70+`).
  - Official `llama.cpp` Windows releases ship **Vulkan x64 (`llama-b12776-bin-win-vulkan-x64.zip`)**, utilizing `C:\Windows\System32\vulkan-1.dll` directly on the **NVIDIA Quadro P520** without MSVC compilation or CUDA Toolkit installation, and gracefully falling back to AVX2 CPU threads if needed.
  - Exposes an OpenAI-compatible HTTP SSE endpoint (`/v1/chat/completions`, `/health`) with `--jinja` chat template processing for native Qwen3 JSON `tool_calls`.
- **Latency Optimization (`/no_think` Switch):**
  - Qwen3 models generate an internal `<think>...</think>` reasoning block by default, which can add 500–2,000 ms to voice TTFT if unguarded.
  - `voxforge-llm` injects `enable_thinking: false` (via chat template kwargs / `/no_think` directive when needed) for conversational turns and strips any accidental `<think>...</think>` spans before streaming tokens to `voxforge-tts`!
- **Server-Tier Scaling:** On Linux GPU servers (`RTX 4090` / `L4` / `A100` / `H100`), `voxforge-llm` points to self-hosted **vLLM** (`Apache 2.0`) serving `Qwen3-8B-AWQ` or `Qwen3-30B-A3B` MoE for high-concurrency continuous batching (`100+` req/s).

---

## 3. Tool Calling & RAG Contract

- Open-format `tools` JSON Schema sent to `llama-server /v1/chat/completions` (`tool_choice: "auto"`).
- `voxforge-orchestrator` executes multi-hop tool loops (up to 3 hops) locally with `assistant.tool_calls` + `role: "tool"` history preservation, SSRF-protected internal webhooks, and browser `client_tool_call` WS frames.
- Context size configured at `4096–8192` tokens locally (protecting 4 GB VRAM budget), keeping Voice Agent prompts + top-4 RAG chunks compact (`<1,200` tokens total prompt).
