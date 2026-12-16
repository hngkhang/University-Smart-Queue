const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");

const { createServer } = require("../../services/ai-lite/server");
const { getAiConfig } = require("../ai/config");
const { getStatus, answerQuestion, streamQuestion } = require("../ai/service");
const { createBookingDraft } = require("../ai/booking/service");
const { createKnowledgeUpload } = require("../ai/knowledgeUpload");
const { prepareIndex, indexDocument } = require("../ai/rag/indexDocument");
const { openIngestionCollection } = require("../ai/rag/storage");
const { search } = require("../ai/vectorStore");
const { DIMENSIONS } = require("../ai/providers/embeddings");

let liteApp;
let savedEnv;

const student = () => ({ _id: randomUUID(), role: "student", isActive: true });
const now = new Date("2026-10-25T10:00:00+07:00");
const catalog = [
  {
    _id: "6aa790376d5173ac06e23012",
    name: "Academic Affairs Office",
    vietnameseName: "Phòng Đào tạo",
    workingHours: "07:30 - 11:30 | 13:00 - 16:30",
    services: [
      { name: "Transcript Request", estimatedDuration: 10 },
      { name: "Student Confirmation", estimatedDuration: 10 },
    ],
  },
  {
    _id: "6d0000000000000000000101",
    name: "Faculty of Advanced Education",
    vietnameseName: "Khoa Đào tạo Chất lượng cao (FAE)",
    workingHours: "07:30 - 11:30 | 13:00 - 16:30",
    services: [{ name: "Program Consultation", estimatedDuration: 15 }],
  },
];

before(async () => {
  savedEnv = {
    AI_MODE: process.env.AI_MODE,
    AI_VECTOR_URL: process.env.AI_VECTOR_URL,
    AI_LITE_API_KEY: process.env.AI_LITE_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    CHROMA_COLLECTION: process.env.CHROMA_COLLECTION,
  };
  liteApp = createServer({ mongoUri: "", apiKey: "test-lite-key", autoSeed: true });
  await liteApp.init();
  await new Promise(resolve => liteApp.server.listen(0, "127.0.0.1", resolve));
  const port = liteApp.server.address().port;
  process.env.AI_VECTOR_URL = `http://127.0.0.1:${port}`;
  process.env.AI_LITE_API_KEY = "test-lite-key";
});

after(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (liteApp) await liteApp.close();
});

test("AI_MODE=lite answers questions and streams citations from seeded starter guide", async () => {
  process.env.AI_MODE = "lite";
  delete process.env.GEMINI_API_KEY;

  const cfg = getAiConfig();
  assert.equal(cfg.effectiveMode, "lite");
  assert.equal(cfg.embeddingDimensions, 256);
  assert.equal(cfg.collection, "smartqueue_knowledge_lite");
  assert.equal(cfg.isReadyToCallAi, true);

  const status = await getStatus();
  assert.equal(status.state, "ready");
  assert.equal(status.canChat, true);

  const answer = await answerQuestion({ message: "Giờ làm việc buổi sáng và buổi chiều của phòng ban là mấy giờ?" }, student());
  assert(answer.answer.includes("07:30"));
  assert(answer.sources.length >= 1);
  assert(answer.answer.includes("Nguồn:"));

  const events = [];
  for await (const event of streamQuestion({ message: "Đặt lịch hẹn trước tối đa bao nhiêu ngày?" }, student())) {
    events.push(event);
  }
  assert(events.some(e => e.type === "partial"));
  const done = events.find(e => e.type === "done");
  assert(done);
  assert(done.answer.includes("30 ngày"));
  assert(done.sources.length >= 1);
});

test("AI_MODE=lite extracts booking drafts and preserves backend validation rules", async () => {
  process.env.AI_MODE = "lite";
  delete process.env.GEMINI_API_KEY;

  const ready = await createBookingDraft(
    { message: "Tôi muốn đặt lịch xin bảng điểm ở phòng đào tạo ngày mai lúc 9h sáng" },
    student(),
    { now, loadCatalog: async () => catalog },
  );
  assert.equal(ready.status, "ready");
  assert.equal(ready.draft.departmentId, "6aa790376d5173ac06e23012");
  assert.deepEqual(ready.draft.services, ["Transcript Request"]);
  assert.equal(ready.draft.date, "2026-10-26");
  assert.deepEqual(ready.draft.timePreference, { period: "morning", time: "09:00" });

  const oos = await createBookingDraft(
    { message: "Quy trình đặt lịch như thế nào?" },
    student(),
    { now, loadCatalog: async () => catalog },
  );
  assert.equal(oos.status, "out_of_scope");

  const rejected = await createBookingDraft(
    { message: "Đặt lịch FAE lúc 18:00" },
    student(),
    { now, loadCatalog: async () => catalog },
  );
  assert.equal(rejected.status, "rejected");
});

test("AI_MODE=lite supports admin Markdown replacement through knowledgeUpload", async t => {
  process.env.AI_MODE = "lite";
  delete process.env.GEMINI_API_KEY;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sq-lite-upload-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sourcePath = path.join(dir, "KB-SmartQueue-Student-Service-Guide.vi.md");
  const lockFile = path.join(dir, ".ai-ingest.lock");

  const uploader = createKnowledgeUpload({ sourcePath, lockFile });
  const markdown = [
    "# Hướng dẫn mới",
    "- Mã tài liệu: SQ-KB-STUDENT-GUIDE",
    "- Phiên bản: 2.0-lite",
    "",
    "## Quy định thẻ sinh viên",
    "Khi đến quầy nhận bảng điểm, sinh viên cần mang theo thẻ sinh viên bản chính hoặc CCCD.",
  ].join("\n");

  const result = await uploader.replace("guide.md", Buffer.from(markdown, "utf8"));
  assert.equal(result.state, "ready");
  assert.equal(result.version, "2.0-lite");

  const answer = await answerQuestion({ message: "Nhận bảng điểm cần mang theo giấy tờ gì?" }, student());
  assert(answer.answer.includes("thẻ sinh viên"));
  assert.equal(answer.sources[0].version, "2.0-lite");
});

test("AI_MODE=auto switches between lite and gemini cleanly without mixing vector collections", async () => {
  process.env.AI_MODE = "auto";
  delete process.env.GEMINI_API_KEY;
  assert.equal(getAiConfig().effectiveMode, "lite");
  assert.equal(getAiConfig().collection, "smartqueue_knowledge_lite");

  process.env.GEMINI_API_KEY = "unit-test-gemini-key";
  const geminiCfg = getAiConfig();
  assert.equal(geminiCfg.effectiveMode, "gemini");
  assert.equal(geminiCfg.embeddingDimensions, DIMENSIONS);
  assert.equal(geminiCfg.collection, "smartqueue_knowledge");

  const col = await openIngestionCollection();
  const markdown = "# Guide\n- Mã tài liệu: SQ-GEMINI-TEST\n- Phiên bản: 1.0\n\n## Quy định\nMang theo thẻ sinh viên khi đến quầy.";
  const prepared = prepareIndex({ markdown, sourceFile: "gemini.md" });
  const fakeVec = Array(DIMENSIONS).fill(0.05);
  await indexDocument({
    prepared,
    collection: col,
    embedDocuments: async texts => texts.map(() => fakeVec),
  });

  const hits = await search(
    { question: "Mang theo gì?", userId: "student-1" },
    { embedQuery: async () => fakeVec },
  );
  assert.equal(hits.length, 2);
  assert(hits.every(h => h.metadata.documentId === "SQ-GEMINI-TEST"));
});
