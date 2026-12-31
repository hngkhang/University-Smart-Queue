const { createHash } = require("node:crypto");

const LITE_EMBEDDING_MODEL = "ai-lite-hash-v1";
const LITE_CHAT_MODEL = "ai-lite-extractive-v1";
const LITE_BOOKING_MODEL = "ai-lite-rules-v1";
const LITE_DIMENSIONS = 256;

const STOP_WORDS = new Set([
  "la", "gi", "va", "cua", "cho", "voi", "trong", "tai", "ve", "khi", "nao",
  "co", "khong", "duoc", "nhung", "cac", "mot", "nhu", "the", "nao", "bao",
  "nhieu", "toi", "minh", "ban", "em", "anh", "chi", "muon", "can", "hoi",
  "xin", "vui", "long", "hay", "ho", "ve", "tu", "den", "sau", "truoc",
  "the", "is", "are", "for", "and", "with", "how", "what", "when", "where", "can",
]);

function stripDiacritics(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

function normalizeVi(text) {
  return stripDiacritics(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenize(text) {
  const norm = normalizeVi(text);
  if (!norm) return [];
  return norm.split(/\s+/).filter(Boolean);
}

function contentTokens(text) {
  return tokenize(text).filter(tok => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function fnv1a(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function addFeature(vec, feature, weight) {
  const h1 = fnv1a(feature);
  const h2 = fnv1a(`${feature}#sign`);
  const index = h1 % LITE_DIMENSIONS;
  const sign = (h2 & 1) === 0 ? 1 : -1;
  vec[index] += sign * weight;
}

function embedOne(text) {
  const vec = new Float64Array(LITE_DIMENSIONS);
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const weight = STOP_WORDS.has(tok) ? 0.3 : 1.5;
    addFeature(vec, `u:${tok}`, weight);
    if (i + 1 < tokens.length) {
      addFeature(vec, `b:${tok}_${tokens[i + 1]}`, 1.2);
    }
    if (tok.length >= 3) {
      for (let j = 0; j <= tok.length - 3; j++) {
        addFeature(vec, `c:${tok.slice(j, j + 3)}`, 0.55);
      }
    }
  }
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] = Number((vec[i] / norm).toFixed(6));
  }
  return Array.from(vec);
}

function embedLite(texts) {
  if (!Array.isArray(texts) || !texts.length || texts.length > 20 || texts.some(t => typeof t !== "string" || !t.trim())) {
    const error = new Error("Embedding requires 1-20 nonempty text passages.");
    error.status = 400;
    throw error;
  }
  return texts.map(embedOne);
}

function splitCandidateLines(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (const raw of lines) {
    if (/^\s{0,3}#{1,6}\s+/.test(raw)) continue;
    const cleaned = raw.replace(/^\s*[-*]\s+/, "").trim();
    if (!cleaned || /^Mã tài liệu:|^Phiên bản:/i.test(cleaned)) continue;
    if (cleaned.length > 260) {
      const parts = cleaned.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
      out.push(...parts);
    } else {
      out.push(cleaned);
    }
  }
  return out;
}

function answerLite({ question, context = [] } = {}) {
  if (typeof question !== "string" || !question.trim() || !Array.isArray(context) || !context.length) {
    return { supported: false, answer: "", sourceIds: [] };
  }
  const qTokens = contentTokens(question);
  const qSet = new Set(qTokens.length ? qTokens : tokenize(question));
  if (!qSet.size) return { supported: false, answer: "", sourceIds: [] };

  const qBigrams = [];
  const allQ = tokenize(question);
  for (let i = 0; i < allQ.length - 1; i++) qBigrams.push(`${allQ[i]} ${allQ[i + 1]}`);

  const scoredPassages = [];
  for (const passage of context) {
    if (!passage?.sourceId || typeof passage.text !== "string") continue;
    const sectionNorm = normalizeVi(passage.section || "");
    const sectionHits = [...qSet].filter(tok => sectionNorm.includes(tok)).length;
    const sectionBonus = sectionHits * 1.1;
    const passageNorm = normalizeVi(passage.text);
    const passageTokens = new Set(tokenize(passage.text));
    const passageHits = [...qSet].filter(tok => passageTokens.has(tok) || (tok.length >= 4 && passageNorm.includes(tok))).length;
    const lines = splitCandidateLines(passage.text);
    const scoredLines = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineNorm = normalizeVi(line);
      const lineTokens = new Set(tokenize(line));
      let hits = 0;
      for (const tok of qSet) {
        if (lineTokens.has(tok) || (tok.length >= 4 && lineNorm.includes(tok))) hits++;
      }
      let bigramHits = 0;
      for (const bg of qBigrams) {
        if (lineNorm.includes(bg)) bigramHits++;
      }
      const score = hits * 1.6 + bigramHits * 1.3 + (hits / Math.max(1, qSet.size));
      scoredLines.push({ line, score, hits, order: idx });
    }
    const maxLineScore = scoredLines.reduce((max, item) => Math.max(max, item.score), 0);
    const passageScore = maxLineScore + sectionBonus + passageHits * 0.6;
    if (passageHits === 0 && sectionHits === 0) continue;
    scoredPassages.push({
      sourceId: passage.sourceId,
      section: passage.section || "",
      passageScore,
      passageHits,
      sectionHits,
      scoredLines,
    });
  }

  scoredPassages.sort((a, b) => b.passageScore - a.passageScore || b.passageHits - a.passageHits);
  const topPassage = scoredPassages[0];
  if (!topPassage || (topPassage.passageHits < 1 && topPassage.sectionHits < 1)) {
    return { supported: false, answer: "", sourceIds: [] };
  }

  const chosen = [];
  const seenText = new Set();
  const cited = [];
  const citedSet = new Set();
  let totalChars = 0;

  // If the top passage is concise and directly relevant, keep its lines in natural order.
  const topNonEmpty = topPassage.scoredLines;
  const topChars = topNonEmpty.reduce((sum, item) => sum + item.line.length, 0);
  if (topNonEmpty.length > 0 && topNonEmpty.length <= 5 && topChars <= 800) {
    for (const item of topNonEmpty) {
      chosen.push(item.line);
    }
    cited.push(topPassage.sourceId);
  } else {
    const candidates = [];
    for (const p of scoredPassages.slice(0, 2)) {
      if (p.passageScore < topPassage.passageScore * 0.6) break;
      for (const item of p.scoredLines) {
        if (item.hits > 0 || p.sectionHits >= 2) {
          candidates.push({ ...item, sourceId: p.sourceId, totalScore: item.score + p.sectionHits * 0.5 });
        }
      }
    }
    candidates.sort((a, b) => b.totalScore - a.totalScore || a.order - b.order);
    const bestLineScore = candidates[0]?.totalScore || 0;
    for (const item of candidates) {
      if (chosen.length >= 4) break;
      if (item.totalScore < Math.max(1.2, bestLineScore * 0.45)) break;
      const key = normalizeVi(item.line);
      if (seenText.has(key)) continue;
      if (totalChars + item.line.length > 1500) continue;
      seenText.add(key);
      chosen.push(item.line);
      totalChars += item.line.length;
      if (!citedSet.has(item.sourceId)) {
        citedSet.add(item.sourceId);
        cited.push(item.sourceId);
      }
    }
  }

  if (!chosen.length || !cited.length) {
    return { supported: false, answer: "", sourceIds: [] };
  }

  const answer = chosen.length === 1
    ? chosen[0]
    : chosen.map(line => `- ${line}`).join("\n");

  return {
    supported: true,
    answer,
    sourceIds: cited,
  };
}

const DEPT_ALIASES = {
  "Faculty of Advanced Education": ["fae", "chat luong cao", "dao tao chat luong cao"],
  "Academic Affairs Office": ["phong dao tao", "dao tao", "pdt", "hoc vu", "academic affairs"],
  "Student Affairs Office": ["cong tac sinh vien", "ctsv", "phong cong tac sinh vien", "student affairs"],
  "Finance & Accounting Office": ["ke hoach tai chinh", "tai chinh", "ke toan", "khtc", "phong tai chinh"],
  "Medical Station": ["tram y te", "y te", "phong y te", "khu b", "medical"],
};

const SERVICE_KEYWORDS = {
  "Program Consultation": ["chuong trinh hoc", "lo trinh", "chuyen nganh"],
  "Course Registration Guidance": ["dang ky hoc phan", "dang ky mon", "dkhp"],
  "Internship Document Support": ["thuc tap", "giay to thuc tap", "ho so thuc tap"],
  "Graduation Requirement Consultation": ["tot nghiep", "dieu kien tot nghiep"],
  "Transcript Request": ["bang diem", "transcript", "ket qua hoc tap"],
  "Student Confirmation": ["xac nhan sinh vien", "dang la sinh vien", "giay xac nhan sinh vien", "student confirmation"],
  "Information Correction": ["sua thong tin", "dieu chinh thong tin", "cap nhat thong tin hoc vu"],
  "Course-related Support": ["mon hoc", "hoc phan", "van de hoc vu"],
  "Scholarship Consultation": ["hoc bong", "scholarship"],
  "Student Policy Support": ["chinh sach sinh vien", "che do chinh sach", "quyen loi sinh vien"],
  "Student Profile Update": ["ho so cong tac sinh vien", "cap nhat ho so sinh vien"],
  "Student Activity Confirmation": ["hoat dong sinh vien", "xac nhan hoat dong", "tham gia hoat dong"],
  "Tuition Fee Inquiry": ["tra cuu hoc phi", "hoi hoc phi", "tien hoc phi", "tuition fee"],
  "Tuition Payment Confirmation": ["xac nhan thanh toan", "da nop hoc phi", "da dong hoc phi", "da thanh toan", "chuyen khoan hoc phi"],
  "Financial Clearance": ["cong no", "nghia vu tai chinh", "hoan tat hoc phi"],
  "Billing Correction": ["hoa don", "sai sot hoa don", "tinh phi"],
  "Health Consultation": ["tu van suc khoe", "kham benh", "suc khoe"],
  "Health Insurance Guidance": ["bao hiem y te", "bhyt", "bao hiem"],
  "Medical Document Support": ["giay to y te", "ho so y te", "giay kham"],
  "Health Check Guidance": ["kham suc khoe", "quy trinh kham"],
};

function addDaysIso(isoDate, delta) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function parseDateFromText(norm, referenceDate) {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(referenceDate || ""))
    ? referenceDate
    : new Date().toISOString().slice(0, 10);

  if (/\b(?:hom nay|today)\b/.test(norm)) return { date: baseDate, ambiguous: false };
  if (/\b(?:ngay mai|tomorrow|mai)\b/.test(norm)) return { date: addDaysIso(baseDate, 1), ambiguous: false };
  if (/\b(?:ngay mot|ngay kia|day after tomorrow)\b/.test(norm)) return { date: addDaysIso(baseDate, 2), ambiguous: false };

  const isoMatch = norm.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    return {
      date: `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`,
      ambiguous: false,
    };
  }

  const dmyMatch = norm.match(/\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])(?:[/.-](20\d{2}))?\b/);
  if (dmyMatch) {
    const year = dmyMatch[3] || baseDate.slice(0, 4);
    return {
      date: `${year}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(2, "0")}`,
      ambiguous: false,
    };
  }

  const weekdayMatch = norm.match(/\bthu\s*([2-7])\b/);
  if (weekdayMatch) {
    return { date: null, ambiguous: true };
  }

  return { date: null, ambiguous: false };
}

function parseTimeFromText(norm) {
  let period = null;
  if (/\b(?:buoi\s+sang|sang|morning)\b/.test(norm)) period = "morning";
  else if (/\b(?:buoi\s+chieu|chieu|afternoon)\b/.test(norm)) period = "afternoon";
  else if (/\b(?:buoi\s+toi|toi|evening)\b/.test(norm)) period = "evening";

  const matches = [...norm.matchAll(/\b(\d{1,2})\s*(?::\s*(\d{2})|h\s*(\d{2})?|gio(?:\s*(\d{2}))?)\b/g)];
  if (matches.length > 1) {
    return { timePreference: null, ambiguous: true };
  }
  if (matches.length === 1) {
    const m = matches[0];
    let hour = Number(m[1]);
    const minute = Number(m[2] || m[3] || m[4] || 0);
    if (hour > 23 || minute > 59) {
      return { timePreference: null, ambiguous: true };
    }
    const after = norm.slice(m.index + m[0].length);
    const explicitPm = /^\s*(?:pm|chieu|toi)\b/.test(after) || period === "afternoon" || period === "evening";
    if (explicitPm && hour >= 1 && hour <= 11) {
      hour += 12;
    }
    const formatted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    return {
      timePreference: { period: period || "any", time: formatted },
      ambiguous: false,
    };
  }
  if (period) {
    return { timePreference: { period, time: null }, ambiguous: false };
  }
  return { timePreference: null, ambiguous: false };
}

function extractBookingLite({ message, catalog = [], referenceDate } = {}) {
  const emptyOutOfScope = {
    intent: "out_of_scope",
    departmentId: null,
    services: [],
    date: null,
    timePreference: null,
    notes: "",
    ambiguousFields: [],
  };

  if (typeof message !== "string" || !message.trim() || !Array.isArray(catalog) || !catalog.length) {
    return emptyOutOfScope;
  }

  const rawLower = stripDiacritics(message);
  const norm = normalizeVi(message);
  const padded = ` ${norm} `;

  const hasExplicitCancelOrReschedule = /\b(?:huy lich|huy hen|doi lich|reschedule)\b/.test(norm);
  const hasProceduralQuestion = /\b(?:quy trinh|nhu the nao|lam sao|o dau|may gio mo|huong dan|la gi|tai sao|bao nhieu ngay|dieu kien)\b/.test(norm);
  const hasPersonalBookingAction = /\b(?:toi muon|em muon|minh muon|can dat|muon dat|dat giup|dat cho|muon den)\b/.test(norm);
  const hasBookingIntent = /\b(?:dat lich|dat hen|hen gap|book|booking|appointment|muon den|dang ky lich|lam thu tuc)\b/.test(norm);

  if (hasExplicitCancelOrReschedule) {
    return emptyOutOfScope;
  }
  if (hasProceduralQuestion && !hasPersonalBookingAction) {
    return emptyOutOfScope;
  }

  const matchedDepts = [];
  for (const dept of catalog) {
    const aliases = new Set([
      normalizeVi(dept.name),
      normalizeVi(dept.vietnameseName),
      ...(DEPT_ALIASES[dept.name] || []),
    ]);
    for (const paren of [...(dept.vietnameseName || "").matchAll(/\(([A-Z][A-Z0-9]{1,9})\)/g)]) {
      aliases.add(normalizeVi(paren[1]));
    }
    if ([...aliases].some(alias => alias && padded.includes(` ${alias} `))) {
      matchedDepts.push(dept);
    }
  }

  const matchedServicesByDept = [];
  for (const dept of catalog) {
    const services = [];
    for (const svc of dept.services || []) {
      const keywords = [
        normalizeVi(svc.name),
        ...(SERVICE_KEYWORDS[svc.name] || []),
      ].filter(Boolean);
      if (keywords.some(kw => padded.includes(` ${kw} `) || (kw.length >= 6 && norm.includes(kw)))) {
        services.push(svc.name);
      }
    }
    if (services.length) {
      matchedServicesByDept.push({ dept, services });
    }
  }

  const hasAnyCatalogSignal = matchedDepts.length > 0 || matchedServicesByDept.length > 0;
  if (!hasBookingIntent && !hasAnyCatalogSignal) {
    return emptyOutOfScope;
  }

  const ambiguousFields = [];
  let department = null;
  let services = [];

  if (matchedDepts.length === 1) {
    department = matchedDepts[0];
    const foundForDept = matchedServicesByDept.find(item => item.dept.departmentId === department.departmentId);
    if (foundForDept) {
      services = foundForDept.services;
    }
  } else if (matchedDepts.length > 1) {
    ambiguousFields.push("departmentId");
  } else if (matchedServicesByDept.length === 1) {
    department = matchedServicesByDept[0].dept;
    services = matchedServicesByDept[0].services;
  } else if (matchedServicesByDept.length > 1) {
    ambiguousFields.push("departmentId", "services");
  }

  // Vague phrases without a specific service match
  if (!services.length && /\b(?:xin giay xac nhan|giay xac nhan|sua thong tin|hoc phi)\b/.test(norm)) {
    ambiguousFields.push("services");
  }

  const parsedDate = parseDateFromText(rawLower, referenceDate);
  if (parsedDate.ambiguous) ambiguousFields.push("date");

  const parsedTime = parseTimeFromText(rawLower);
  if (parsedTime.ambiguous) ambiguousFields.push("timePreference");

  return {
    intent: "booking",
    departmentId: department ? String(department.departmentId) : null,
    services: [...new Set(services)],
    date: parsedDate.date,
    timePreference: parsedTime.timePreference,
    notes: "",
    ambiguousFields: [...new Set(ambiguousFields)],
  };
}

function loadMarkdownSections(markdown) {
  const lines = String(markdown || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const sections = [];
  let title = "Nội dung";
  let startLine = 1;
  let buffer = [];
  let fence = null;
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) sections.push({ title, startLine, text });
  };
  lines.forEach((line, index) => {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      buffer.push(line);
      return;
    }
    const heading = !fence && line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flush();
      title = heading[1];
      startLine = index + 1;
      buffer = [];
    }
    buffer.push(line);
  });
  flush();
  return sections;
}

function splitText(text, size = 1200, overlap = 200) {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const chunks = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(start + size, normalized.length);
    if (end < normalized.length) {
      const boundary = normalized.lastIndexOf("\n\n", end - 2);
      if (boundary > start + Math.floor(size / 2)) end = boundary + 2;
    }
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end === normalized.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function buildStarterIndex({ markdown, sourceFile }) {
  const documentId = markdown.match(/^- Mã tài liệu:\s*(.+?)\.?\s*$/m)?.[1];
  const version = markdown.match(/^- Phiên bản:\s*(.+?)\.?\s*$/m)?.[1];
  if (!documentId || !version) {
    throw new Error("Starter guide must contain '- Mã tài liệu: ...' and '- Phiên bản: ...'.");
  }
  const revision = createHash("sha256").update(JSON.stringify({
    markdown,
    sourceFile,
    model: LITE_EMBEDDING_MODEL,
    dimensions: LITE_DIMENSIONS,
    pipelineVersion: 1,
  })).digest("hex");

  const chunks = loadMarkdownSections(markdown).flatMap((section, sectionIndex) =>
    splitText(section.text).map((text, chunkIndex) => ({
      id: `${documentId}:${version}:${sectionIndex + 1}:${chunkIndex + 1}:${revision}`,
      text,
      metadata: {
        documentId,
        version,
        section: section.title,
        startLine: section.startLine,
        revision,
        sourceFile,
        embeddingModel: LITE_EMBEDDING_MODEL,
        visibility: "public",
      },
    })),
  );

  return {
    ids: chunks.map(c => c.id),
    documents: chunks.map(c => c.text),
    metadatas: chunks.map(c => c.metadata),
    embeddings: embedLite(chunks.map(c => c.text)),
  };
}

module.exports = {
  LITE_EMBEDDING_MODEL,
  LITE_CHAT_MODEL,
  LITE_BOOKING_MODEL,
  LITE_DIMENSIONS,
  normalizeVi,
  embedLite,
  answerLite,
  extractBookingLite,
  buildStarterIndex,
};
