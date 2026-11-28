"""Shared helpers for VoxForge self-hosted inference services."""
from __future__ import annotations

import ctypes
import hmac
import os
import secrets
from pathlib import Path
from typing import Optional
from fastapi import Header, HTTPException, Request, WebSocket


SERVICES_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SERVICES_DIR.parent
WEIGHTS_DIR = SERVICES_DIR / "weights"
BIN_DIR = SERVICES_DIR / "bin"


def ensure_windows_runtime_dlls() -> None:
    """
    Preload bundled Visual C++ runtime DLLs from services/.venv/Scripts so
    onnxruntime, torch, and ctranslate2 work cleanly on Windows hosts without
    requiring global VC++ Redistributable installation.
    """
    if os.name != "nt":
        return
    scripts_dir = SERVICES_DIR / ".venv" / "Scripts"
    if not scripts_dir.exists():
        return
    os.add_dll_directory(str(scripts_dir))
    os.environ["PATH"] = f"{scripts_dir};{os.environ.get('PATH', '')}"
    for dll_name in ("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll"):
        dll_path = scripts_dir / dll_name
        if dll_path.exists():
            try:
                ctypes.WinDLL(str(dll_path))
            except OSError:
                pass


def get_internal_secret() -> str:
    env_secret = os.environ.get("VOXFORGE_INTERNAL_SECRET", "").strip()
    if env_secret:
        return env_secret
    # Deterministic dev fallback derived from SESSION_SECRET if unset in dev
    session_secret = os.environ.get("SESSION_SECRET", "").strip()
    if session_secret:
        return f"vf_int_{session_secret[:24]}"
    return "vf_local_internal_dev_secret_change_in_prod"


def verify_service_token_value(token: Optional[str]) -> bool:
    if not token:
        return False
    expected = get_internal_secret()
    return hmac.compare_digest(token.strip(), expected)


async def require_internal_auth(
    request: Request,
    x_voxforge_service_token: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
) -> None:
    # Restrict direct service traffic to loopback or explicit internal token
    bearer = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
    token = (x_voxforge_service_token or "").strip() or bearer
    if not verify_service_token_value(token):
        raise HTTPException(
            status_code=401,
            detail="Unauthorized internal VoxForge service request (invalid or missing x-voxforge-service-token).",
        )


async def require_ws_auth(websocket: WebSocket) -> bool:
    token = (
        websocket.headers.get("x-voxforge-service-token")
        or websocket.query_params.get("token")
        or ""
    )
    if not verify_service_token_value(token):
        await websocket.close(code=1008, reason="Unauthorized internal service token")
        return False
    return True


def apply_offline_env_flags() -> None:
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    if os.environ.get("VOXFORGE_OFFLINE", "").strip() in ("1", "true", "yes"):
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
