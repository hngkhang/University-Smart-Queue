const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { timingSafeEqual } = require("node:crypto");
const { createVectorStore } = require("./lib/store");
const {
  LITE_EMBEDDING_MODEL,
  LITE_CHAT_MODEL,
  LITE_BOOKING_MODEL,
  LITE_DIMENSIONS,
  embedLite,
  answerLite,
  extractBookingLite,
  buildStarterIndex,
} = require("./lib/liteAi");

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const DEFAULT_GUIDE_PATH = path.join(__dirname, "data", "starter-guide.vi.md");

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const error = new Error("Request body too large.");
        error.status = 413;
        req.destroy(error);
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        const error = new Error("Invalid JSON body.");
        error.status = 400;
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function isAuthorized(req, expectedKey) {
  if (!expectedKey) return true;
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice(7).trim(), "utf8");
  const expected = Buffer.from(expectedKey, "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function createServer({
  mongoUri = process.env.MONGODB_URI || "",
  apiKey = process.env.AI_LITE_API_KEY?.trim() || "",
  autoSeed = process.env.AI_LITE_AUTO_SEED !== "false",
  starterGuidePath = DEFAULT_GUIDE_PATH,
  defaultLiteCollection = process.env.CHROMA_COLLECTION_LITE || "smartqueue_knowledge_lite",
} = {}) {
  const store = createVectorStore({ mongoUri });

  async function seedStarterGuide() {
    if (!autoSeed) return;
    const existing = store.getCollection(defaultLiteCollection);
    if (existing) {
      const current = store.get(defaultLiteCollection, { include: ["metadatas"], limit: 1 });
      if (current.ids.length > 0) return;
    }
    const markdown = await fs.readFile(starterGuidePath, "utf8");
    const prepared = buildStarterIndex({
      markdown,
      sourceFile: path.basename(starterGuidePath),
    });
    await store.getOrCreateCollection({
      name: defaultLiteCollection,
      metadata: {
        embeddingModel: LITE_EMBEDDING_MODEL,
        embeddingDimensions: LITE_DIMENSIONS,
      },
    });
    await store.upsert(defaultLiteCollection, prepared);
    console.log(`ai-lite seeded '${defaultLiteCollection}' with ${prepared.ids.length} chunks from ${path.basename(starterGuidePath)}.`);
  }

  async function init() {
    await store.init();
    await seedStarterGuide();
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
        return sendJson(res, 200, {
          status: "ok",
          service: "smart-queue-ai-lite",
          mode: "ai-lite",
          ...store.status(),
        });
      }

      if (pathname.startsWith("/v1/") && !isAuthorized(req, apiKey)) {
        return sendJson(res, 401, { message: "Unauthorized." });
      }

      if (req.method === "GET" && pathname === "/v1/heartbeat") {
        return sendJson(res, 200, { ok: true, mode: "ai-lite", ...store.status() });
      }

      if (req.method === "POST" && pathname === "/v1/collections") {
        const body = await readJsonBody(req);
        const col = await store.getOrCreateCollection(body);
        return sendJson(res, 200, col);
      }

      const collectionMatch = pathname.match(/^\/v1\/collections\/([^/]+)(?:\/(get|upsert|delete|query))?$/);
      if (collectionMatch) {
        const name = decodeURIComponent(collectionMatch[1]);
        const action = collectionMatch[2];

        if (!action && req.method === "GET") {
          const col = store.getCollection(name);
          if (!col) return sendJson(res, 404, { message: `Collection '${name}' does not exist.` });
          return sendJson(res, 200, col);
        }

        if (req.method === "POST" && action) {
          const body = await readJsonBody(req);
          if (action === "get") return sendJson(res, 200, store.get(name, body));
          if (action === "upsert") return sendJson(res, 200, await store.upsert(name, body));
          if (action === "delete") return sendJson(res, 200, await store.delete(name, body));
          if (action === "query") return sendJson(res, 200, store.query(name, body));
        }
      }

      if (req.method === "POST" && pathname === "/v1/lite/embed") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, {
          model: LITE_EMBEDDING_MODEL,
          dimensions: LITE_DIMENSIONS,
          embeddings: embedLite(body.texts),
        });
      }

      if (req.method === "POST" && pathname === "/v1/lite/answer") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, {
          model: LITE_CHAT_MODEL,
          ...answerLite(body),
        });
      }

      if (req.method === "POST" && pathname === "/v1/lite/booking-extract") {
        const body = await readJsonBody(req);
        return sendJson(res, 200, {
          model: LITE_BOOKING_MODEL,
          data: extractBookingLite(body),
        });
      }

      return sendJson(res, 404, { message: "Not found." });
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) {
        console.error("ai-lite error:", error.message);
      }
      return sendJson(res, status, { message: status >= 500 ? "Internal AI service error." : error.message });
    }
  });

  async function close() {
    await new Promise(resolve => server.close(resolve));
    await store.close();
  }

  return { server, store, init, close };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  const app = createServer();
  app.init()
    .then(() => {
      app.server.listen(port, "0.0.0.0", () => {
        console.log(`smart-queue-ai-lite listening on 0.0.0.0:${port}`);
      });
    })
    .catch(error => {
      console.error("ai-lite startup failed:", error.message);
      process.exitCode = 1;
    });

  const shutdown = () => {
    void app.close().finally(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { createServer };
