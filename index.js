// KrishiHaat server entry point (ESM) — app wiring only.
// Loads environment variables first so every other module sees them,
// then connects middleware, feature routers and the error handler.
import "dotenv/config";
import express from "express";
import cors from "cors";
import { connectDb } from "./db.js";
import cropRouter from "./modules/crop/route.js";
import batchRouter from "./modules/batch/route.js";
import orderRouter from "./modules/order/route.js";
import paymentRouter from "./modules/payment/route.js";
import aiRouter from "./modules/ai/route.js";

const app = express();
const port = process.env.PORT || 5000;

// Middleware: permissive CORS + JSON body parsing.
app.use(cors());
app.use(express.json());

// Health check.
app.get("/", (req, res) => {
  res.send("kishihaat-server is running");
});

// Feature routers (each module owns its model/service/controller/route).
app.use("/api/crops", cropRouter);
app.use("/api/batches", batchRouter);
app.use("/api/orders", orderRouter);
// The payment router serves both path prefixes from the client contract:
// /api/payment/init|validate|record and the GET /api/payments list.
app.use("/api/payment", paymentRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/ai", aiRouter);

// Unknown routes still answer in the shared JSON error shape.
app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

// JSON error handler — every failure is `{ "error": "message" }` with a
// proper status. Services attach `err.status`; anything else is a 500.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  const safe = status >= 400 && status < 600 ? status : 500;
  console.error("[server] error:", err.message);
  res.status(safe).json({
    error: safe === 500 ? "Internal server error." : err.message || "Request failed.",
  });
});

// Connect to MongoDB in the background — the server starts (and stays up)
// even when the database is down; endpoints degrade gracefully instead.
connectDb()
  .then(() => console.log("[db] connected"))
  .catch((err) => console.warn("[db] MongoDB unavailable, starting anyway:", err.message));

app.listen(port, () => {
  console.log(`kishihaat-server is running on port ${port}`);
});

export default app;
