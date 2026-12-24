// SSLCommerz gateway integration + the `payments` record book.
// The order service imports these functions directly — no HTTP loop.
// Sandbox by default; set SSLCOMMERZ_IS_SANDBOX=false for production.
import { connectDb } from "../../db.js";
import Payment from "./model.js";
import Order from "../order/model.js";

const SANDBOX_BASE = "https://sandbox.sslcommerz.com";
const LIVE_BASE = "https://securepay.sslcommerz.com";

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

/** Gateway base URL — sandbox unless SSLCOMMERZ_IS_SANDBOX === "false". */
function baseUrl() {
  return process.env.SSLCOMMERZ_IS_SANDBOX === "false"
    ? LIVE_BASE
    : SANDBOX_BASE;
}

/** Store credentials from the environment -> 503 when missing. */
function credentials() {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (!storeId || !storePassword) {
    throw httpError(503, "The payment gateway is not configured yet.");
  }
  return { storeId, storePassword };
}

/**
 * Start an SSLCommerz payment session and return the gateway URL.
 * Posts form-encoded data to /gwprocess/v4/api.php; a SUCCESS response
 * carries `GatewayPageURL`, which is what the buyer is redirected to.
 * @throws {Error} status 503 (not configured) or 502 (gateway failure).
 */
export async function initPayment({
  tranId,
  totalAmount,
  productCategory,
  customer,
  successUrl,
  failUrl,
  cancelUrl,
  valueA,
}) {
  const { storeId, storePassword } = credentials();

  const form = new URLSearchParams();
  form.set("store_id", storeId);
  form.set("store_passwd", storePassword);
  form.set("total_amount", Number(totalAmount).toFixed(2));
  form.set("currency", "BDT");
  form.set("tran_id", String(tranId));
  form.set("success_url", successUrl);
  form.set("fail_url", failUrl);
  form.set("cancel_url", cancelUrl);
  form.set("cus_name", customer?.name ?? "");
  form.set("cus_email", customer?.email ?? "");
  form.set("cus_add1", customer?.address ?? "");
  form.set("cus_add2", customer?.city ?? "");
  form.set("cus_city", customer?.city ?? "");
  form.set("cus_country", "Bangladesh");
  form.set("cus_phone", customer?.phone ?? "");
  form.set("shipping_method", "NO");
  form.set("product_name", "KrishiHaat harvest pre-order");
  form.set("product_category", productCategory || "Harvest batch");
  form.set("product_profile", "non-physical-goods");
  if (valueA !== undefined && valueA !== null && valueA !== "") {
    form.set("value_a", String(valueA));
  }

  let response;
  try {
    response = await fetch(`${baseUrl()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
  } catch (err) {
    throw httpError(502, `Could not reach the payment gateway: ${err.message}`);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON body — handled below via the status check.
  }
  if (data && data.status === "SUCCESS" && data.GatewayPageURL) {
    return data.GatewayPageURL;
  }
  const reason = data?.failedreason || data?.status || `HTTP ${response.status}`;
  throw httpError(502, `Payment gateway error: ${reason}`);
}

/**
 * Verify a payment with the SSLCommerz validator API.
 * @returns {Promise<{valid: boolean, cardType: string}>}
 * @throws {Error} status 503 (not configured) or 502 (gateway failure).
 */
export async function validatePayment(valId) {
  const { storeId, storePassword } = credentials();
  const query = new URLSearchParams({
    val_id: String(valId),
    store_id: storeId,
    store_passwd: storePassword,
    format: "json",
  });

  let response;
  try {
    response = await fetch(`${baseUrl()}/validator/api/validationserverAPI.php?${query}`);
  } catch {
    throw httpError(502, "Could not verify the payment with SSLCommerz.");
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON body -> treated as invalid below.
  }
  const valid = !!data && (data.status === "VALID" || data.status === "VALIDATED");
  return { valid, cardType: data?.cardType || "" };
}

/**
 * Write a row into the `payments` audit collection.
 * Called by the order confirm flow (VALID / FAILED) and by the client's
 * fail/cancel pages via POST /api/payment/record.
 */
export async function recordPayment({
  orderId,
  batchId = null,
  tranId,
  amount = 0,
  status,
  valId = "",
  cardType = "",
  buyerEmail = "",
  operatorEmail = "",
  cropName = "",
}) {
  await connectDb();
  const doc = await Payment.create({
    orderId,
    batchId,
    tranId,
    valId,
    amount,
    currency: "BDT",
    status,
    cardType,
    buyerEmail,
    operatorEmail,
    cropName,
  });
  return serialize(doc);
}

/**
 * Record a terminal FAILED / CANCELLED outcome reported by the client's
 * payment fail/cancel pages: writes a payments row (amount/order/batch
 * taken from the order) and marks the order `failed` — paymentStatus
 * stays `unpaid`.
 * @returns {Promise<{success: true, order: object}>}
 */
export async function recordTerminalOutcome({ tranId, status }) {
  await connectDb();

  const order = await Order.findOne({ tranId: String(tranId) }).lean();
  if (!order) throw httpError(404, "Order not found.");
  if (order.paymentStatus === "paid") {
    throw httpError(400, "This order is already paid.");
  }

  await recordPayment({
    orderId: order._id,
    batchId: order.batchId,
    tranId: order.tranId,
    amount: order.totalAmount,
    status,
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  });

  const updated = await Order.findByIdAndUpdate(
    order._id,
    { $set: { status: "failed" } },
    { new: true }
  ).lean();
  return { success: true, order: serialize(updated) };
}

/**
 * List payments, newest first. Optional filters: buyerEmail, operatorEmail,
 * tranId. Degrades to [] when the database is unreachable.
 */
export async function listPayments({ buyerEmail, operatorEmail, tranId, limit } = {}) {
  try {
    await connectDb();
    const filter = {};
    if (buyerEmail) filter.buyerEmail = String(buyerEmail);
    if (operatorEmail) filter.operatorEmail = String(operatorEmail);
    if (tranId) filter.tranId = String(tranId);

    const payments = await Payment.find(filter)
      .sort({ createdAt: -1, _id: -1 }) // newest first
      .limit(parseLimit(limit))
      .lean();
    return payments.map(serialize);
  } catch (err) {
    console.warn("[payments] database unavailable, returning []:", err.message);
    return [];
  }
}
