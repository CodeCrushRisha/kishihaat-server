// AI business logic: the Harvest Assistant chatbot and the batch
// description writer, both backed by the Google Gemini API (gemini.js).
// The API key stays on this server; clients only call these endpoints.
// Error mapping mirrors the documented contract:
//   503 missing GEMINI_API_KEY, 429 free-tier limit, 502 other failures.
import { generateContent, GeminiError } from "./gemini.js";
import { connectDb } from "../../db.js";
import Batch from "../batch/model.js";

/** Error carrying an HTTP status for the central error middleware. */
function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Map Gemini failures (and missing configuration) to client-facing errors. */
function mapAiError(err) {
  if (!process.env.GEMINI_API_KEY || err?.status === 401 || err?.status === 403) {
    return httpError(503, "AI is not configured on the server.");
  }
  if (err instanceof GeminiError && err.status === 429) {
    return httpError(
      429,
      "The AI free-tier limit has been reached. Please try again in a little while."
    );
  }
  return httpError(502, "The AI request failed. Please try again.");
}

/** Format a batch harvestDate (Date or string) as "YYYY-MM-DD". */
function formatHarvestDate(value) {
  if (!value) return "n/a";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "n/a" : date.toISOString().slice(0, 10);
}

/**
 * The 10 newest open batches with stock, used to ground the chatbot's
 * recommendations in real data. Returns [] if the database is
 * unreachable so chat still works without recommendations.
 */
async function fetchOpenBatches() {
  try {
    await connectDb();
    return await Batch.find({ status: "open", availableKg: { $gt: 0 } })
      .select("_id title cropName district pricePerKg availableKg harvestDate farmName")
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(10)
      .lean();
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
          }kg, harvest date: ${formatHarvestDate(b.harvestDate)}, farm: ${b.farmName || "n/a"}`
      )
      .join("");
  }
  return base + batchSection;
}

/**
 * Harvest Assistant chatbot. Folds the conversation history into one
 * prompt (the shared Gemini client sends a single user turn) and returns
 * { reply }.
 */
export async function chat(messages) {
  if (!process.env.GEMINI_API_KEY) {
    throw httpError(503, "AI is not configured on the server.");
  }

  const currentQuestion = messages[messages.length - 1].content;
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
    return { reply };
  } catch (err) {
    console.error("[ai] chat request failed:", err.message);
    throw mapAiError(err);
  }
}

/** AI batch description writer -> { description } (2-3 sentences, text only). */
export async function describe({ crop, district, quality, keywords }) {
  if (!process.env.GEMINI_API_KEY) {
    throw httpError(503, "AI is not configured on the server.");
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

  try {
    const description = await generateContent({
      systemInstruction,
      prompt: lines.join("\n"),
    });
    return { description };
  } catch (err) {
    console.error("[ai] description request failed:", err.message);
    throw mapAiError(err);
  }
}
