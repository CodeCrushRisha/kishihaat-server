// Shared MongoDB helper.
// The client promise is cached so every request reuses one connection.
// Kept in its own file (instead of index.js) so both index.js and the AI
// module can use it without circular imports.
import { MongoClient } from "mongodb";

/** @type {Promise<import("mongodb").MongoClient> | null} */
let clientPromise = null;

/**
 * Lazily connect to MongoDB and return the database handle.
 * Connection settings are read from the environment on every call so the
 * values from dotenv (loaded first in index.js) are always respected.
 * Throws if the database is unreachable — callers must degrade gracefully.
 */
export async function getDb() {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017";
  const dbName = process.env.MONGODB_DB || "kishihaat";

  if (!clientPromise) {
    const client = new MongoClient(uri, {
      // Fail fast when the DB is down so endpoints can return empty results.
      serverSelectionTimeoutMS: 5000,
    });
    clientPromise = client.connect().catch((err) => {
      // Allow the next request to retry a fresh connection.
      clientPromise = null;
      throw err;
    });
  }

  const client = await clientPromise;
  return client.db(dbName);
}
