// Admin business logic: user management (list + operator verification)
// plus read-only platform analytics that aggregate across collections.
// Every count uses MongoDB aggregation pipelines ($match/$group/$sum).
import mongoose from "mongoose";
import { connectDb } from "../../db.js";
import User from "./model.js";
import Batch from "../batch/model.js";
import Order from "../order/model.js";
import Payment from "../payment/model.js";
import * as batchStats from "../batch/service.js";
import * as orderStats from "../order/service.js";

/** Serialize a document (lean or mongoose) so `_id` travels as a string. */
const serialize = (doc) => {
  const plain = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return { ...plain, _id: String(plain._id) };
};

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * All accounts for Manage Users, newest first.
 * @param {string} [role] optional role filter (user | operator | admin)
 */
export async function listUsers({ role } = {}) {
  try {
    await connectDb();
    const filter = {};
    if (role && ["user", "operator", "admin"].includes(String(role))) {
      filter.role = String(role);
    }
    const users = await User.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .lean();
    return users.map(serialize);
  } catch (err) {
    console.warn("[admin] users unavailable, returning []:", err.message);
    return [];
  }
}

/** Verify / unverify an operator account (only operators can be verified). */
export async function setUserVerified(id, isVerified) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "User not found.");
  await connectDb();

  const user = await User.findById(id).lean();
  if (!user) throw httpError(404, "User not found.");
  if (user.role !== "operator") {
    throw httpError(400, "Only operator accounts can be verified.");
  }

  const updated = await User.findByIdAndUpdate(
    id,
    { $set: { isVerified: isVerified === true } },
    { new: true }
  ).lean();
  return serialize(updated);
}

/** Admin overview user counters — $match / $group / $sum in one pipeline. */
export async function getUserCounts() {
  try {
    await connectDb();
    const [row] = await User.aggregate([
      {
        $group: {
          _id: null,
          totalUsers: { $sum: 1 },
          totalOperators: {
            $sum: { $cond: [{ $eq: ["$role", "operator"] }, 1, 0] },
          },
          pendingVerifications: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$role", "operator"] },
                    { $ne: ["$isVerified", true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);
    return {
      totalUsers: row?.totalUsers ?? 0,
      totalOperators: row?.totalOperators ?? 0,
      pendingVerifications: row?.pendingVerifications ?? 0,
    };
  } catch (err) {
    console.warn("[admin] user counts unavailable:", err.message);
    return { totalUsers: 0, totalOperators: 0, pendingVerifications: 0 };
  }
}

/** Read-only list of every batch (Admin → All Batches). */
export async function listAllBatches() {
  try {
    await connectDb();
    const batches = await Batch.find({})
      .sort({ createdAt: -1, _id: -1 })
      .limit(500)
      .lean();
    return batches.map(serialize);
  } catch (err) {
    console.warn("[admin] batches unavailable, returning []:", err.message);
    return [];
  }
}

/** Read-only list of every SSLCommerz transaction (Admin → Transactions). */
export async function listAllPayments({ limit } = {}) {
  try {
    await connectDb();
    const cap = Number(limit);
    const payments = await Payment.find({})
      .sort({ createdAt: -1, _id: -1 })
      .limit(Number.isFinite(cap) && cap > 0 ? cap : 500)
      .lean();
    return payments.map(serialize);
  } catch (err) {
    console.warn("[admin] payments unavailable, returning []:", err.message);
    return [];
  }
}

/**
 * GET /api/admin/stats — one combined payload for the admin overview:
 *   { users, batches, orders } where batches/orders come from the
 *   aggregation pipelines of their own modules.
 */
export async function getAdminStats() {
  const [users, batches, orders] = await Promise.all([
    getUserCounts(),
    batchStats.getAdminStats(),
    orderStats.getAdminStats(),
  ]);
  return { users, batches, orders };
}
