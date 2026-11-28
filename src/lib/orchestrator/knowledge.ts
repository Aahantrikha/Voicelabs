const STOP_WORDS = new Set([
  "the", "is", "at", "which", "on", "and", "a", "an", "to", "for", "of",
  "in", "it", "you", "that", "this", "with", "be", "are", "as", "or", "by",
  "from", "can", "will", "how", "what", "when", "where", "who", "do", "does",
]);

export function tokenizeKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\u0900-\u097f\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w)),
    ),
  );
}

export function chunkDocumentText(
  text: string,
  maxChunkChars = 500,
): Array<{ chunkIndex: number; content: string; keywords: string[]; tokenEstimate: number }> {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    if (para.length > maxChunkChars) {
      if (current) {
        chunks.push(current.trim());
        current = "";
      }
      const sentences = para.split(/(?<=[.!?])\s+/);
      let buf = "";
      for (const s of sentences) {
        if ((buf + " " + s).trim().length > maxChunkChars && buf) {
          chunks.push(buf.trim());
          buf = s;
        } else {
          buf = (buf + " " + s).trim();
        }
      }
      if (buf) chunks.push(buf);
    } else if ((current + "\n\n" + para).trim().length > maxChunkChars && current) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current) chunks.push(current.trim());

  if (chunks.length === 0 && text.trim()) {
    chunks.push(text.trim().slice(0, maxChunkChars));
  }

  return chunks.map((content, idx) => ({
    chunkIndex: idx,
    content,
    keywords: tokenizeKeywords(content),
    tokenEstimate: Math.max(1, Math.round(content.length / 4)),
  }));
}

export function retrieveRelevantChunks(
  query: string,
  documents: Array<{
    name: string;
    usageMode: string;
    contentText: string;
    chunks: Array<{ content: string; keywordsJson: string }>;
  }>,
  topK = 4,
): string[] {
  const results: string[] = [];
  const scored: Array<{ score: number; text: string }> = [];
  const queryTokens = tokenizeKeywords(query);

  for (const doc of documents) {
    if (doc.usageMode === "full_context") {
      results.push(`[${doc.name}] ${doc.contentText.slice(0, 3000)}`);
      continue;
    }
    for (const chunk of doc.chunks) {
      let chunkKeywords: string[] = [];
      try {
        chunkKeywords = JSON.parse(chunk.keywordsJson) as string[];
      } catch {
        chunkKeywords = tokenizeKeywords(chunk.content);
      }
      const lowerChunk = chunk.content.toLowerCase();
      let score = 0;
      for (const qt of queryTokens) {
        if (chunkKeywords.includes(qt)) score += 3;
        else if (lowerChunk.includes(qt)) score += 1.5;
      }
      if (score > 0) {
        scored.push({ score, text: `[${doc.name}] ${chunk.content}` });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  for (const item of scored.slice(0, topK)) {
    results.push(item.text);
  }

  // If no lexical match but RAG docs exist, provide first chunk as light grounding
  if (results.length === 0 && documents.length > 0) {
    const first = documents[0]?.chunks[0]?.content;
    if (first) results.push(`[${documents[0].name}] ${first}`);
  }

  return results;
}
