import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "VoxForge — Independent Self-Hosted Voice AI Platform",
  description:
    "Self-hosted open-weight Voice AI platform with Speech Studio (Kokoro-82M), Conversational Voice Agents (Qwen3 + faster-whisper), Knowledge Base RAG, Guardrails, Telephony, and Audio Lab.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
