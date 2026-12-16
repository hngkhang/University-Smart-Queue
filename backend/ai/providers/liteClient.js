const { getAiConfig } = require("../config");

function buildSignal(timeoutMs, externalSignal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout;
}

async function requestJson(path, { method = "GET", body, fetchImpl = fetch, signal, timeoutMs } = {}) {
  const config = getAiConfig();
  const baseUrl = config.vectorStore.url;
  if (!baseUrl) {
    const error = new Error("AI_VECTOR_URL is not configured.");
    error.code = "AI_VECTOR_UNAVAILABLE";
    throw error;
  }
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (config.vectorStore.apiKey) headers.Authorization = `Bearer ${config.vectorStore.apiKey}`;

  const response = await fetchImpl(`${baseUrl}${path}`, {
    method,
    headers,
    signal: buildSignal(timeoutMs ?? config.vectorStore.timeoutMs, signal),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = new Error(payload?.message || `AI service HTTP ${response.status}`);
    error.providerStatus = response.status;
    error.status = response.status;
    throw error;
  }
  return payload;
}

function makeCollectionHandle(name, metadata, options = {}) {
  const encoded = encodeURIComponent(name);
  return {
    name,
    metadata: metadata || {},
    get: body => requestJson(`/v1/collections/${encoded}/get`, { method: "POST", body: body || {}, ...options }),
    upsert: body => requestJson(`/v1/collections/${encoded}/upsert`, { method: "POST", body: body || {}, ...options }),
    delete: body => requestJson(`/v1/collections/${encoded}/delete`, { method: "POST", body: body || {}, ...options }),
    query: body => requestJson(`/v1/collections/${encoded}/query`, { method: "POST", body: body || {}, ...options }),
  };
}

async function heartbeat(options = {}) {
  return requestJson("/v1/heartbeat", { method: "GET", ...options });
}

async function getCollection(name, options = {}) {
  const col = await requestJson(`/v1/collections/${encodeURIComponent(name)}`, { method: "GET", ...options });
  return makeCollectionHandle(col.name || name, col.metadata, options);
}

async function getOrCreateCollection({ name, metadata }, options = {}) {
  const col = await requestJson("/v1/collections", { method: "POST", body: { name, metadata }, ...options });
  return makeCollectionHandle(col.name || name, col.metadata, options);
}

async function embedLite(texts, options = {}) {
  const res = await requestJson("/v1/lite/embed", { method: "POST", body: { texts }, ...options });
  return res.embeddings;
}

async function answerLite({ question, context }, options = {}) {
  return requestJson("/v1/lite/answer", { method: "POST", body: { question, context }, ...options });
}

async function extractBookingLite({ message, catalog, referenceDate }, options = {}) {
  const res = await requestJson("/v1/lite/booking-extract", {
    method: "POST",
    body: { message, catalog, referenceDate },
    ...options,
  });
  return res.data;
}

module.exports = {
  heartbeat,
  getCollection,
  getOrCreateCollection,
  embedLite,
  answerLite,
  extractBookingLite,
};
