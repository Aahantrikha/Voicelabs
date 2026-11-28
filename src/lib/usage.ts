import { prisma } from "./prisma";

export async function recordUsage(params: {
  workspaceId: string;
  category:
    | "tts_chars"
    | "stt_seconds"
    | "agent_minutes"
    | "llm_tokens"
    | "audio_lab_ops";
  units: number;
  provider: string;
  isDemo: boolean;
  resourceId?: string;
}): Promise<void> {
  if (params.units <= 0) return;
  try {
    await prisma.usageRecord.create({
      data: {
        workspaceId: params.workspaceId,
        category: params.category,
        units: Math.round(params.units),
        provider: params.provider,
        isDemo: params.isDemo,
        resourceId: params.resourceId,
      },
    });
  } catch {
    // Non-fatal metering error
  }
}
