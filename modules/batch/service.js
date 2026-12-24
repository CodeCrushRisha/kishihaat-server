// Batch business logic: CRUD with crop linkage, the strictly limited
// status lifecycle (with cascades onto orders), and the aggregation stats.
import mongoose from "mongoose";
import { connectDb } from "../../db.js";
import Batch from "./model.js";
import Crop from "../crop/model.js";
import Order from "../order/model.js";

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

/** Parse a ?limit= query value; falls back when missing/invalid. */
function parseLimit(value, fallback = 50) {
  const limit = parseInt(String(value ?? ""), 10);
  return Number.isFinite(limit) && limit > 0 ? limit : fallback;
}

// Allowed status transitions — `delivered` and `cancelled` are final.
const STATUS_TRANSITIONS = {
  open: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
};

// ---------------------------------------------------------------------------
// Month helpers for the stats charts (UTC calendar months, oldest first)
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** [{ key: "08", label: "Aug" }, ...] for the last 6 calendar months. */
function last6Months() {
  const now = new Date();
  const out = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({
      key: String(d.getUTCMonth() + 1).padStart(2, "0"),
      label: MONTH_NAMES[d.getUTCMonth()],
    });
  }
  return out;
}

/** First day of the oldest month in the 6-month window. */
function sixMonthsAgo() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
}

/** Turn { "08": 3 } into [{label: "Aug", value: 3}, ...] with zero months. */
function fillMonths(counts) {
  return last6Months().map(({ key, label }) => ({ label, value: counts[key] ?? 0 }));
}

/** Labels on charts are batch titles truncated to ~18 chars. */
function truncateTitle(title, max = 18) {
  const t = String(title || "");
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * List batches, newest first. Optional filters: status, operatorEmail,
 * cropId. Degrades to [] when the database is unreachable.
 */
export async function listBatches({ status, operatorEmail, cropId, limit } = {}) {
  try {
    await connectDb();
    const filter = {};
    if (status) filter.status = String(status);
    if (operatorEmail) filter.operatorEmail = String(operatorEmail);
    if (cropId) {
      if (!mongoose.isValidObjectId(cropId)) return [];
      filter.cropId = cropId;
    }

    const batches = await Batch.find(filter)
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(parseLimit(limit))
      .lean();
    return batches.map(serialize);
  } catch (err) {
    console.warn("[batches] database unavailable, returning []:", err.message);
    return [];
  }
}

/** Open batches for the marketplace grid; ?inStock=1 also requires stock. */
export async function listOpenBatches({ limit, inStock } = {}) {
  try {
    await connectDb();
    const filter = { status: "open" };
    if (String(inStock) === "1") filter.availableKg = { $gt: 0 };

    const batches = await Batch.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(parseLimit(limit))
      .lean();
    return batches.map(serialize);
  } catch (err) {
    console.warn("[batches] database unavailable, returning []:", err.message);
    return [];
  }
}

/** Single batch by id -> 404 "Batch not found." when missing. */
export async function getBatch(id) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Batch not found.");
  await connectDb();
  const batch = await Batch.findById(id).lean();
  if (!batch) throw httpError(404, "Batch not found.");
  return serialize(batch);
}

/**
 * Create a batch. The crop must exist and be active; cropName and category
 * are copied FROM the crop (never trusted from the client). availableKg
 * starts equal to totalKg with status "open".
 */
export async function createBatch(body) {
  if (!mongoose.isValidObjectId(body.cropId)) throw httpError(404, "Crop not found.");
  await connectDb();

  const crop = await Crop.findById(body.cropId).lean();
  if (!crop) throw httpError(404, "Crop not found.");
  if (crop.isActive === false) throw httpError(400, "This crop is inactive.");

  const totalKg = Number(body.totalKg);
  const batch = await Batch.create({
    title: body.title,
    cropId: crop._id,
    cropName: crop.name, // copied from the crop
    category: crop.category, // copied from the crop
    description: body.description ?? "",
    image: body.image ?? "",
    district: body.district,
    harvestDate: body.harvestDate, // "YYYY-MM-DD" cast to Date by Mongoose
    totalKg,
    availableKg: totalKg,
    pricePerKg: Number(body.pricePerKg),
    minOrderKg: body.minOrderKg !== undefined ? Number(body.minOrderKg) : 1,
    deliveryCharge: body.deliveryCharge !== undefined ? Number(body.deliveryCharge) : 0,
    status: "open",
    operatorEmail: body.operatorEmail ?? "",
    operatorName: body.operatorName ?? "",
    farmName: body.farmName ?? "",
  });
  return serialize(batch);
}

/**
 * Edit a batch — only while it is open, and totalKg may never drop below
 * the kg already sold. `availableKg` and `status` are never touched here.
 */
export async function updateBatch(id, body) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Batch not found.");
  await connectDb();

  const batch = await Batch.findById(id).lean();
  if (!batch) throw httpError(404, "Batch not found.");
  if (batch.status !== "open") {
    throw httpError(400, "Only open batches can be edited.");
  }

  const NUMERIC = ["totalKg", "pricePerKg", "minOrderKg", "deliveryCharge"];
  const patch = {};
  for (const key of [
    "title", "description", "image", "district", "harvestDate",
    "totalKg", "pricePerKg", "minOrderKg", "deliveryCharge",
    "operatorName", "farmName",
  ]) {
    if (body[key] === undefined) continue;
    patch[key] = NUMERIC.includes(key) ? Number(body[key]) : body[key];
  }

  if (patch.totalKg !== undefined) {
    const soldKg = batch.totalKg - batch.availableKg; // kg already sold
    if (patch.totalKg < soldKg) {
      throw httpError(400, "totalKg cannot be lower than the kg already sold.");
    }
  }

  const updated = await Batch.findByIdAndUpdate(
    id,
    { $set: patch }, // availableKg / status deliberately excluded
    { new: true, runValidators: true }
  ).lean();
  return serialize(updated);
}

/**
 * Strict status lifecycle with order side effects:
 *   open -> dispatched | cancelled,  dispatched -> delivered
 * The batch operator may be enforced via `operatorEmail` in the body.
 * Returns { batch, updatedOrders } where updatedOrders counts the orders
 * changed by the cascade.
 */
export async function changeBatchStatus(id, { status, operatorEmail } = {}) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Batch not found.");
  await connectDb();

  const batch = await Batch.findById(id).lean();
  if (!batch) throw httpError(404, "Batch not found.");

  // Owner check: the request may carry the operator's email.
  if (operatorEmail && String(operatorEmail) !== batch.operatorEmail) {
    throw httpError(403, "You can only manage your own batches.");
  }

  const allowed = STATUS_TRANSITIONS[batch.status] || [];
  if (!allowed.includes(status)) {
    throw httpError(400, "This status change is not allowed.");
  }

  const updated = await Batch.findByIdAndUpdate(
    id,
    { $set: { status } },
    { new: true }
  ).lean();

  // Cascade the transition onto this batch's orders.
  let updatedOrders = 0;
  if (status === "dispatched") {
    updatedOrders = (
      await Order.updateMany(
        { batchId: batch._id, status: "confirmed" },
        { $set: { status: "dispatched" } }
      )
    ).modifiedCount;
  } else if (status === "delivered") {
    updatedOrders = (
      await Order.updateMany(
        { batchId: batch._id, status: { $in: ["confirmed", "dispatched"] } },
        { $set: { status: "delivered" } }
      )
    ).modifiedCount;
  } else if (status === "cancelled") {
    // Paid confirmed orders go to refund_pending; stock is untouched.
    updatedOrders = (
      await Order.updateMany(
        { batchId: batch._id, status: "confirmed" },
        { $set: { status: "cancelled", paymentStatus: "refund_pending" } }
      )
    ).modifiedCount;
  }

  return { batch: serialize(updated), updatedOrders };
}

/**
 * Delete a batch — refused while any confirmed/dispatched/delivered order
 * references it (cancel instead).
 */
export async function deleteBatch(id) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Batch not found.");
  await connectDb();

  const batch = await Batch.findById(id).lean();
  if (!batch) throw httpError(404, "Batch not found.");

  const hasOrders = await Order.exists({
    batchId: batch._id,
    status: { $in: ["confirmed", "dispatched", "delivered"] },
  });
  if (hasOrders) {
    throw httpError(400, "Cannot delete a batch with confirmed orders. Cancel it instead.");
  }

  await Batch.deleteOne({ _id: batch._id });
  return { success: true };
}

// ---------------------------------------------------------------------------
// Stats (MongoDB aggregation pipelines)
// ---------------------------------------------------------------------------

/**
 * Operator stats: {totalBatches, openBatches, soldKg, revenue, chart}.
 * chart = top 5 batches by sold kg (paid orders only), labels truncated.
 * Degrades to zeros when the database is unreachable.
 */
export async function getOperatorStats(operatorEmail) {
  try {
    await connectDb();
    const match = operatorEmail ? { operatorEmail: String(operatorEmail) } : {};

    // Batch counts straight from the batches collection.
    const [counts] = await Batch.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalBatches: { $sum: 1 },
          openBatches: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
        },
      },
    ]);

    // Sold kg + revenue from this operator's paid orders.
    const [sold] = await Order.aggregate([
      { $match: { ...match, paymentStatus: "paid" } },
      {
        $group: {
          _id: null,
          soldKg: { $sum: "$quantityKg" },
          revenue: { $sum: "$totalAmount" },
        },
      },
    ]);

    // Chart: sold kg per batch (top 5) — $lookup pulls the batch title.
    const chart = await Order.aggregate([
      { $match: { ...match, paymentStatus: "paid" } },
      {
        $lookup: {
          from: "batches",
          localField: "batchId",
          foreignField: "_id",
          as: "batch",
        },
      },
      { $unwind: { path: "$batch", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: "$batchId",
          title: { $first: { $ifNull: ["$batch.title", "$batchTitle"] } },
          soldKg: { $sum: "$quantityKg" },
        },
      },
      { $sort: { soldKg: -1 } },
      { $limit: 5 },
      { $project: { _id: 0, title: 1, value: "$soldKg" } },
    ]);

    return {
      totalBatches: counts?.totalBatches ?? 0,
      openBatches: counts?.openBatches ?? 0,
      soldKg: sold?.soldKg ?? 0,
      revenue: sold?.revenue ?? 0,
      chart: chart.map((row) => ({ label: truncateTitle(row.title), value: row.value })),
    };
  } catch (err) {
    console.warn("[batches] stats unavailable, returning zeros:", err.message);
    return { totalBatches: 0, openBatches: 0, soldKg: 0, revenue: 0, chart: [] };
  }
}

/**
 * Admin stats: {totalBatches, openBatches, totalKg, soldKg, chart}.
 * chart = batches created per month over the last 6 months (zero-filled).
 */
export async function getAdminStats() {
  try {
    await connectDb();

    const [counts] = await Batch.aggregate([
      {
        $group: {
          _id: null,
          totalBatches: { $sum: 1 },
          openBatches: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
          totalKg: { $sum: "$totalKg" },
        },
      },
    ]);

    const [sold] = await Order.aggregate([
      { $match: { paymentStatus: "paid" } },
      { $group: { _id: null, soldKg: { $sum: "$quantityKg" } } },
    ]);

    const monthly = await Batch.aggregate([
      { $match: { createdAt: { $gte: sixMonthsAgo() } } },
      {
        $group: {
          _id: { $dateToString: { format: "%m", date: "$createdAt" } },
          count: { $sum: 1 },
        },
      },
    ]);
    const byMonth = Object.fromEntries(monthly.map((row) => [row._id, row.count]));

    return {
      totalBatches: counts?.totalBatches ?? 0,
      openBatches: counts?.openBatches ?? 0,
      totalKg: counts?.totalKg ?? 0,
      soldKg: sold?.soldKg ?? 0,
      chart: fillMonths(byMonth),
    };
  } catch (err) {
    console.warn("[batches] admin stats unavailable, returning zeros:", err.message);
    return {
      totalBatches: 0,
      openBatches: 0,
      totalKg: 0,
      soldKg: 0,
      chart: fillMonths({}),
    };
  }
}
