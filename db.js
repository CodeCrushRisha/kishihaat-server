// Shared Mongoose connection.
// The connection is established lazily and cached so every request reuses
// a single socket pool. Startup never waits on (or crashes because of) the
// database: index.js calls connectDb().catch(...) and the services call
// connectDb() before querying so a down database is retried on demand.
import mongoose from "mongoose";

// Surface post-connect errors instead of crashing on an unhandled
// "error" event from the connection.
mongoose.connection.on("error", (err) => {
  console.error("[db] connection error:", err.message);
});

/** @type {Promise<typeof mongoose.connection> | null} */
let connecting = null;

/**
 * Lazily connect to MongoDB via Mongoose and return the connection.
 * The URI is read from the environment on every attempt so the values
 * from dotenv (loaded first in index.js) are always respected.
 * Rejects when the database is unreachable — callers degrade gracefully
 * or surface a 5xx JSON error; the process itself never crashes.
 */
export async function connectDb() {
  if (mongoose.connection.readyState === 1) return mongoose.connection; // already up

  if (!connecting) {
    const uri = process.env.MONGODB_URI || "mongodb://localhost:27017";
    const dbName = process.env.MONGODB_DB || "kishihaat";
    connecting = mongoose
      .connect(uri, {
        dbName,
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
        maxPoolSize: 5,
      })
      .then(() => mongoose.connection)
      .catch((err) => {
        connecting = null; // allow the next call to retry a fresh connection
        throw err;
      });
  }
  return connecting;
}