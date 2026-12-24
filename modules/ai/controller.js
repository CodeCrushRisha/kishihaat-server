// AI HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware (503/429/502 mapping
// happens in the service).
import * as service from "./service.js";

// POST /api/ai/chat {messages: [{role: "user"|"assistant", content}]}
export async function chat(req, res) {
  const body = req.body || {};
  const valid =
    Array.isArray(body.messages) &&
    body.messages.length > 0 &&
    body.messages.every(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0
    );
  if (!valid) return res.status(400).json({ error: "Invalid request." });

  res.json(await service.chat(body.messages));
}

// POST /api/ai/description {crop, district, quality?, keywords?}
export async function description(req, res) {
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
  if (!valid) return res.status(400).json({ error: "Invalid request." });

  res.json(await service.describe({ crop, district, quality, keywords }));
}
