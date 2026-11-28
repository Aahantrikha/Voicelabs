"""voxforge-orchestrator supervisor: Launches & monitors all self-hosted VoxForge inference microservices."""
from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

SERVICES_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = SERVICES_DIR.parent
PYTHON_EXE = SERVICES_DIR / ".venv" / "Scripts" / "python.exe"

SERVICE_SPECS = [
    ("voxforge-stt", "services.voxforge_stt.app:app", int(os.environ.get("VOXFORGE_STT_PORT", "8101"))),
    ("voxforge-tts", "services.voxforge_tts.app:app", int(os.environ.get("VOXFORGE_TTS_PORT", "8102"))),
    ("voxforge-llm", "services.voxforge_llm.app:app", int(os.environ.get("VOXFORGE_LLM_PORT", "8103"))),
    ("voxforge-voice", "services.voxforge_voice.app:app", int(os.environ.get("VOXFORGE_VOICE_PORT", "8104"))),
]


def load_env_file() -> dict[str, str]:
    env = os.environ.copy()
    env_file = PROJECT_ROOT / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in env and v:
                env[k] = v
    env["PYTHONPATH"] = str(PROJECT_ROOT)
    env["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
    return env


def main() -> None:
    import urllib.request
    import json

    env = load_env_file()
    procs: list[tuple[str, subprocess.Popen, int]] = []

    def cleanup(*_args) -> None:
        for name, p, _port in procs:
            if p.poll() is None:
                print(f"[orchestrator] stopping {name} (pid={p.pid})...")
                p.terminate()
        for _, p, _ in procs:
            try:
                p.wait(timeout=5)
            except Exception:
                p.kill()

    signal.signal(signal.SIGINT, cleanup)
    signal.signal(signal.SIGTERM, cleanup)

    try:
        for name, module_path, port in SERVICE_SPECS:
            cmd = [
                str(PYTHON_EXE),
                "-m",
                "uvicorn",
                module_path,
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--log-level",
                "warning",
            ]
            p = subprocess.Popen(cmd, cwd=str(PROJECT_ROOT), env=env)
            procs.append((name, p, port))
            print(f"[orchestrator] started {name} on 127.0.0.1:{port} (pid={p.pid})")

        # Wait until all services respond healthy on /health
        deadline = time.time() + 60
        pending = {name: port for name, _, port in procs}
        while pending and time.time() < deadline:
            for name, p, _ in procs:
                if p.poll() is not None and name in pending:
                    raise RuntimeError(f"Service {name} exited prematurely with code {p.returncode}")
            for name in list(pending.keys()):
                port = pending[name]
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1.5) as resp:
                        body = json.loads(resp.read().decode("utf-8"))
                        if body.get("ok"):
                            print(f"[orchestrator] {name} READY -> {body}")
                            del pending[name]
                except Exception:
                    pass
            if pending:
                time.sleep(0.5)

        if pending:
            raise RuntimeError(f"Timed out waiting for services: {list(pending.keys())}")

        print("[orchestrator] ALL 4 SELF-HOSTED INFERENCE SERVICES ONLINE.")
        while True:
            for name, p, _ in procs:
                if p.poll() is not None:
                    raise RuntimeError(f"{name} crashed with exit code {p.returncode}")
            time.sleep(2)
    finally:
        cleanup()


if __name__ == "__main__":
    main()
