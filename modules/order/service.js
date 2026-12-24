// Order business logic: pre-order creation with server-side pricing,
// cancel/confirm payment flows, and the stats aggregations.
// Stock (batch.availableKg) drops ONLY after a validated payment — see
// confirmOrder below.
import mongoose from "mongoose";
import { connectDb } from "../../db.js";
import Order from "./model.js";
import Batch from "../batch/model.js";
import { initPayment, validatePayment, recordPayment } from "../payment/service.js";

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

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

/** Parse a ?limit= query value; falls back when missing/invalid. */
function parseLimit(value, fallback = 50) {
  const limit = parseInt(String(value ?? ""), 10);
  return Number.isFinite(limit) && limit > 0 ? limit : fallback;
}

/** Unique transaction id: "KH" + timestamp + 3 random digits. */
function makeTranId() {
  return `KH${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
}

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
 * List orders, newest first. Optional filters: buyerEmail, operatorEmail,
 * batchId, status. Degrades to [] when the database is unreachable.
 */
export async function listOrders({ buyerEmail, operatorEmail, batchId, status, limit } = {}) {
  try {
    await connectDb();
    const filter = {};
    if (buyerEmail) filter.buyerEmail = String(buyerEmail);
    if (operatorEmail) filter.operatorEmail = String(operatorEmail);
    if (batchId) {
      if (!mongoose.isValidObjectId(batchId)) return [];
      filter.batchId = batchId;
    }
    if (status) filter.status = String(status);

    const orders = await Order.find(filter)
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(parseLimit(limit))
      .lean();
    return orders.map(serialize);
  } catch (err) {
    console.warn("[orders] database unavailable, returning []:", err.message);
    return [];
  }
}

/** Single order by SSLCommerz transaction id -> 404 when missing. */
export async function getOrderByTran(tranId) {
  await connectDb();
  const order = await Order.findOne({ tranId: String(tranId) }).lean();
  if (!order) throw httpError(404, "Order not found.");
  return serialize(order);
}

/**
 * Create a pre-order and start the SSLCommerz payment.
 * All validation and pricing happens here (never trusted from the client):
 *   - batch must exist, be open, in stock and not past its harvest date
 *   - quantity must be a whole number between minOrderKg and availableKg
 *   - delivery details must be complete
 *   - totalAmount = quantityKg * pricePerKg + deliveryCharge
 * The order starts as pending/unpaid; availableKg is untouched here and
 * only drops after a validated payment (confirmOrder).
 * @returns {Promise<{order: object, paymentUrl: string}>}
 */
export async function createOrder(body) {
  const {
    batchId,
    buyerName,
    buyerEmail,
    buyerPhone,
    deliveryDistrict,
    deliveryAddress,
  } = body;
  const quantityKg = Number(body.quantityKg);

  // --- batch must exist and be orderable -------------------------------
  if (!mongoose.isValidObjectId(batchId)) throw httpError(404, "Batch not found.");
  await connectDb();
  const batch = await Batch.findById(batchId).lean();
  if (!batch) throw httpError(404, "Batch not found.");
  if (batch.status !== "open") {
    throw httpError(400, "This batch is no longer open for pre-orders.");
  }
  if (!(batch.availableKg > 0)) throw httpError(400, "This batch is sold out.");
  // Orders close on the harvest day: reject once that date is behind us.
  const today = new Date().toISOString().slice(0, 10);
  const harvestDay = batch.harvestDate
    ? new Date(batch.harvestDate).toISOString().slice(0, 10)
    : "";
  if (!harvestDay || harvestDay < today) {
    throw httpError(400, "The harvest date has passed.");
  }

  // --- quantity rules ---------------------------------------------------
  if (!Number.isInteger(quantityKg)) {
    throw httpError(400, "Quantity must be a whole number.");
  }
  const minOrderKg = batch.minOrderKg ?? 1;
  if (quantityKg < minOrderKg) {
    throw httpError(400, `Minimum order is ${minOrderKg} kg.`);
  }
  if (quantityKg > batch.availableKg) {
    throw httpError(400, `Only ${batch.availableKg} kg is available.`);
  }

  // --- buyer + delivery details ----------------------------------------
  if (!isNonEmptyString(buyerName) || !isNonEmptyString(buyerEmail)) {
    throw httpError(400, "Invalid request.");
  }
  if (![buyerPhone, deliveryDistrict, deliveryAddress].every(isNonEmptyString)) {
    throw httpError(400, "Please fill in all delivery details.");
  }

  // --- price is always recalculated server-side -------------------------
  const totalAmount = quantityKg * batch.pricePerKg + (batch.deliveryCharge ?? 0);
  const tranId = makeTranId();

  const order = await Order.create({
    batchId: batch._id,
    batchTitle: batch.title ?? "",
    cropName: batch.cropName ?? "",
    image: batch.image ?? "",
    harvestDate: batch.harvestDate, // snapshot (Mixed)
    operatorEmail: batch.operatorEmail ?? "",
    farmName: batch.farmName ?? "",
    buyerName,
    buyerEmail,
    buyerPhone,
    deliveryAddress,
    deliveryDistrict,
    quantityKg,
    pricePerKg: batch.pricePerKg ?? 0,
    deliveryCharge: batch.deliveryCharge ?? 0,
    totalAmount,
    status: "pending",
    paymentStatus: "unpaid",
    tranId,
  });

  // --- open the SSLCommerz session -------------------------------------
  let paymentUrl;
  try {
    const clientBase = (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/+$/, "");
    paymentUrl = await initPayment({
      tranId,
      totalAmount,
      productCategory: batch.category || batch.cropName || "Harvest batch",
      customer: {
        name: buyerName,
        email: buyerEmail,
        phone: buyerPhone,
        address: deliveryAddress,
        city: deliveryDistrict,
      },
      successUrl: `${clientBase}/payment/success?tranId=${encodeURIComponent(tranId)}`,
      failUrl: `${clientBase}/payment/fail?tranId=${encodeURIComponent(tranId)}`,
      cancelUrl: `${clientBase}/payment/cancel?tranId=${encodeURIComponent(tranId)}`,
      valueA: String(order._id),
    });
  } catch (err) {
    // The gateway never opened — drop the orphaned pending order and
    // surface the payment error (503 when credentials are missing).
    await Order.deleteOne({ _id: order._id }).catch(() => {});
    throw httpError(err.status || 502, err.message || "The payment gateway could not be reached.");
  }

  return { order: serialize(order), paymentUrl };
}

/**
 * Cancel an order — owner-only (matched by buyerEmail) and only while it
 * is still pending + unpaid. Stock was never reserved at creation, so
 * nothing is restored here.
 */
export async function cancelOrder(id, buyerEmail) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Order not found.");
  await connectDb();

  const order = await Order.findById(id).lean();
  if (!order) throw httpError(404, "Order not found.");
  if (!isNonEmptyString(buyerEmail) || order.buyerEmail !== String(buyerEmail)) {
    throw httpError(403, "You are not allowed to cancel this order.");
  }
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw httpError(400, "Only unpaid pending orders can be cancelled.");
  }

  const updated = await Order.findByIdAndUpdate(
    id,
    { $set: { status: "cancelled" } },
    { new: true }
  ).lean();
  return { order: serialize(updated) };
}

/**
 * Confirm an order after the buyer returned from SSLCommerz.
 *   - already paid -> idempotent 200 {order}
 *   - invalid validation -> payments row (FAILED) + order failed -> 400
 *   - valid but not enough stock left -> payments row (FAILED) +
 *     order failed -> 400
 *   - valid -> payments row (VALID), order confirmed + paid, and ONLY NOW
 *     batch.availableKg is decremented (guarded, atomic).
 */
export async function confirmOrder(id, valId) {
  if (!isNonEmptyString(valId)) {
    throw httpError(400, "Missing payment validation id.");
  }
  if (!mongoose.isValidObjectId(id)) throw httpError(404, "Order not found.");
  await connectDb();

  const order = await Order.findById(id).lean();
  if (!order) throw httpError(404, "Order not found.");
  if (order.paymentStatus === "paid") return serialize(order); // idempotent

  // Verify the transaction with SSLCommerz (502 on gateway problems).
  let validation;
  try {
    validation = await validatePayment(valId.trim());
  } catch {
    throw httpError(502, "Could not verify the payment with SSLCommerz.");
  }

  const paymentRow = {
    orderId: order._id,
    batchId: order.batchId,
    tranId: order.tranId,
    amount: order.totalAmount,
    valId: valId.trim(),
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  };

  if (!validation.valid) {
    await recordPayment({ ...paymentRow, status: "FAILED" });
    await Order.updateOne({ _id: order._id }, { $set: { status: "failed" } });
    throw httpError(400, "Payment validation failed.");
  }

  // Reserve stock atomically — only if enough is still available.
  const reserved = await Batch.updateOne(
    { _id: order.batchId, availableKg: { $gte: order.quantityKg } },
    { $inc: { availableKg: -order.quantityKg } }
  );
  if (reserved.modifiedCount !== 1) {
    await recordPayment({ ...paymentRow, status: "FAILED", cardType: validation.cardType });
    await Order.updateOne({ _id: order._id }, { $set: { status: "failed" } });
    throw httpError(400, "Not enough stock left for this order.");
  }

  await recordPayment({ ...paymentRow, status: "VALID", cardType: validation.cardType });
  const updated = await Order.findByIdAndUpdate(
    id,
    { $set: { status: "confirmed", paymentStatus: "paid", paidAt: new Date() } },
    { new: true }
  ).lean();
  return serialize(updated);
}

// ---------------------------------------------------------------------------
// Stats (MongoDB aggregation pipelines)
// ---------------------------------------------------------------------------

/**
 * Buyer stats: {totalOrders, pendingOrders, confirmedOrders, totalSpent,
 * chart} where chart = amount spent per month over the last 6 months
 * (paid orders only, zero-filled). Degrades to zeros when the DB is down.
 */
export async function getStats(buyerEmail) {
  try {
    await connectDb();
    const match = buyerEmail ? { buyerEmail: String(buyerEmail) } : {};

    const [totals] = await Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          pendingOrders: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
          confirmedOrders: { $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] } },
          totalSpent: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0] },
          },
        },
      },
    ]);

    const monthly = await Order.aggregate([
      { $match: { ...match, paymentStatus: "paid", createdAt: { $gte: sixMonthsAgo() } } },
      {
        $group: {
          _id: { $dateToString: { format: "%m", date: "$createdAt" } },
          spent: { $sum: "$totalAmount" },
        },
      },
    ]);
    const byMonth = Object.fromEntries(monthly.map((row) => [row._id, row.spent]));

    return {
      totalOrders: totals?.totalOrders ?? 0,
      pendingOrders: totals?.pendingOrders ?? 0,
      confirmedOrders: totals?.confirmedOrders ?? 0,
      totalSpent: totals?.totalSpent ?? 0,
      chart: fillMonths(byMonth),
    };
  } catch (err) {
    console.warn("[orders] stats unavailable, returning zeros:", err.message);
    return {
      totalOrders: 0,
      pendingOrders: 0,
      confirmedOrders: 0,
      totalSpent: 0,
      chart: fillMonths({}),
    };
  }
}

/**
 * Operator stats: {totalOrders, buyers, paidRevenue, chart} where buyers =
 * distinct buyerEmail count and chart = revenue per batch (top 5, paid),
 * labels truncated to ~18 chars.
 */
export async function getOperatorStats(operatorEmail) {
  try {
    await connectDb();
    const match = operatorEmail ? { operatorEmail: String(operatorEmail) } : {};

    const [totals] = await Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          buyers: { $addToSet: "$buyerEmail" },
          paidRevenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0] },
          },
        },
      },
    ]);

    const chart = await Order.aggregate([
      { $match: { ...match, paymentStatus: "paid" } },
      {
        $group: {
          _id: "$batchId",
          title: { $first: "$batchTitle" },
          revenue: { $sum: "$totalAmount" },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 5 },
      { $project: { _id: 0, title: 1, value: "$revenue" } },
    ]);

    return {
      totalOrders: totals?.totalOrders ?? 0,
      buyers: totals?.buyers?.length ?? 0,
      paidRevenue: totals?.paidRevenue ?? 0,
      chart: chart.map((row) => ({ label: truncateTitle(row.title), value: row.value })),
    };
  } catch (err) {
    console.warn("[orders] operator stats unavailable, returning zeros:", err.message);
    return { totalOrders: 0, buyers: 0, paidRevenue: 0, chart: [] };
  }
}

/**
 * Admin stats: {totalOrders, paidOrders, revenue, chart} where chart =
 * revenue per month over the last 6 months (paid orders, zero-filled).
 */
export async function getAdminStats() {
  try {
    await connectDb();

    const [totals] = await Order.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          revenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0] },
          },
        },
      },
    ]);

    const monthly = await Order.aggregate([
      { $match: { paymentStatus: "paid", createdAt: { $gte: sixMonthsAgo() } } },
      {
        $group: {
          _id: { $dateToString: { format: "%m", date: "$createdAt" } },
          revenue: { $sum: "$totalAmount" },
        },
      },
    ]);
    const byMonth = Object.fromEntries(monthly.map((row) => [row._id, row.revenue]));

    return {
      totalOrders: totals?.totalOrders ?? 0,
      paidOrders: totals?.paidOrders ?? 0,
      revenue: totals?.revenue ?? 0,
      chart: fillMonths(byMonth),
    };
  } catch (err) {
    console.warn("[orders] admin stats unavailable, returning zeros:", err.message);
    return { totalOrders: 0, paidOrders: 0, revenue: 0, chart: fillMonths({}) };
  }
}
