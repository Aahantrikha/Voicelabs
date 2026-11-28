"""voxforge-tts: Self-hosted neural Text-to-Speech microservice (Kokoro-82M FP32 + PCM streaming)."""
from __future__ import annotations

import asyncio
import json
import os
import re
import time
import wave
import io
from pathlib import Path
from typing import AsyncGenerator, Optional, Union

from services.common import (
    WEIGHTS_DIR,
    apply_offline_env_flags,
    ensure_windows_runtime_dlls,
    require_internal_auth,
)

apply_offline_env_flags()
ensure_windows_runtime_dlls()

import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402
from fastapi import Depends, FastAPI  # noqa: E402
from fastapi.responses import JSONResponse, Response, StreamingResponse  # noqa: E402
from kokoro_onnx import Kokoro  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

TTS_WEIGHTS_DIR = WEIGHTS_DIR / "tts"
CUSTOM_VOICE_DIR = WEIGHTS_DIR / "voices"
CUSTOM_VOICE_DIR.mkdir(parents=True, exist_ok=True)
ONNX_MODEL_PATH = Path(
    os.environ.get("VOXFORGE_TTS_ONNX", str(TTS_WEIGHTS_DIR / "kokoro-v1.0.onnx"))
)
VOICES_BIN_PATH = Path(
    os.environ.get("VOXFORGE_TTS_VOICES", str(TTS_WEIGHTS_DIR / "voices-v1.0.bin"))
)
CPU_THREADS = int(os.environ.get("VOXFORGE_CPU_THREADS", "6"))

VOICE_ALIAS_MAP: dict[str, tuple[str, str]] = {
    "voice_anika_in": ("af_heart", "en-us"),
    "voice_raju_in": ("am_michael", "en-us"),
    "voice_kavya_in": ("hf_alpha", "hi"),
    "voice_george_uk": ("bm_george", "en-gb"),
    "voice_sarah_us": ("af_bella", "en-us"),
    "voice_arjun_hi": ("hm_omega", "hi"),
}

_kokoro: Optional[Kokoro] = None
_synth_lock = asyncio.Lock()


def get_kokoro() -> Kokoro:
    global _kokoro
    if _kokoro is None:
        k = Kokoro(str(ONNX_MODEL_PATH), str(VOICES_BIN_PATH))
        so = ort.SessionOptions()
        so.intra_op_num_threads = CPU_THREADS
        so.inter_op_num_threads = 1
        k.sess = ort.InferenceSession(
            str(ONNX_MODEL_PATH),
            sess_options=so,
            providers=["CPUExecutionProvider"],
        )
        # Warmup once on startup so first live user turn has low latency
        k.create("Ready.", voice="af_heart", speed=1.0, lang="en-us")
        _kokoro = k
    return _kokoro


def normalize_text_for_speech(text: str) -> str:
    clean = re.sub(r"[*_`#>-]{1,3}", " ", text)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean


def split_sentences(text: str) -> list[str]:
    clean = normalize_text_for_speech(text)
    if not clean:
        return []
    raw_sentences = [p.strip() for p in re.split(r"(?<=[.!?;])\s+", clean) if p.strip()]
    chunks: list[str] = []
    for sent in raw_sentences:
        # Sub-split long multi-clause sentences for lower Time-To-First-Audio while keeping >=6 words per clause
        clauses = [c.strip() for c in re.split(r"(?<=[,:\u2014])\s+", sent) if c.strip()]
        buf = ""
        for clause in clauses:
            candidate = f"{buf} {clause}".strip() if buf else clause
            if len(candidate.split()) >= 6:
                chunks.append(candidate)
                buf = ""
            else:
                buf = candidate
        if buf:
            if chunks:
                chunks[-1] = f"{chunks[-1]} {buf}".strip()
            else:
                chunks.append(buf)
    return chunks if chunks else [clean]


def resolve_voice_and_lang(
    voice_id: str,
    requested_lang: Optional[str],
    text: str,
) -> tuple[Union[str, np.ndarray], str, str]:
    k = get_kokoro()
    available = set(k.get_voices())

    # 1. Check blended/custom numpy speaker style vector in WEIGHTS_DIR/voices/
    custom_vec = CUSTOM_VOICE_DIR / f"{voice_id}.npy"
    custom_meta = CUSTOM_VOICE_DIR / f"{voice_id}.json"
    if custom_vec.exists():
        vec = np.load(str(custom_vec)).astype(np.float32)
        lang = requested_lang or "en-us"
        if custom_meta.exists():
            meta = json.loads(custom_meta.read_text(encoding="utf-8"))
            lang = requested_lang or meta.get("kokoro_lang", "en-us")
        return vec, map_lang_code(lang, text), voice_id

    # 2. Direct Kokoro preset match or VoxForge seeded alias
    preset, default_lang = VOICE_ALIAS_MAP.get(voice_id, (voice_id, "en-us"))
    if preset not in available:
        preset = "af_heart" if "af_heart" in available else next(iter(available))

    # Automatically switch to Devanagari Hindi phonemizer if text has Devanagari script
    has_devanagari = bool(re.search(r"[\u0900-\u097F]", text))
    lang_hint = requested_lang or ("hi" if has_devanagari else default_lang)
    return preset, map_lang_code(lang_hint, text), preset


def map_lang_code(lang: Optional[str], text: str = "") -> str:
    if not lang:
        return "hi" if re.search(r"[\u0900-\u097F]", text) else "en-us"
    low = lang.lower().strip()
    if low in ("hi", "hi-in", "hindi"):
        return "hi"
    if low in ("en-gb", "en_gb", "uk"):
        return "en-gb"
    if low in ("en", "en-us", "en_us", "en-in", "en_in"):
        return "en-us"
    return "en-us"


def f32_24k_to_pcm16_bytes(samples: np.ndarray, target_sr: int = 16000) -> bytes:
    if len(samples) == 0:
        return b""
    if target_sr != 24000:
        n_out = max(1, int(len(samples) * target_sr / 24000))
        samples = np.interp(
            np.linspace(0, len(samples) - 1, n_out),
            np.arange(len(samples)),
            samples,
        )
    clipped = np.clip(samples, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype("<i2")
    return pcm16.tobytes()


def encode_wav_bytes(pcm_bytes: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000)
    voice_id: str = "voice_anika_in"
    language_code: Optional[str] = None
    speed: float = Field(default=1.0, ge=0.7, le=1.3)
    output_format: str = "pcm_16000"


app = FastAPI(title="voxforge-tts", version="1.0.0")


@app.on_event("startup")
async def warmup() -> None:
    await asyncio.to_thread(get_kokoro)


@app.get("/health")
async def health() -> dict:
    return {
        "ok": True,
        "service": "voxforge-tts",
        "model": "kokoro-82m-onnx-fp32",
        "loaded": _kokoro is not None,
        "onnx_exists": ONNX_MODEL_PATH.exists(),
        "voices_exists": VOICES_BIN_PATH.exists(),
    }


@app.post("/v1/tts", dependencies=[Depends(require_internal_auth)])
async def synthesize_batch(req: SynthesizeRequest) -> Response:
    k = get_kokoro()
    clean_text = normalize_text_for_speech(req.text)
    if not clean_text:
        return JSONResponse({"error": "Empty text after normalization"}, status_code=400)

    voice_arg, kokoro_lang, resolved_voice_name = resolve_voice_and_lang(
        req.voice_id, req.language_code, clean_text
    )
    t0 = time.perf_counter()
    async with _synth_lock:
        samples, sr = await asyncio.to_thread(
            k.create, clean_text, voice_arg, req.speed, kokoro_lang
        )
    synth_ms = int((time.perf_counter() - t0) * 1000)
    target_sr = 24000 if req.output_format == "pcm_24000" else 16000
    pcm_bytes = f32_24k_to_pcm16_bytes(samples, target_sr=target_sr)
    duration_ms = int((len(pcm_bytes) / 2 / target_sr) * 1000)

    if req.output_format.startswith("pcm_"):
        payload = pcm_bytes
        media_type = "audio/pcm"
        ext = "pcm"
    else:
        payload = encode_wav_bytes(pcm_bytes, target_sr)
        media_type = "audio/wav"
        ext = "wav"

    return Response(
        content=payload,
        media_type=media_type,
        headers={
            "X-VoxForge-Model": "kokoro-82m-fp32",
            "X-VoxForge-Voice": resolved_voice_name,
            "X-VoxForge-Ext": ext,
            "X-Duration-Ms": str(duration_ms),
            "X-Synth-Ms": str(synth_ms),
        },
    )


@app.post("/v1/tts/stream", dependencies=[Depends(require_internal_auth)])
async def synthesize_stream(req: SynthesizeRequest) -> StreamingResponse:
    k = get_kokoro()
    sentences = split_sentences(req.text)
    voice_arg, kokoro_lang, resolved_voice_name = resolve_voice_and_lang(
        req.voice_id, req.language_code, req.text
    )

    async def pcm_generator() -> AsyncGenerator[bytes, None]:
        for sentence in sentences:
            async with _synth_lock:
                samples, _ = await asyncio.to_thread(
                    k.create, sentence, voice_arg, req.speed, kokoro_lang
                )
            pcm_bytes = f32_24k_to_pcm16_bytes(samples, target_sr=16000)
            # Chunk into 8000-byte (250ms @ 16kHz PCM16) frames for snappy barge-in
            for off in range(0, len(pcm_bytes), 8000):
                yield pcm_bytes[off : off + 8000]

    return StreamingResponse(
        pcm_generator(),
        media_type="application/octet-stream",
        headers={
            "X-VoxForge-Model": "kokoro-82m-fp32",
            "X-VoxForge-Voice": resolved_voice_name,
            "X-Sample-Rate": "16000",
        },
    )
