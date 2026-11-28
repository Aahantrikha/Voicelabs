"""voxforge-llm: Self-hosted LLM inference service managing local llama.cpp (Vulkan/CPU) with Qwen3 tool calling & SSE streaming."""
from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any, AsyncGenerator, Optional

from services.common import (
    BIN_DIR,
    WEIGHTS_DIR,
    apply_offline_env_flags,
    ensure_windows_runtime_dlls,
    require_internal_auth,
)

apply_offline_env_flags()
ensure_windows_runtime_dlls()

import httpx  # noqa: E402
from fastapi import Depends, FastAPI, HTTPException, Request  # noqa: E402
from fastapi.responses import JSONResponse, StreamingResponse  # noqa: E402

LLM_WEIGHTS_PATH = Path(
    os.environ.get(
        "VOXFORGE_LLM_MODEL_PATH",
        str(WEIGHTS_DIR / "llm" / "Qwen3-1.7B-Q4_K_M.gguf"),
    )
)
VULKAN_BIN = BIN_DIR / "llama" / "llama-server.exe"
CPU_BIN = BIN_DIR / "llama-cpu" / "llama-server.exe"
LLAMA_PORT = int(os.environ.get("VOXFORGE_LLAMA_BACKEND_PORT", "8113"))
LLAMA_DEVICE = os.environ.get("VOXFORGE_LLAMA_DEVICE", "cpu").strip()
CTX_SIZE = int(os.environ.get("VOXFORGE_LLM_CTX", "4096"))
N_GPU_LAYERS = os.environ.get("VOXFORGE_LLM_NGL", "99")
N_PARALLEL = os.environ.get("VOXFORGE_LLM_PARALLEL", "1")
LLAMA_LOG_PATH = Path(os.environ.get("VOXFORGE_LLAMA_LOG", str(Path(__file__).resolve().parent.parent / "logs" / "llama-server.log")))

_llama_proc: Optional[subprocess.Popen] = None
_active_backend_name = "stopped"
_http_client: Optional[httpx.AsyncClient] = None


def strip_think_tags(text: str) -> str:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"</?think>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


async def wait_llama_ready(url: str, proc: subprocess.Popen, timeout_sec: float = 40.0) -> bool:
    deadline = asyncio.get_event_loop().time() + timeout_sec
    async with httpx.AsyncClient(timeout=2.0) as client:
        while asyncio.get_event_loop().time() < deadline:
            if proc.poll() is not None:
                return False
            try:
                r = await client.get(f"{url}/health")
                if r.status_code == 200 and r.json().get("status") == "ok":
                    return True
            except Exception:
                pass
            await asyncio.sleep(0.35)
    return False


async def start_llama_backend() -> None:
    global _llama_proc, _active_backend_name, _http_client
    if _http_client is None:
        _http_client = httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=5.0))

    if not LLM_WEIGHTS_PATH.exists():
        raise RuntimeError(f"Missing local GGUF weights: {LLM_WEIGHTS_PATH}")

    candidates: list[tuple[str, Path, list[str]]] = []
    if VULKAN_BIN.exists() and LLAMA_DEVICE.lower() != "cpu":
        candidates.append(
            (
                f"llama.cpp ({LLAMA_DEVICE})",
                VULKAN_BIN,
                ["--device", LLAMA_DEVICE, "-ngl", N_GPU_LAYERS],
            )
        )
    if CPU_BIN.exists():
        candidates.append(("llama.cpp (CPU AVX2)", CPU_BIN, ["-ngl", "0", "-t", "6"]))

    base_url = f"http://127.0.0.1:{LLAMA_PORT}"
    LLAMA_LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    for label, binary, extra_args in candidates:
        cmd = [
            str(binary),
            "-m",
            str(LLM_WEIGHTS_PATH),
            "--host",
            "127.0.0.1",
            "--port",
            str(LLAMA_PORT),
            "-c",
            str(CTX_SIZE),
            "-np",
            str(N_PARALLEL),
            "--jinja",
            *extra_args,
        ]
        env = os.environ.copy()
        scripts_dir = str((Path(__file__).resolve().parent.parent / ".venv" / "Scripts"))
        env["PATH"] = f"{binary.parent};{scripts_dir};{env.get('PATH', '')}"
        log_fh = open(LLAMA_LOG_PATH, "w", encoding="utf-8", errors="replace")
        proc = subprocess.Popen(
            cmd,
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            env=env,
        )
        ok = await wait_llama_ready(base_url, proc)
        if ok:
            _llama_proc = proc
            _active_backend_name = label
            return
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except Exception:
            proc.kill()

    raise RuntimeError("Failed to boot local llama-server backend (Vulkan and CPU failed)")


async def stop_llama_backend() -> None:
    global _llama_proc, _http_client
    if _llama_proc and _llama_proc.poll() is None:
        _llama_proc.terminate()
        try:
            _llama_proc.wait(timeout=5)
        except Exception:
            _llama_proc.kill()
    _llama_proc = None
    if _http_client:
        await _http_client.aclose()
        _http_client = None


def prepare_payload(raw_body: dict[str, Any]) -> dict[str, Any]:
    body = dict(raw_body)
    body.setdefault("model", "qwen3-1.7b-q4_k_m")
    body.setdefault("temperature", 0.4)
    body.setdefault("max_tokens", 512)
    # Disable Qwen3 chain-of-thought thinking block by default for crisp low-latency speech turns
    body.setdefault("chat_template_kwargs", {"enable_thinking": False})
    return body


app = FastAPI(title="voxforge-llm", version="1.0.0")


@app.on_event("startup")
async def startup() -> None:
    await start_llama_backend()


@app.on_event("shutdown")
async def shutdown() -> None:
    await stop_llama_backend()


@app.get("/health")
async def health() -> dict:
    backend_ok = False
    if _llama_proc and _llama_proc.poll() is None and _http_client:
        try:
            r = await _http_client.get(f"http://127.0.0.1:{LLAMA_PORT}/health")
            backend_ok = r.status_code == 200 and r.json().get("status") == "ok"
        except Exception:
            backend_ok = False
    return {
        "ok": backend_ok,
        "service": "voxforge-llm",
        "model": LLM_WEIGHTS_PATH.name,
        "backend": _active_backend_name,
        "ctx_size": CTX_SIZE,
    }


@app.get("/v1/models", dependencies=[Depends(require_internal_auth)])
async def list_models() -> dict:
    return {
        "object": "list",
        "data": [
            {
                "id": "qwen3-1.7b-q4_k_m",
                "object": "model",
                "owned_by": "voxforge-self-hosted",
                "backend": _active_backend_name,
            }
        ],
    }


@app.post("/v1/chat/completions", dependencies=[Depends(require_internal_auth)])
async def chat_completions(request: Request):
    if not _http_client or not _llama_proc or _llama_proc.poll() is not None:
        raise HTTPException(status_code=503, detail="Local llama-server backend not running")

    raw_body = await request.json()
    payload = prepare_payload(raw_body)
    stream = bool(payload.get("stream", False))
    backend_url = f"http://127.0.0.1:{LLAMA_PORT}/v1/chat/completions"

    if not stream:
        r = await _http_client.post(backend_url, json=payload)
        if r.status_code != 200:
            return JSONResponse(
                {"error": f"llama-server error ({r.status_code}): {r.text[:300]}"},
                status_code=r.status_code,
            )
        data = r.json()
        for choice in data.get("choices", []):
            msg = choice.get("message") or {}
            if isinstance(msg.get("content"), str):
                msg["content"] = strip_think_tags(msg["content"])
        return JSONResponse(data)

    async def sse_stream() -> AsyncGenerator[bytes, None]:
        in_think = False
        async with _http_client.stream("POST", backend_url, json=payload) as resp:
            if resp.status_code != 200:
                err_txt = await resp.aread()
                yield f"data: {json.dumps({'error': err_txt.decode('utf-8', 'ignore')})}\n\n".encode()
                return
            async for line in resp.aiter_lines():
                trimmed = line.strip()
                if not trimmed:
                    continue
                if trimmed == "data: [DONE]":
                    yield b"data: [DONE]\n\n"
                    break
                if not trimmed.startswith("data:"):
                    continue
                raw_json = trimmed[5:].strip()
                try:
                    chunk = json.loads(raw_json)
                    for ch in chunk.get("choices", []):
                        delta = ch.get("delta") or {}
                        content = delta.get("content")
                        if isinstance(content, str):
                            if "<think>" in content:
                                in_think = True
                                content = content.split("<think>")[0]
                            if "</think>" in content:
                                in_think = False
                                content = content.split("</think>")[-1]
                            elif in_think:
                                content = ""
                            delta["content"] = content
                    yield f"data: {json.dumps(chunk)}\n\n".encode("utf-8")
                except Exception:
                    yield f"{trimmed}\n\n".encode("utf-8")

    return StreamingResponse(sse_stream(), media_type="text/event-stream")
