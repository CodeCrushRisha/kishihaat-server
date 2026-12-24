// Google Gemini REST API client.
// Uses the global fetch built into Node 20+ — no extra npm dependencies.

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";

/**
 * Typed error for Gemini failures. The `status` property lets the router
 * map the failure to the correct HTTP status code:
 *   429 -> free-tier quota exhausted
 *   401/403 -> API key problem (missing, invalid or forbidden)
 *   other -> generic upstream failure
 */
export class GeminiError extends Error {
  constructor(message, status = 502, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "GeminiError";
    this.status = status;
  }
}

/**
 * Map a Gemini HTTP error response to a typed status code.
 * Gemini reports quota problems as 429 / RESOURCE_EXHAUSTED and key
 * problems as 401 or 403 / UNAUTHENTICATED or PERMISSION_DENIED.
 */
function mapGeminiStatus(httpStatus, payload) {
  const apiStatus = payload?.error?.status;
  if (httpStatus === 429 || apiStatus === "RESOURCE_EXHAUSTED") return 429;
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    apiStatus === "UNAUTHENTICATED" ||
    apiStatus === "PERMISSION_DENIED"
  ) {
    return 401;
  }
  return 502;
}

/**
 * Call the Gemini API and return the generated text.
 *
 * @param {object} options
 * @param {string} [options.systemInstruction] - System prompt guiding the model.
 * @param {string} options.prompt - The user message to send.
 * @returns {Promise<string>} Concatenated response text.
 * @throws {GeminiError} Typed error whose `status` the router can map.
 */
export async function generateContent({ systemInstruction, prompt } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError("GEMINI_API_KEY is not set on the server.", 401);
  }
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new GeminiError("A non-empty prompt is required.", 400);
  }

  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
  };
  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  let response;
  try {
    response = await fetch(`${GEMINI_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    // Network-level failure (offline, DNS, timeout, ...).
    throw new GeminiError(`Could not reach Gemini: ${err.message}`, 502, err);
  }

  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // Non-JSON error body; ignore and use the HTTP status alone.
    }
    const status = mapGeminiStatus(response.status, payload);
    const detail = payload?.error?.message || response.statusText || "unknown error";
    throw new GeminiError(`Gemini API error ${response.status}: ${detail}`, status);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new GeminiError("Gemini returned an unreadable response.", 502, err);
  }

  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    // e.g. empty candidates when the prompt was blocked by safety filters.
    throw new GeminiError("Gemini returned no content.", 502);
  }
  const text = parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  if (!text.trim()) {
    throw new GeminiError("Gemini returned empty content.", 502);
  }
  return text;
}
