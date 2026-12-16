const { MongoClient } = require("mongodb");

function cosineDistance(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 2;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 2;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) return 2;
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(2, 1 - similarity));
}

function matchesWhere(metadata, where) {
  if (!where || typeof where !== "object") return true;
  for (const [key, value] of Object.entries(where)) {
    if (metadata?.[key] !== value) return false;
  }
  return true;
}

function createVectorStore({ mongoUri = "", dbName } = {}) {
  const collections = new Map();
  let client = null;
  let db = null;
  let storageMode = "memory";

  async function init() {
    const uri = typeof mongoUri === "string" ? mongoUri.trim() : "";
    if (!uri) {
      storageMode = "memory";
      return;
    }
    try {
      client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 10000,
        maxPoolSize: 5,
      });
      await client.connect();
      db = dbName ? client.db(dbName) : client.db();
      const colDocs = await db.collection("ai_lite_collections").find({}).toArray();
      for (const doc of colDocs) {
        collections.set(doc._id, {
          name: doc._id,
          metadata: doc.metadata || {},
          chunks: new Map(),
        });
      }
      const chunkDocs = await db.collection("ai_lite_chunks").find({}).toArray();
      for (const chunk of chunkDocs) {
        let col = collections.get(chunk.collectionName);
        if (!col) {
          col = { name: chunk.collectionName, metadata: {}, chunks: new Map() };
          collections.set(chunk.collectionName, col);
        }
        col.chunks.set(chunk.chunkId, {
          id: chunk.chunkId,
          document: chunk.document ?? "",
          metadata: chunk.metadata || {},
          embedding: Array.isArray(chunk.embedding) ? chunk.embedding : [],
        });
      }
      storageMode = "mongodb";
    } catch (error) {
      console.error("ai-lite MongoDB unavailable, using in-memory store:", error.message);
      if (client) {
        await client.close().catch(() => {});
        client = null;
      }
      db = null;
      storageMode = "memory";
    }
  }

  function status() {
    let chunkCount = 0;
    for (const col of collections.values()) chunkCount += col.chunks.size;
    return {
      storage: storageMode,
      collections: collections.size,
      chunks: chunkCount,
    };
  }

  function requireCollection(name) {
    const col = collections.get(name);
    if (!col) {
      const error = new Error(`Collection '${name}' does not exist.`);
      error.status = 404;
      throw error;
    }
    return col;
  }

  function getCollection(name) {
    const col = collections.get(name);
    return col ? { name: col.name, metadata: col.metadata } : null;
  }

  async function getOrCreateCollection({ name, metadata = {} }) {
    if (typeof name !== "string" || !name.trim()) {
      const error = new Error("Collection name is required.");
      error.status = 400;
      throw error;
    }
    const cleanName = name.trim();
    const existing = collections.get(cleanName);
    if (existing) {
      return { name: existing.name, metadata: existing.metadata };
    }
    const entry = { name: cleanName, metadata: metadata || {}, chunks: new Map() };
    collections.set(cleanName, entry);
    if (db) {
      await db.collection("ai_lite_collections").updateOne(
        { _id: cleanName },
        { $set: { metadata: entry.metadata, updatedAt: new Date() } },
        { upsert: true },
      );
    }
    return { name: entry.name, metadata: entry.metadata };
  }

  function get(name, { ids, where, include, limit } = {}) {
    const col = requireCollection(name);
    const wanted = Array.isArray(include) ? new Set(include) : new Set(["metadatas", "documents"]);
    const idSet = Array.isArray(ids) ? new Set(ids) : null;
    const rows = [];
    const max = Number.isSafeInteger(limit) && limit > 0 ? limit : Infinity;

    for (const row of col.chunks.values()) {
      if (idSet && !idSet.has(row.id)) continue;
      if (!matchesWhere(row.metadata, where)) continue;
      rows.push(row);
      if (rows.length >= max) break;
    }

    const result = { ids: rows.map(r => r.id) };
    if (wanted.has("metadatas")) result.metadatas = rows.map(r => r.metadata);
    if (wanted.has("documents")) result.documents = rows.map(r => r.document);
    if (wanted.has("embeddings")) result.embeddings = rows.map(r => r.embedding);
    return result;
  }

  async function upsert(name, { ids = [], documents = [], metadatas = [], embeddings = [] } = {}) {
    const col = requireCollection(name);
    if (!Array.isArray(ids) || !ids.length) {
      return { count: 0 };
    }
    if (
      (documents.length && documents.length !== ids.length) ||
      (metadatas.length && metadatas.length !== ids.length) ||
      (embeddings.length && embeddings.length !== ids.length)
    ) {
      const error = new Error("Upsert arrays must have matching lengths.");
      error.status = 400;
      throw error;
    }

    const ops = [];
    for (let i = 0; i < ids.length; i++) {
      const id = String(ids[i]);
      const row = {
        id,
        document: documents[i] ?? "",
        metadata: metadatas[i] ?? {},
        embedding: Array.isArray(embeddings[i]) ? embeddings[i] : [],
      };
      col.chunks.set(id, row);
      if (db) {
        ops.push({
          updateOne: {
            filter: { _id: `${name}::${id}` },
            update: {
              $set: {
                collectionName: name,
                chunkId: id,
                document: row.document,
                metadata: row.metadata,
                embedding: row.embedding,
                updatedAt: new Date(),
              },
            },
            upsert: true,
          },
        });
      }
    }
    if (db && ops.length) {
      await db.collection("ai_lite_chunks").bulkWrite(ops, { ordered: false });
    }
    return { count: ids.length };
  }

  async function remove(name, { ids = [] } = {}) {
    const col = requireCollection(name);
    if (!Array.isArray(ids) || !ids.length) return { deleted: 0 };
    const cleanIds = ids.map(String);
    for (const id of cleanIds) {
      col.chunks.delete(id);
    }
    if (db) {
      await db.collection("ai_lite_chunks").deleteMany({
        collectionName: name,
        chunkId: { $in: cleanIds },
      });
    }
    return { deleted: cleanIds.length };
  }

  function query(name, { queryEmbeddings = [], ids, where, nResults = 5, include } = {}) {
    const col = requireCollection(name);
    const wanted = Array.isArray(include) ? new Set(include) : new Set(["documents", "metadatas", "distances"]);
    const idSet = Array.isArray(ids) ? new Set(ids) : null;
    const topN = Number.isSafeInteger(nResults) && nResults > 0 ? nResults : 5;

    const candidates = [];
    for (const row of col.chunks.values()) {
      if (idSet && !idSet.has(row.id)) continue;
      if (!matchesWhere(row.metadata, where)) continue;
      candidates.push(row);
    }

    const outIds = [];
    const outDocs = [];
    const outMetas = [];
    const outDistances = [];

    for (const qVec of queryEmbeddings) {
      const scored = candidates
        .map(row => ({ row, distance: cosineDistance(qVec, row.embedding) }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, topN);

      outIds.push(scored.map(item => item.row.id));
      if (wanted.has("documents")) outDocs.push(scored.map(item => item.row.document));
      if (wanted.has("metadatas")) outMetas.push(scored.map(item => item.row.metadata));
      if (wanted.has("distances")) outDistances.push(scored.map(item => item.distance));
    }

    const result = { ids: outIds };
    if (wanted.has("documents")) result.documents = outDocs;
    if (wanted.has("metadatas")) result.metadatas = outMetas;
    if (wanted.has("distances")) result.distances = outDistances;
    return result;
  }

  async function close() {
    if (client) {
      await client.close().catch(() => {});
      client = null;
      db = null;
    }
  }

  return {
    init,
    status,
    getCollection,
    getOrCreateCollection,
    get,
    upsert,
    delete: remove,
    query,
    close,
  };
}

module.exports = {
  createVectorStore,
  cosineDistance,
  matchesWhere,
};
