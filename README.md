# VoxForge — Self-Hosted Voice AI Platform

VoxForge is a Next.js voice-agent prototype with a browser audio client and a set of local inference services for speech-to-text, text-to-speech, and language-model responses. The web app also includes agent, voice, analytics, telephony, and knowledge-tool screens.

## Architecture

- **Web application:** Next.js 15, TypeScript, Prisma, SQLite by default, and WebSocket routes.
- **Audio client:** browser AudioWorklet capture/playback with PCM16 streaming.
- **Local inference services:** four Python/FastAPI services for STT, TTS, LLM orchestration, and voice catalog/voice operations. Services bind to loopback and authenticate internal requests.
- **Default model stack in source:** faster-whisper for STT, Kokoro ONNX for TTS, and a local Qwen GGUF model served by llama.cpp for LLM responses.
- **Optional integrations:** telephony providers and webhook targets can contact external services. The self-hosted AI inference path and optional external integrations are separate.

The current README and source describe a self-hosted inference design. Older dated research reports in `research/` include earlier provider configurations and should be treated as historical snapshots where they conflict with current source.

## Important setup limitation

A clean Git checkout does **not** include the inference runtime needed by `npm run services:start`. The command expects a Windows Python environment at `services/.venv`, while the Python dependency lock/requirements file is not included. The repository also excludes model weights and runtime binaries from Git.

Before the four services can start, provision the Python environment and the required local assets, including:

- STT weights under `services/weights/stt/`.
- Kokoro model and voice files under `services/weights/tts/`.
- The configured Qwen GGUF file under `services/weights/llm/`.
- A compatible `llama-server.exe` under `services/bin/llama/` or `services/bin/llama-cpu/`.

The service code is configured to use offline model loading when `VOXFORGE_OFFLINE=1`; the required weights must already be present. This checkout does not provide a complete, pinned bootstrap procedure for these Python dependencies and model/runtime files, so the inference stack is not reproducible from the tracked files alone.

## Web app setup

Prerequisites: Node.js, npm, and Windows for the bundled `services:start` command.

1. Install Node dependencies and prepare the local SQLite database:

   ```bash
   npm install
   npx prisma generate
   npx prisma db push
   npm run db:seed
   ```

2. Copy `.env.example` to `.env`. Set unique local values for `SESSION_SECRET`, `VOXFORGE_INTERNAL_SECRET`, and `WEBHOOK_SIGNING_SECRET`. Telephony credentials are optional; keep real provider credentials in the untracked `.env` file.

3. After provisioning the Python environment and model/runtime assets above, start the local inference stack in one terminal:

   ```bash
   npm run services:start
   ```

4. Start the web app in another terminal:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Development commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

`npm run test:live` runs the live local-inference integration suite. It needs the pre-provisioned Windows Python environment and model/runtime assets. The test installs a guard against non-loopback `fetch` requests; tests and live services were not run for this documentation update.

## Data and security

Audio and conversation content is processed by the configured local inference services in the self-hosted path. Optional telephony and webhook integrations can send data to their configured external providers/targets. Review those configurations before handling sensitive recordings or deploying beyond a local machine.

The Python services use an internal shared token. Keep the session, internal-service, webhook, and optional provider credentials private. `.env`, `services/.venv/`, `services/weights/`, and `services/bin/` are excluded from Git.

## Further reading

- [Production readiness audit](research/PRODUCTION_READINESS_AUDIT.md) — dated audit snapshot.
- [Live voice agent verification](research/LIVE_VOICE_AGENT_VERIFICATION.md) — dated verification snapshot.
- [Network independence notes](research/model-development/NETWORK_INDEPENDENCE.md).
- [Migration checklist](research/MIGRATION_CHECKLIST.md).

Historical research reports may describe earlier external-provider behavior; use the current source and setup limitations above to understand the checked-out implementation.
