// Crop business logic and Mongoose queries.
// Controllers only validate the body shape; everything else lives here.
import mongoose from "mongoose";
import { connectDb } from "../../db.js";
import Crop from "./model.js";
import Batch from "../batch/model.js";

/** Serialize a document (lean or mongoose) so `_id` travels as a string. */
const serialize = (doc) => {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return { ...plain, _id: String(plain._id) };
};

/** Error carrying an HTTP status for the central error middleware. */
function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** MongoDB duplicate-key (unique name) -> the contract's 400 message. */
function mapWriteError(err) {
  if (err?.code === 11000) {
    return httpError(400, "A crop with this name already exists.");
  }
  return err;
}

/**
 * List crops, newest first.
 * `isActive` is an optional filter: "1" -> active only, "0" -> inactive only.
 * Degrades to [] when the database is unreachable.
 */
export async function listCrops({ isActive } = {}) {
  try {
    await connectDb();
    const filter = {};
    if (String(isActive) === "1") filter.isActive = true;
    else if (String(isActive) === "0") filter.isActive = false;

    const crops = await Crop.find(filter)
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .lean();
    return crops.map(serialize);
  } catch (err) {
    console.warn("[crops] database unavailable, returning []:", err.message);
    return [];
  }
}

/** Create a crop. Duplicate names are rejected with 400. */
export async function createCrop(data) {
  await connectDb();
  try {
    const crop = await Crop.create({
      name: data.name,
      category: data.category,
      image: data.image ?? "",
      season: data.season ?? "",
      description: data.description ?? "",
      // isActive starts true; toggling it is the "make inactive" path.
    });
    return serialize(crop);
  } catch (err) {
    throw mapWriteError(err);
  }
}

/** Update the provided crop fields (including isActive toggles). */
export async function updateCrop(id, data) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Crop not found.");
  await connectDb();

  const patch = {};
  for (const key of ["name", "category", "image", "season", "description", "isActive"]) {
    if (data[key] !== undefined) patch[key] = data[key];
  }

  try {
    const crop = await Crop.findByIdAndUpdate(
      id,
      { $set: patch },
      { new: true, runValidators: true }
    ).lean();
    if (!crop) throw httpError(404, "Crop not found.");
    return serialize(crop);
  } catch (err) {
    if (err.status) throw err;
    throw mapWriteError(err);
  }
}

/**
 * Delete a crop — only when no batch references it, otherwise the client
 * is told to make it inactive instead.
 */
export async function deleteCrop(id) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Crop not found.");
  await connectDb();

  const usedByBatch = await Batch.exists({ cropId: id });
  if (usedByBatch) {
    throw httpError(400, "This crop is used by a batch. Make it inactive instead.");
  }

  const deleted = await Crop.findByIdAndDelete(id);
  if (!deleted) throw httpError(404, "Crop not found.");
  return { success: true };
}
