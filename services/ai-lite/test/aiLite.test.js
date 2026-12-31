const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../server");
const { createVectorStore, cosineDistance } = require("../lib/store");
const { LITE_DIMENSIONS, LITE_EMBEDDING_MODEL, embedLite, answerLite, extractBookingLite } = require("../lib/liteAi");

let app;
let baseUrl;
const API_KEY = "test-lite-secret";

before(async () => {
  app = createServer({ mongoUri: "", apiKey: API_KEY, autoSeed: true });
  await app.init();
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  if (app) await app.close();
});

async function api(path, { method = "GET", body, auth = true } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(auth ? { Authorization: `Bearer ${API_KEY}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: await res.json() };
}

test("health endpoint is public and reports seeded starter guide", async () => {
  const res = await api("/health", { auth: false });
  assert.equal(res.status, 200);
  assert.equal(res.data.status, "ok");
  assert.equal(res.data.storage, "memory");
  assert(res.data.chunks > 0);
});

test("v1 endpoints enforce bearer API key when configured", async () => {
  const unauth = await api("/v1/heartbeat", { auth: false });
  assert.equal(unauth.status, 401);
  const ok = await api("/v1/heartbeat");
  assert.equal(ok.status, 200);
  assert.equal(ok.data.ok, true);
});

test("vector store orders by cosine distance and filters by where/ids/limit", async () => {
  const store = createVectorStore();
  await store.init();
  await store.getOrCreateCollection({ name: "c1", metadata: { embeddingModel: "test", embeddingDimensions: 3 } });
  await store.upsert("c1", {
    ids: ["a", "b", "c"],
    documents: ["alpha", "beta", "gamma"],
    metadatas: [{ visibility: "public" }, { visibility: "private" }, { visibility: "public" }],
    embeddings: [[1, 0, 0], [0.9, 0.1, 0], [0, 1, 0]],
  });
  const got = store.get("c1", { where: { visibility: "public" }, limit: 1 });
  assert.deepEqual(got.ids, ["a"]);

  const queried = store.query("c1", { queryEmbeddings: [[1, 0, 0]], where: { visibility: "public" }, nResults: 2 });
  assert.deepEqual(queried.ids[0], ["a", "c"]);
  assert(queried.distances[0][0] < queried.distances[0][1]);
  assert.equal(cosineDistance([1, 0], [1, 0]), 0);

  await store.delete("c1", { ids: ["a"] });
  assert.deepEqual(store.get("c1", { where: { visibility: "public" } }).ids, ["c"]);
});

test("seeded starter guide supports semantic query and extractive cited answer", async () => {
  const col = await api("/v1/collections/smartqueue_knowledge_lite");
  assert.equal(col.status, 200);
  assert.equal(col.data.metadata.embeddingModel, LITE_EMBEDDING_MODEL);
  assert.equal(col.data.metadata.embeddingDimensions, LITE_DIMENSIONS);

  const embRes = await api("/v1/lite/embed", {
    method: "POST",
    body: { texts: ["Giờ làm việc buổi sáng và buổi chiều của các phòng ban là mấy giờ?"] },
  });
  assert.equal(embRes.status, 200);
  assert.equal(embRes.data.embeddings[0].length, LITE_DIMENSIONS);

  const queryRes = await api("/v1/collections/smartqueue_knowledge_lite/query", {
    method: "POST",
    body: {
      queryEmbeddings: embRes.data.embeddings,
      where: { visibility: "public" },
      nResults: 3,
      include: ["documents", "metadatas", "distances"],
    },
  });
  assert.equal(queryRes.status, 200);
  assert(queryRes.data.ids[0].length > 0);

  const answerRes = await api("/v1/lite/answer", {
    method: "POST",
    body: {
      question: "Giờ làm việc buổi sáng là mấy giờ?",
      context: queryRes.data.documents[0].map((text, i) => ({
        sourceId: `S${i + 1}`,
        section: queryRes.data.metadatas[0][i].section,
        text,
      })),
    },
  });
  assert.equal(answerRes.status, 200);
  assert.equal(answerRes.data.supported, true);
  assert(answerRes.data.answer.includes("07:30"));
  assert(answerRes.data.sourceIds.length > 0);
});

test("answerLite returns unsupported when evidence does not match", () => {
  const empty = answerLite({
    question: "Giá vé máy bay đi Đà Nẵng hôm nay bao nhiêu?",
    context: [{ sourceId: "S1", section: "Giờ làm việc", text: "Buổi sáng 07:30 - 11:30." }],
  });
  assert.equal(empty.supported, false);
  assert.deepEqual(empty.sourceIds, []);
  assert.equal(embedLite(["Xin bảng điểm"])[0].length, LITE_DIMENSIONS);
});

test("booking-extract handles valid booking, out_of_scope, and explicit out-of-hours times", async () => {
  const catalog = [
    {
      departmentId: "6aa790376d5173ac06e23012",
      name: "Academic Affairs Office",
      vietnameseName: "Phòng Đào tạo",
      services: [
        { name: "Transcript Request", description: "Xin cấp bảng điểm" },
        { name: "Student Confirmation", description: "Giấy xác nhận sinh viên" },
      ],
    },
    {
      departmentId: "6d0000000000000000000101",
      name: "Faculty of Advanced Education",
      vietnameseName: "Khoa Đào tạo Chất lượng cao (FAE)",
      services: [{ name: "Program Consultation", description: "Tư vấn chương trình học" }],
    },
  ];

  const ok = await api("/v1/lite/booking-extract", {
    method: "POST",
    body: {
      message: "Tôi muốn đặt lịch xin bảng điểm ở phòng đào tạo ngày mai lúc 9h sáng",
      catalog,
      referenceDate: "2026-10-25",
    },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.data, {
    intent: "booking",
    departmentId: "6aa790376d5173ac06e23012",
    services: ["Transcript Request"],
    date: "2026-10-26",
    timePreference: { period: "morning", time: "09:00" },
    notes: "",
    ambiguousFields: [],
  });

  const oos = extractBookingLite({
    message: "Quy trình đặt lịch như thế nào?",
    catalog,
    referenceDate: "2026-10-25",
  });
  assert.equal(oos.intent, "out_of_scope");

  const late = extractBookingLite({
    message: "Đặt lịch FAE lúc 18:00",
    catalog,
    referenceDate: "2026-10-25",
  });
  assert.equal(late.intent, "booking");
  assert.equal(late.departmentId, "6d0000000000000000000101");
  assert.deepEqual(late.timePreference, { period: "any", time: "18:00" });
});
