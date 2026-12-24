// KrishiHaat server entry point (ESM).
// Loads environment variables first so every other module sees them.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { getDb } from "./db.js"; // shared, cached MongoDB connection
import aiRouter from "./modules/ai/index.js";

const app = express();
const port = process.env.PORT || 5000;

// Middleware: permissive CORS + JSON body parsing.
app.use(cors());
app.use(express.json());

// Health check.
app.get("/", (req, res) => {
  res.send("kishihaat-server is running");
});

// GET /api/batches — list harvest batches, newest first.
//   ?status=open  optional status filter
//   ?limit=50     optional result cap (default 50)
// Degrades to an empty array when the database is unreachable.
app.get("/api/batches", async (req, res) => {
  try {
    const db = await getDb();
    const filter = {};
    if (req.query.status) filter.status = String(req.query.status);

    let limit = parseInt(String(req.query.limit ?? ""), 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 50;

    const batches = await db
      .collection("batches")
      .find(filter)
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(limit)
      .toArray();
    res.json(batches);
  } catch (err) {
    console.warn("[batches] database unavailable, returning []:", err.message);
    res.json([]);
  }
});

// AI endpoints: Harvest Assistant chatbot + AI batch description writer.
app.use("/api/ai", aiRouter);

// JSON error handler — keeps every error response in JSON shape
// (e.g. malformed JSON bodies from express.json()).
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  console.error("[server] error:", err.message);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status === 400 ? "Invalid request." : "Internal server error.",
  });
});

// The server starts even if MongoDB is down — endpoints degrade gracefully.
app.listen(port, () => {
  console.log(`kishihaat-server is running on port ${port}`);
});
