import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const STORAGE_ROOT = path.resolve(process.cwd(), "storage");

export function resolveStoragePath(relativePath: string): string {
  const cleaned = relativePath.replace(/^[/\\]+/, "");
  const resolved = path.resolve(STORAGE_ROOT, cleaned);
  if (!resolved.startsWith(STORAGE_ROOT + path.sep) && resolved !== STORAGE_ROOT) {
    throw new Error("Invalid storage path traversal attempt");
  }
  return resolved;
}

export async function saveAudioArtifact(
  subdir: "tts" | "sfx" | "sts" | "isolator" | "dubbing" | "voices" | "uploads",
  extension: string,
  data: Buffer,
): Promise<{ relativePath: string; absolutePath: string }> {
  const safeExt = extension.replace(/[^a-zA-Z0-9]/g, "") || "wav";
  const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}.${safeExt}`;
  const relativePath = path.posix.join(subdir, fileName);
  const absolutePath = resolveStoragePath(relativePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, data);
  return { relativePath, absolutePath };
}

export async function readAudioArtifact(relativePath: string): Promise<Buffer> {
  const absolutePath = resolveStoragePath(relativePath);
  return fs.readFile(absolutePath);
}

export async function deleteAudioArtifact(relativePath: string): Promise<void> {
  try {
    const absolutePath = resolveStoragePath(relativePath);
    await fs.unlink(absolutePath);
  } catch {
    // Ignore missing file on cleanup
  }
}

/**
 * Generates a valid RIFF/WAV 16-bit mono PCM audio buffer with syllable-like
 * formant amplitude modulation so Demo Mode produces genuinely playable audio
 * with accurate duration and waveform energy.
 */
export function encodePcm16ToWav(
  pcmSamples: Int16Array,
  sampleRate = 16000,
): Buffer {
  const dataSize = pcmSamples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(1, 22); // NumChannels = 1
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buffer.writeUInt16LE(2, 32); // BlockAlign
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < pcmSamples.length; i++) {
    buffer.writeInt16LE(pcmSamples[i], 44 + i * 2);
  }
  return buffer;
}

export function synthesizeDemoSpeechPcm(
  text: string,
  options: {
    sampleRate?: number;
    baseFreqHz?: number;
    speed?: number;
    stability?: number;
  } = {},
): { pcm: Int16Array; durationMs: number; sampleRate: number } {
  const sampleRate = options.sampleRate ?? 16000;
  const speed = Math.max(0.5, Math.min(2.0, options.speed ?? 1.0));
  const baseFreq = options.baseFreqHz ?? 165;
  const stability = options.stability ?? 0.5;

  const words = text.trim().split(/\s+/).filter(Boolean);
  const wordCount = Math.max(1, words.length);
  const totalSeconds = Math.min(18, Math.max(0.9, (wordCount * 0.34) / speed));
  const totalSamples = Math.floor(totalSeconds * sampleRate);
  const pcm = new Int16Array(totalSamples);

  const pitchVariance = (1 - stability) * 28;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const wordPos = (t * speed) / 0.34;
    const wordIdx = Math.min(wordCount - 1, Math.floor(wordPos));
    const localPhase = wordPos - wordIdx;
    const wordSeed =
      (words[wordIdx]?.charCodeAt(0) ?? 65) +
      (words[wordIdx]?.length ?? 3) * 13;

    // Pause briefly at word boundaries and punctuation
    const isGap = localPhase > 0.84;
    const syllableEnv = isGap
      ? 0.04
      : Math.sin(Math.min(1, localPhase / 0.84) * Math.PI);

    const f0 =
      baseFreq +
      Math.sin(t * 4.5 + wordSeed) * (10 + pitchVariance) +
      ((wordSeed % 5) - 2) * 8;
    const f1 = 480 + ((wordSeed * 37) % 320);
    const f2 = 1350 + ((wordSeed * 53) % 600);

    const glottal =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(2 * Math.PI * f0 * 2 * t) +
      0.17 * Math.sin(2 * Math.PI * f1 * t) * 0.35 +
      0.08 * Math.sin(2 * Math.PI * f2 * t) * 0.25;

    const sample = Math.max(-0.95, Math.min(0.95, glottal * syllableEnv * 0.45));
    pcm[i] = Math.round(sample * 32767);
  }

  return {
    pcm,
    durationMs: Math.round(totalSeconds * 1000),
    sampleRate,
  };
}

export function synthesizeDemoSfxWav(
  prompt: string,
  durationSeconds = 2.0,
): { wav: Buffer; durationMs: number } {
  const sampleRate = 16000;
  const clamped = Math.max(0.5, Math.min(10, durationSeconds));
  const totalSamples = Math.floor(clamped * sampleRate);
  const pcm = new Int16Array(totalSamples);
  const lower = prompt.toLowerCase();
  const isPercussive =
    lower.includes("boom") ||
    lower.includes("hit") ||
    lower.includes("click") ||
    lower.includes("bell") ||
    lower.includes("chime");
  const isWind =
    lower.includes("wind") ||
    lower.includes("rain") ||
    lower.includes("ocean") ||
    lower.includes("whoosh");

  let noiseState = 12345;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const progress = i / totalSamples;
    noiseState = (noiseState * 1664525 + 1013904223) >>> 0;
    const white = (noiseState / 0xffffffff) * 2 - 1;

    let env = Math.sin(progress * Math.PI);
    let signal = 0;
    if (isPercussive) {
      env = Math.exp(-t * 4.5);
      signal =
        0.6 * Math.sin(2 * Math.PI * (220 * Math.exp(-t * 2) + 80) * t) +
        0.3 * Math.sin(2 * Math.PI * 660 * t) * Math.exp(-t * 7) +
        0.25 * white * Math.exp(-t * 10);
    } else if (isWind) {
      env = Math.sin(progress * Math.PI);
      signal =
        0.55 * white * (0.5 + 0.5 * Math.sin(t * 3.1)) +
        0.2 * Math.sin(2 * Math.PI * 190 * t);
    } else {
      const freq = 260 + 180 * Math.sin(progress * Math.PI * 2);
      signal =
        0.5 * Math.sin(2 * Math.PI * freq * t) +
        0.25 * Math.sin(2 * Math.PI * freq * 1.5 * t) +
        0.15 * white;
    }

    pcm[i] = Math.round(Math.max(-0.9, Math.min(0.9, signal * env * 0.55)) * 32767);
  }

  return {
    wav: encodePcm16ToWav(pcm, sampleRate),
    durationMs: Math.round(clamped * 1000),
  };
}
