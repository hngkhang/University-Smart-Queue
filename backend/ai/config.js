// Read at request time: server.js loads dotenv after importing routes.
function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function resolveVectorUrl() {
  const raw = (process.env.AI_VECTOR_URL || process.env.AI_VECTOR_HOST || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleaned);
  return `${isLocal ? "http" : "https"}://${cleaned}`;
}

function getAiConfig() {
  const hasApiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const rawMode = (process.env.AI_MODE || "").trim().toLowerCase();
  const mode = ["lite", "auto", "gemini"].includes(rawMode) ? rawMode : "gemini";
  const effectiveMode = mode === "lite" || (mode === "auto" && !hasApiKey) ? "lite" : "gemini";
  const vectorUrl = resolveVectorUrl();
  const chunkSize = positiveInteger(process.env.RAG_CHUNK_SIZE_CHARS, 1200);
  const overlap = Number(process.env.RAG_CHUNK_OVERLAP_CHARS ?? 200);
  const baseCollection = process.env.CHROMA_COLLECTION || "smartqueue_knowledge";
  const collection = effectiveMode === "lite"
    ? (process.env.CHROMA_COLLECTION_LITE || `${baseCollection}_lite`)
    : baseCollection;
  const defaultMaxDistance = effectiveMode === "lite" ? 0.92 : 0.6;
  const maxDistance = Number.isFinite(Number(process.env.RAG_MAX_DISTANCE)) && Number(process.env.RAG_MAX_DISTANCE) > 0
    ? Math.min(Number(process.env.RAG_MAX_DISTANCE), 2)
    : defaultMaxDistance;

  return {
    hasApiKey,
    mode,
    effectiveMode,
    isReadyToCallAi: effectiveMode === "lite" ? Boolean(vectorUrl) : hasApiKey,
    chatModel: effectiveMode === "lite"
      ? "ai-lite-extractive-v1"
      : (process.env.AI_CHAT_MODEL || "gemini-3.5-flash-lite"),
    bookingModel: effectiveMode === "lite"
      ? "ai-lite-rules-v1"
      : (process.env.AI_CHAT_MODEL || "gemini-3.5-flash-lite"),
    embeddingModel: effectiveMode === "lite"
      ? "ai-lite-hash-v1"
      : (process.env.AI_EMBEDDING_MODEL || "gemini-embedding-001"),
    embeddingDimensions: effectiveMode === "lite" ? 256 : 3072,
    timeoutMs: positiveInteger(process.env.AI_TIMEOUT_MS, 25000),
    chunkSize,
    chunkOverlap: Number.isSafeInteger(overlap) && overlap >= 0 && overlap < chunkSize
      ? overlap : Math.min(200, chunkSize - 1),
    topK: Math.min(positiveInteger(process.env.RAG_TOP_K, 5), 20),
    // Cosine distance, not confidence. Tune against evaluation questions.
    maxDistance,
    maxQuestionLength: 2000,
    collection,
    chroma: {
      host: process.env.CHROMA_HOST || "127.0.0.1",
      port: positiveInteger(process.env.CHROMA_PORT, 8000),
      ssl: process.env.CHROMA_SSL === "true",
    },
    vectorStore: {
      driver: vectorUrl ? "ai-lite" : "chroma",
      url: vectorUrl || null,
      apiKey: process.env.AI_LITE_API_KEY?.trim() || "",
      timeoutMs: positiveInteger(process.env.AI_VECTOR_TIMEOUT_MS, vectorUrl ? 45000 : 8000),
    },
  };
}

module.exports = { getAiConfig, resolveVectorUrl };
