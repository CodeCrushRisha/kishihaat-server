// KrishiHaat AI router — Harvest Assistant chatbot + AI batch description
// writer. Mounted at /api/ai by index.js. The Google Gemini API key stays
// on this server; clients only ever call these endpoints.
import express from "express";
import { generateContent, GeminiError } from "./gemini.js";
import { getDb } from "../../db.js";

const router = express.Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Always respond with JSON errors so clients can rely on the shape. */
function sendError(res, status, message) {
  res.status(status).json({ error: message });
}

/** Map Gemini failures (and missing configuration) to client-facing errors. */
function sendAiError(res, err) {
  console.error("[ai] request failed:", err.message);
  if (!process.env.GEMINI_API_KEY || err?.status === 401 || err?.status === 403) {
    return sendError(res, 503, "AI is not configured on the server.");
  }
  if (err instanceof GeminiError && err.status === 429) {
    return sendError(
      res,
      429,
      "The AI free-tier limit has been reached. Please try again in a little while."
    );
  }
  return sendError(res, 502, "The AI request failed. Please try again.");
}

/**
 * Load the 10 newest open harvest batches from MongoDB.
 * Returns [] if the database is unreachable so chat still works without
 * recommendations (never crash the endpoint because the DB is down).
 */
async function fetchOpenBatches() {
  try {
    const db = await getDb();
    const batches = await db
      .collection("batches")
      .find(
        { status: "open", availableKg: { $gt: 0 } },
        {
          projection: {
            _id: 1,
            title: 1,
            cropName: 1,
            district: 1,
            pricePerKg: 1,
            availableKg: 1,
            harvestDate: 1,
            farmName: 1,
          },
        }
      )
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(10)
      .toArray();
    return batches.map((b) => ({ ...b, _id: String(b._id) }));
  } catch (err) {
    console.warn("[ai] batches unavailable, continuing without them:", err.message);
    return [];
  }
}

/** Build the system instruction for the Harvest Assistant chatbot. */
async function buildChatSystemInstruction() {
  const base = [
    "You are the Harvest Assistant for KrishiHaat, a friendly Bangladeshi platform where buyers pre-order harvest batches directly from farmers.",
    "KrishiHaat offers fresh produce sold per kilogram, district-based delivery across Bangladesh, and secure payment at checkout.",
    "Answer only about crops, harvest batches, ordering, delivery, payments, and farming topics on this platform.",
    "Be concise and friendly. Write in plain, simple English (Bangla words are fine when natural).",
    "Never invent batch details. Only recommend from the list of batches provided below, matching crop, district, quantity and budget when the user mentions them.",
    "If the user asks about something not covered by the platform or the batch list, say so politely and steer them back to the available harvest batches.",
  ].join(" ");

  const batches = await fetchOpenBatches();
  let batchSection = "\n\nCurrent open harvest batches on KrishiHaat (use these for recommendations):";
  if (batches.length === 0) {
    batchSection +=
      "\nNone available right now — let the user know and offer to help once new batches are listed.";
  } else {
    batchSection += batches
      .map(
        (b, i) =>
          `\n${i + 1}. ${b.title || `${b.cropName} batch`} — crop: ${
            b.cropName || "n/a"
          }, district: ${b.district || "n/a"}, ৳${b.pricePerKg ?? "?"}/kg, available: ${
            b.availableKg ?? "?"
          }kg, harvest date: ${b.harvestDate || "n/a"}, farm: ${b.farmName || "n/a"}`
      )
      .join("");
  }
  return base + batchSection;
}

/** Validate the /chat request body. Returns an error string or null if valid. */
function validateChatBody(body) {
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return "Invalid request.";
  }
  const ok = body.messages.every(
    (m) =>
      m &&
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim().length > 0
  );
  return ok ? null : "Invalid request.";
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// POST /api/ai/chat — Harvest Assistant chatbot.
// Body: { messages: [{ role: "user"|"assistant", content: string }, ...] }
// The last message is the current user question.
router.post("/chat", async (req, res) => {
  const invalid = validateChatBody(req.body);
  if (invalid) return sendError(res, 400, invalid);
  if (!process.env.GEMINI_API_KEY) {
    return sendError(res, 503, "AI is not configured on the server.");
  }

  const { messages } = req.body;
  const currentQuestion = messages[messages.length - 1].content;

  // Fold the conversation history into a single prompt text (the shared
  // Gemini client sends one user turn per request).
  const history = messages
    .slice(0, -1)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n");
  const prompt = history
    ? `Conversation so far:\n${history}\n\nCurrent user question:\n${currentQuestion}`
    : currentQuestion;

  try {
    const systemInstruction = await buildChatSystemInstruction();
    const reply = await generateContent({ systemInstruction, prompt });
    res.json({ reply });
  } catch (err) {
    sendAiError(res, err);
  }
});

// POST /api/ai/description — AI batch description writer.
// Body: { crop, district, quality?, keywords? }
router.post("/description", async (req, res) => {
  const { crop, district, quality, keywords } = req.body || {};
  const valid =
    typeof crop === "string" &&
    crop.trim().length > 0 &&
    typeof district === "string" &&
    district.trim().length > 0 &&
    (quality === undefined || typeof quality === "string") &&
    (keywords === undefined ||
      typeof keywords === "string" ||
      (Array.isArray(keywords) && keywords.every((k) => typeof k === "string")));
  if (!valid) return sendError(res, 400, "Invalid request.");
  if (!process.env.GEMINI_API_KEY) {
    return sendError(res, 503, "AI is not configured on the server.");
  }

  const systemInstruction = [
    "You are a professional marketing copywriter for KrishiHaat, a Bangladeshi platform where buyers pre-order harvest batches directly from farmers.",
    "Write an attractive 2-3 sentence description for a harvest batch.",
    "The description must mention the crop, the district and the quality of the produce.",
    "Return only the description text — no headings, no labels, no quotes, no extra commentary.",
  ].join(" ");

  const lines = [`Crop: ${crop.trim()}`, `District: ${district.trim()}`];
  if (quality && quality.trim()) lines.push(`Quality: ${quality.trim()}`);
  const keywordList = Array.isArray(keywords) ? keywords.join(", ") : keywords;
  if (keywordList && String(keywordList).trim()) {
    lines.push(`Keywords to weave in naturally: ${String(keywordList).trim()}`);
  }
  const prompt = lines.join("\n");

  try {
    const description = await generateContent({ systemInstruction, prompt });
    res.json({ description });
  } catch (err) {
    sendAiError(res, err);
  }
});

export default router;
