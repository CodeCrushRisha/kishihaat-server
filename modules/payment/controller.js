// Payment HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware.
import * as service from "./service.js";

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

// POST /api/payment/init {tranId, totalAmount, productCategory, customer,
// successUrl, failUrl, cancelUrl, valueA?} -> 200 {paymentUrl}
export async function init(req, res) {
  const b = req.body || {};
  const customer = b.customer || {};
  const valid =
    isNonEmptyString(b.tranId) &&
    Number.isFinite(Number(b.totalAmount)) &&
    Number(b.totalAmount) > 0 &&
    isNonEmptyString(b.successUrl) &&
    isNonEmptyString(b.failUrl) &&
    isNonEmptyString(b.cancelUrl) &&
    ["name", "email", "phone", "address"].every((k) => isNonEmptyString(customer[k]));
  if (!valid) return res.status(400).json({ error: "Invalid request." });

  const paymentUrl = await service.initPayment(b);
  res.json({ paymentUrl });
}

// POST /api/payment/validate {valId} -> 200 {valid: boolean}
export async function validate(req, res) {
  const valId = req.body?.valId;
  if (!isNonEmptyString(valId)) {
    return res.status(400).json({ error: "Missing payment validation id." });
  }
  res.json(await service.validatePayment(valId));
}

// POST /api/payment/record {tranId, status: "FAILED" | "CANCELLED"}
//   -> 200 {success: true, order} | 400 | 404
// Used by the client's payment fail/cancel pages.
export async function record(req, res) {
  const tranId = req.body?.tranId;
  const status = req.body?.status;
  if (!isNonEmptyString(tranId) || (status !== "FAILED" && status !== "CANCELLED")) {
    return res.status(400).json({ error: "Invalid request." });
  }
  res.json(await service.recordTerminalOutcome({ tranId, status }));
}

// GET /api/payments?buyerEmail=&operatorEmail=&tranId=&limit=
export async function listPayments(req, res) {
  res.json(
    await service.listPayments({
      buyerEmail: req.query.buyerEmail,
      operatorEmail: req.query.operatorEmail,
      tranId: req.query.tranId,
      limit: req.query.limit,
    })
  );
}
