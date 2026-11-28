"""voxforge-stt: Self-hosted Speech-to-Text service (faster-whisper + streaming WS)."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import math
import os
import tempfile
import time
from pathlib import Path
from typing import Optional

from services.common import (
    WEIGHTS_DIR,
    apply_offline_env_flags,
    ensure_windows_runtime_dlls,
    require_internal_auth,
    require_ws_auth,
)

apply_offline_env_flags()
ensure_windows_runtime_dlls()

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from fastapi import Depends, FastAPI, File, Form, UploadFile, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from faster_whisper import WhisperModel  # noqa: E402

MODEL_NAME = os.environ.get("VOXFORGE_STT_MODEL", "base").strip() or "base"
DEVICE = os.environ.get("VOXFORGE_STT_DEVICE", "cpu").strip() or "cpu"
COMPUTE_TYPE = os.environ.get("VOXFORGE_STT_COMPUTE_TYPE", "int8").strip() or "int8"
CPU_THREADS = int(os.environ.get("VOXFORGE_CPU_THREADS", "6"))
STT_WEIGHTS_DIR = WEIGHTS_DIR / "stt"

_model: Optional[WhisperModel] = None


def get_model() -> WhisperModel:
    global _model
    if _model is None:
        offline = os.environ.get("HF_HUB_OFFLINE") == "1"
        _model = WhisperModel(
            MODEL_NAME,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            cpu_threads=CPU_THREADS,
            download_root=str(STT_WEIGHTS_DIR),
            local_files_only=offline,
        )
    return _model


def decode_audio_bytes_to_16k_f32(raw_bytes: bytes) -> tuple[np.ndarray, float]:
    """Decode WAV/FLAC via soundfile directly when possible (zero PyAV overhead), falling back cleanly."""
    try:
        data, sr = sf.read(io.BytesIO(raw_bytes), dtype="float32")
        if data.ndim > 1:
            data = data.mean(axis=1)
        dur_sec = float(len(data) / max(1, sr))
        if sr != 16000 and len(data) > 0:
            n_out = max(1, int(len(data) * 16000 / sr))
            data = np.interp(
                np.linspace(0, len(data) - 1, n_out),
                np.arange(len(data)),
                data,
            ).astype(np.float32)
        return data.astype(np.float32), dur_sec
    except Exception:
        # Let faster-whisper / PyAV decode compressed uploads (mp3/ogg/webm/m4a)
        with tempfile.NamedTemporaryFile(suffix=".audio", delete=False) as tmp:
            tmp.write(raw_bytes)
            tmp_path = tmp.name
        try:
            from faster_whisper.audio import decode_audio

            audio_np = decode_audio(tmp_path, sampling_rate=16000)
            dur_sec = float(len(audio_np) / 16000.0)
            return audio_np.astype(np.float32), dur_sec
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def pcm16_bytes_to_f32(pcm_bytes: bytes, sample_rate: int = 16000) -> np.ndarray:
    even_len = len(pcm_bytes) - (len(pcm_bytes) % 2)
    if even_len <= 0:
        return np.zeros((0,), dtype=np.float32)
    samples = np.frombuffer(pcm_bytes[:even_len], dtype=np.int16).astype(np.float32) / 32768.0
    if sample_rate != 16000 and len(samples) > 0:
        n_out = max(1, int(len(samples) * 16000 / sample_rate))
        samples = np.interp(
            np.linspace(0, len(samples) - 1, n_out),
            np.arange(len(samples)),
            samples,
        ).astype(np.float32)
    return samples


def _slaney_mel_fb(sr: int = 16000, n_fft: int = 512, n_mels: int = 80) -> np.ndarray:
    f_sp = 200.0 / 3.0
    min_log_hz = 1000.0
    min_log_mel = min_log_hz / f_sp
    logstep = math.log(6.4) / 27.0

    def hz2mel(f):
        if isinstance(f, np.ndarray):
            out = f / f_sp
            m = f >= min_log_hz
            out[m] = min_log_mel + np.log(f[m] / min_log_hz) / logstep
            return out
        return min_log_mel + math.log(f / min_log_hz) / logstep if f >= min_log_hz else f / f_sp

    def mel2hz(m):
        out = m * f_sp
        mask = m >= min_log_mel
        out[mask] = min_log_hz * np.exp(logstep * (m[mask] - min_log_mel))
        return out

    fftfreqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    mels = np.linspace(hz2mel(0.0), hz2mel(8000.0), n_mels + 2)
    mel_f = mel2hz(mels)
    fdiff = np.diff(mel_f)
    ramps = mel_f[:, None] - fftfreqs[None, :]
    weights = np.zeros((n_mels, len(fftfreqs)), dtype=np.float32)
    for i in range(n_mels):
        weights[i] = np.maximum(0.0, np.minimum(-ramps[i] / fdiff[i], ramps[i + 2] / fdiff[i + 1]))
    weights *= (2.0 / (mel_f[2 : n_mels + 2] - mel_f[:n_mels]))[:, None]
    return weights


_INDIC_HI_SESS = None
_INDIC_HI_VOCAB: list[str] = []
_INDIC_MEL_FB = _slaney_mel_fb()
_INDIC_HANN = np.hanning(401)[:-1].astype(np.float32)


def get_indic_hi_model():
    global _INDIC_HI_SESS, _INDIC_HI_VOCAB
    if _INDIC_HI_SESS is not None:
        return _INDIC_HI_SESS, _INDIC_HI_VOCAB
    try:
        import onnxruntime as ort
        from huggingface_hub import hf_hub_download

        m_path = hf_hub_download("sulabhkatiyar/indicconformer-120m-onnx", "hi/model.onnx", local_files_only=True)
        v_path = hf_hub_download("sulabhkatiyar/indicconformer-120m-onnx", "hi/vocab.json", local_files_only=True)
        _INDIC_HI_VOCAB = json.loads(Path(v_path).read_text(encoding="utf-8"))
        so = ort.SessionOptions()
        so.intra_op_num_threads = CPU_THREADS
        _INDIC_HI_SESS = ort.InferenceSession(m_path, sess_options=so, providers=["CPUExecutionProvider"])
        return _INDIC_HI_SESS, _INDIC_HI_VOCAB
    except Exception:
        return None, []


def run_indic_hi(audio_f32: np.ndarray) -> Optional[dict]:
    sess, vocab = get_indic_hi_model()
    if sess is None or not vocab:
        return None
    t0 = time.perf_counter()
    pre = np.concatenate([audio_f32[:1], audio_f32[1:] - 0.97 * audio_f32[:-1]]).astype(np.float32)
    padded = np.pad(pre, (256, 256), mode="reflect")
    frames = []
    for off in range(0, len(padded) - 512 + 1, 160):
        seg = padded[off : off + 512]
        wseg = np.zeros(512, dtype=np.float32)
        wseg[56:456] = seg[56:456] * _INDIC_HANN
        frames.append(np.abs(np.fft.rfft(wseg)) ** 2)
    if not frames:
        return None
    mel = _INDIC_MEL_FB @ np.stack(frames, axis=1)
    log_mel = np.log(mel + 2.0 ** -24).astype(np.float32)
    log_mel = ((log_mel - log_mel.mean(axis=1, keepdims=True)) / (log_mel.std(axis=1, ddof=1, keepdims=True) + 1e-5)).astype(np.float32)
    feat = log_mel[None, :, :]
    logits = sess.run(None, {"audio_signal": feat, "length": np.array([feat.shape[2]], dtype=np.int64)})[0]
    ids = np.argmax(logits[0], axis=-1)
    blank_id = len(vocab)
    tokens, prev = [], blank_id
    for idx in ids:
        if idx != blank_id and idx != prev:
            tokens.append(vocab[idx])
        prev = int(idx)
    text = "".join(tokens).replace("\u2581", " ").strip()
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "text": text,
        "language_code": "hi",
        "words": [{"text": w, "start": 0.0, "end": 0.0, "type": "word"} for w in text.split()],
        "duration_ms": int((len(audio_f32) / 16000.0) * 1000),
        "inference_ms": elapsed_ms,
        "model_id": "indicconformer-120m-onnx-hi",
    }


def run_transcribe_np(
    audio_f32: np.ndarray,
    language_code: Optional[str] = None,
    beam_size: int = 1,
    word_timestamps: bool = True,
) -> dict:
    if len(audio_f32) < 800:
        return {
            "text": "",
            "language_code": language_code or "en",
            "words": [],
            "duration_ms": int((len(audio_f32) / 16000.0) * 1000),
            "inference_ms": 0,
            "model_id": f"faster-whisper-{MODEL_NAME}",
        }

    if language_code and language_code.lower().startswith("hi"):
        hi_res = run_indic_hi(audio_f32)
        if hi_res is not None:
            return hi_res

    t0 = time.perf_counter()
    model = get_model()
    segments, info = model.transcribe(
        audio_f32,
        language=language_code or None,
        beam_size=beam_size,
        best_of=1,
        condition_on_previous_text=False,
        vad_filter=len(audio_f32) >= 16000,
        word_timestamps=word_timestamps,
    )
    texts = []
    words = []
    for seg in segments:
        seg_text = seg.text.strip()
        if seg_text:
            texts.append(seg_text)
        if getattr(seg, "words", None):
            for w in seg.words:
                words.append(
                    {
                        "text": w.word,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                        "type": "word",
                    }
                )
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    full_text = " ".join(texts).strip()
    return {
        "text": full_text,
        "language_code": getattr(info, "language", None) or language_code or "en",
        "words": words,
        "duration_ms": int((len(audio_f32) / 16000.0) * 1000),
        "inference_ms": elapsed_ms,
        "model_id": f"faster-whisper-{MODEL_NAME}",
    }


app = FastAPI(title="voxforge-stt", version="1.0.0")


@app.on_event("startup")
async def warmup() -> None:
    await asyncio.to_thread(get_model)


@app.get("/health")
async def health() -> dict:
    return {
        "ok": True,
        "service": "voxforge-stt",
        "model": f"faster-whisper-{MODEL_NAME}",
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
        "loaded": _model is not None,
        "offline": os.environ.get("HF_HUB_OFFLINE") == "1",
    }


@app.post("/v1/stt", dependencies=[Depends(require_internal_auth)])
async def transcribe_file(
    file: UploadFile = File(...),
    language_code: Optional[str] = Form(default=None),
    beam_size: int = Form(default=1),
) -> JSONResponse:
    raw = await file.read()
    if not raw:
        return JSONResponse({"error": "Empty audio payload"}, status_code=400)
    audio_f32, _ = await asyncio.to_thread(decode_audio_bytes_to_16k_f32, raw)
    result = await asyncio.to_thread(
        run_transcribe_np,
        audio_f32,
        language_code.strip() if language_code else None,
        max(1, min(5, beam_size)),
        True,
    )
    return JSONResponse(result)


@app.websocket("/ws/stt")
async def ws_stt(websocket: WebSocket) -> None:
    if not await require_ws_auth(websocket):
        return
    await websocket.accept()
    lang_param = websocket.query_params.get("language_code") or None
    await websocket.send_json(
        {
            "message_type": "session_started",
            "session_id": f"vf_stt_{int(time.time() * 1000)}",
            "model_id": f"faster-whisper-{MODEL_NAME}",
        }
    )

    chunks: list[bytes] = []
    last_partial_bytes = 0

    try:
        while True:
            msg = await websocket.receive_json()
            if msg.get("message_type") != "input_audio_chunk":
                continue
            b64 = msg.get("audio_base_64") or ""
            sample_rate = int(msg.get("sample_rate") or 16000)
            commit = bool(msg.get("commit"))
            if msg.get("language_code"):
                lang_param = str(msg["language_code"])

            if b64:
                chunks.append(base64.b64decode(b64))

            total_bytes = sum(len(c) for c in chunks)

            # Emit incremental partial transcript every ~1.25s of buffered audio
            if not commit and total_bytes - last_partial_bytes >= 40000:
                last_partial_bytes = total_bytes
                pcm = b"".join(chunks)
                f32 = pcm16_bytes_to_f32(pcm, sample_rate)
                res = await asyncio.to_thread(run_transcribe_np, f32, lang_param, 1, False)
                if res["text"]:
                    await websocket.send_json(
                        {
                            "message_type": "partial_transcript",
                            "text": res["text"],
                            "language_code": res["language_code"],
                        }
                    )

            if commit:
                if chunks:
                    pcm = b"".join(chunks)
                    chunks.clear()
                    last_partial_bytes = 0
                    f32 = pcm16_bytes_to_f32(pcm, sample_rate)
                    res = await asyncio.to_thread(run_transcribe_np, f32, lang_param, 2, True)
                    await websocket.send_json(
                        {
                            "message_type": "committed_transcript_with_timestamps",
                            "text": res["text"],
                            "language_code": res["language_code"],
                            "words": res["words"],
                            "inference_ms": res["inference_ms"],
                            "duration_ms": res["duration_ms"],
                            "model_id": res["model_id"],
                        }
                    )
                else:
                    await websocket.send_json(
                        {
                            "message_type": "committed_transcript_with_timestamps",
                            "text": "",
                            "language_code": lang_param or "en",
                            "words": [],
                            "inference_ms": 0,
                            "duration_ms": 0,
                        }
                    )
    except WebSocketDisconnect:
        pass
