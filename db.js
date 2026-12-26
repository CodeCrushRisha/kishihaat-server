import mongoose from "mongoose";

mongoose.connection.on("error", (err) => {
  console.error("[db] connection error:", err.message);
});

/** @type {Promise<typeof mongoose.connection> | null} */
let connecting = null;

export async function connectDb() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  if (!connecting) {
    const uri = process.env.MONGODB_URI || "mongodb://localhost:27017";
    const dbName = process.env.MONGODB_DB || "kishihaat";
    connecting = mongoose
      .connect(uri, {
        dbName,
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
      })
      .then(() => mongoose.connection)
      .catch((err) => {
        connecting = null;
        throw err;
      });
  }
  return connecting;
}