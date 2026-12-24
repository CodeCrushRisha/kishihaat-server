# KrishiHaat Server

Backend API for **KrishiHaat** — a Bangladeshi platform where buyers pre-order harvest batches directly from farmers (fresh produce, per-kg pricing, district-based delivery, secure payment).

Built with Express (ESM), MongoDB and the Google Gemini API. No framework beyond Express; the Gemini API is called with Node's built-in `fetch`.

## Features

- **Harvest batches API** — serves the `batches` collection to the client.
- **Harvest Assistant chatbot** (`POST /api/ai/chat`) — a friendly AI assistant that answers questions about crops, batches, ordering, delivery, payments and farming **on this platform**, using real open batches loaded from the database.
- **AI batch description writer** (`POST /api/ai/description`) — generates attractive 2–3 sentence marketing copy for a harvest batch.

## Requirements

- Node.js 20+ (global `fetch`)
- MongoDB (local by default, or any Atlas-compatible URI via env vars)
- A Google Gemini API key (for the AI endpoints only)

## Running

```powershell
npm install
npm start          # node index.js
npm run dev        # node --watch index.js (auto-restart on changes)
```

The server listens on `http://localhost:5000` by default.

## Environment variables (`.env`)

| Variable | Description | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key. **Server-side secret — never expose it to the client.** | *(empty → AI endpoints return 503)* |
| `PORT` | HTTP port | `5000` |
| `MONGODB_URI` | MongoDB connection URI | `mongodb://localhost:27017` |
| `MONGODB_DB` | Database name | `kishihaat` |
| `DB_USER` / `DB_PASSWORD` | Legacy Atlas credentials (kept for reference) | — |

The server starts even when MongoDB is unreachable: the connection is established lazily and cached, and endpoints degrade gracefully (empty lists, AI chat without batch recommendations) instead of crashing.

## REST endpoints

### `GET /`

Health check.

```
GET /
→ 200 "kishihaat-server is running"
```

### `GET /api/batches`

Lists harvest batches, newest first.

| Query param | Description | Default |
| --- | --- | --- |
| `status` | Optional status filter (e.g. `open`) | — |
| `limit` | Maximum number of results | `50` |

```
GET /api/batches?status=open&limit=10

→ 200
[
  {
    "_id": "665f...",
    "title": "Fresh Tomato Batch — Cumilla",
    "cropName": "Tomato",
    "district": "Cumilla",
    "pricePerKg": 42,
    "availableKg": 250,
    "harvestDate": "2026-01-10",
    "farmName": "Rahim Farm",
    "status": "open",
    "createdAt": "2026-01-02T08:00:00.000Z"
  }
]

→ 200 []   (when the database is unreachable or no batches match)
```

### `POST /api/ai/chat`

Harvest Assistant chatbot. The last message is the current user question; earlier messages provide conversation history.

```
POST /api/ai/chat
Content-Type: application/json

{
  "messages": [
    { "role": "user", "content": "Do you have tomatoes under 50 taka per kg?" },
    { "role": "assistant", "content": "Let me check the open batches for you." },
    { "role": "user", "content": "Which district are they from?" }
  ]
}

→ 200
{ "reply": "The open tomato batch under ৳50/kg is from Cumilla — ৳42/kg, 250 kg available." }
```

### `POST /api/ai/description`

AI batch description writer.

```
POST /api/ai/description
Content-Type: application/json

{
  "crop": "Tomato",
  "district": "Cumilla",
  "quality": "Grade A, hand-picked",
  "keywords": ["fresh", "pesticide-free"]
}

→ 200
{ "description": "Hand-picked Grade A tomatoes from the farms of Cumilla, bursting with freshness and completely pesticide-free. Order this per-kg harvest batch today and have farm-fresh produce delivered straight to your district." }
```

### Error responses

All errors are JSON: `{ "error": "..." }`.

| Status | Meaning |
| --- | --- |
| `400` | Invalid request body |
| `429` | Gemini free-tier quota reached — retry later |
| `502` | Gemini request failed — retry later |
| `503` | AI not configured (`GEMINI_API_KEY` missing/invalid on the server) |

## The AI feature

The two AI endpoints power the client's **Harvest Assistant** chatbot and **AI batch description writer**:

- **Harvest Assistant** (`POST /api/ai/chat`) — the client sends the chat messages; the server builds a system instruction that scopes the model to KrishiHaat topics (crops, harvest batches, ordering, delivery, payments, farming), keeps answers concise and friendly, and forbids inventing batch details.
- **AI batch description writer** (`POST /api/ai/description`) — the client sends `crop`, `district` and optional `quality`/`keywords`; the server prompts Gemini (acting as a KrishiHaat marketing copywriter) and returns only the description text.

Key security and accuracy points:

- **The Google Gemini API key lives only on this server** (in the server's `.env`, read via `process.env.GEMINI_API_KEY`). The client never receives it and only calls these endpoints.
- **Real open batches from the database are injected into the chat prompt**: before each chat call the server queries the `batches` collection for up to 10 newest `{ status: "open", availableKg: { $gt: 0 } }` batches and appends them as a numbered list under *"Current open harvest batches on KrishiHaat (use these for recommendations)"*. The model can therefore only recommend batches that actually exist, matched by crop, district, quantity and budget. If the database is down, the chat still works with an empty batch list.
- Requests to Gemini use `gemini-2.0-flash` with `temperature: 0.7` and `maxOutputTokens: 1024`, and quota/key problems are mapped to clear JSON errors (429/503) for the client to display.
