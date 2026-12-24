import "dotenv/config";
// node --watch server.js
import express from "express";
import multer from "multer";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("सिर्फ़ इमेज फ़ाइल (JPG/PNG/WEBP) अपलोड करें।"));
    }
  },
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const MODEL_NAME = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const DATA_DIR = path.resolve("./data");
const JSON_FILE = path.join(DATA_DIR, "titanium_students.json");
const VALID_OPTIONS = new Set(["A", "B", "C", "D"]);

// फ़ाइल लिखने के लिए सीरियल लॉक (race condition से बचाव)
let writeQueue = Promise.resolve();
function enqueueWrite(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

const answerProperties = {};
const answerRequired = [];
for (let i = 1; i <= 120; i++) {
  const key = `q${i}`;
  answerProperties[key] = {
    type: "STRING",
    enum: ["A", "B", "C", "D"],
    nullable: true,
  };
  answerRequired.push(key);
}

const omrSchema = {
  type: "OBJECT",
  properties: {
    sd: {
      type: "OBJECT",
      properties: {
        sn: { type: "STRING", nullable: true },
        fn: { type: "STRING", nullable: true },
        v: { type: "STRING", nullable: true },
        g: { type: "STRING" },
      },
      required: ["sn", "fn", "v", "g"],
    },
    s_ans: {
      type: "OBJECT",
      properties: answerProperties,
      required: answerRequired,
    },
  },
  required: ["sd", "s_ans"],
};

function normalizeRecord(raw) {
  const sdRaw = raw?.sd || {};
  const ansRaw = raw?.s_ans || {};

  const s_ans = {};
  for (let i = 1; i <= 120; i++) {
    const key = `q${i}`;
    const val =
      typeof ansRaw[key] === "string" ? ansRaw[key].trim().toUpperCase() : null;
    s_ans[key] = VALID_OPTIONS.has(val) ? val : null;
  }

  return {
    sd: {
      sn: sdRaw.sn ?? null,
      fn: sdRaw.fn ?? null,
      v: sdRaw.v ?? null,
      g: "TITANIUM",
    },
    s_ans,
  };
}

async function appendStudentToJsonFile(studentRecord) {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  return enqueueWrite(async () => {
    let payload = { titanium_students: [] };

    if (fs.existsSync(JSON_FILE)) {
      const existingText = await fsp.readFile(JSON_FILE, "utf8");
      if (existingText.trim()) {
        try {
          const parsed = JSON.parse(existingText);
          if (Array.isArray(parsed?.titanium_students)) {
            payload.titanium_students = parsed.titanium_students;
          }
        } catch {
          payload.titanium_students = [];
        }
      }
    }

    payload.titanium_students.push(studentRecord);

    const tempFile = `${JSON_FILE}.tmp`;
    await fsp.writeFile(tempFile, JSON.stringify(payload, null, 2), "utf8");
    await fsp.rename(tempFile, JSON_FILE);

    return payload.titanium_students.length;
  });
}

// डबल स्लैश (//) normalize करने के लिए
app.use((req, res, next) => {
  if (req.url.includes("//")) {
    req.url = req.url.replace(/\/{2,}/g, "/");
  }
  next();
});

app.get("/", (req, res) => {
  res.json({ message: "ok" });
});

app.post("/api/omr/save_json", upload.single("sheet"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "OMR image ('sheet') ज़रूरी है।" });
    }

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: [
        {
          inlineData: {
            mimeType: req.file.mimetype,
            data: req.file.buffer.toString("base64"),
          },
        },
        "इस OMR शीट से छात्र विवरण (sn, fn, v; g हमेशा 'TITANIUM') और q1 से q120 तक के उत्तर निकालें। खाली या डबल-मार्क होने पर null दें।",
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: omrSchema,
        temperature: 0,
      },
    });

    const parsed = JSON.parse(response.text);
    const studentRecord = normalizeRecord(parsed);
    const totalCount = await appendStudentToJsonFile(studentRecord);

    return res.json({
      saved: true,
      file: "data/titanium_students.json",
      total_students: totalCount,
      record: studentRecord,
    });
  } catch (err) {
    console.error("OMR JSON save error:", err);
    return res.status(500).json({
      error: "OMR शीट को JSON फ़ाइल में सेव नहीं किया जा सका।",
      details: err?.message || String(err),
    });
  }
});

// सेव हुई JSON फ़ाइल डाउनलोड करने के लिए
app.get("/api/omr/download", (req, res) => {
  if (!fs.existsSync(JSON_FILE)) {
    return res.status(404).json({ error: "अभी कोई JSON फ़ाइल नहीं बनी है।" });
  }
  return res.download(JSON_FILE, "titanium_students.json", (err) => {
    if (err && !res.headersSent) {
      res.status(500).json({ error: "फ़ाइल डाउनलोड करने में समस्या आई।" });
    }
  });
});

// Multer / JSON error handler
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err) {
    return res.status(400).json({ error: err.message });
  }
  next();
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on http://localhost:${port} using ${MODEL_NAME}`);
});
