// Order HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware.
import * as service from "./service.js";

// GET /api/orders?buyerEmail=&operatorEmail=&batchId=&status=&limit=
export async function listOrders(req, res) {
  res.json(
    await service.listOrders({
      buyerEmail: req.query.buyerEmail,
      operatorEmail: req.query.operatorEmail,
      batchId: req.query.batchId,
      status: req.query.status,
      limit: req.query.limit,
    })
  );
}

// GET /api/orders/tran/:tranId -> 200 Order | 404
export async function getByTran(req, res) {
  res.json(await service.getOrderByTran(req.params.tranId));
}

// POST /api/orders {batchId, buyerName, buyerEmail, buyerPhone,
//                   deliveryDistrict, deliveryAddress, quantityKg}
//   -> 201 {order, paymentUrl} | 400 | 404 | 502 | 503
// The service performs all business validation; the controller only
// requires a JSON object body (a missing batchId must surface as 404).
export async function createOrder(req, res) {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  res.status(201).json(await service.createOrder(body));
}

// PUT /api/orders/:id/cancel {buyerEmail} -> 200 {order} | 400 | 403 | 404
export async function cancelOrder(req, res) {
  res.json(await service.cancelOrder(req.params.id, req.body?.buyerEmail));
}

// PUT /api/orders/:id/confirm {valId} -> 200 {order} | 400 | 404 | 502
export async function confirmOrder(req, res) {
  res.json(await service.confirmOrder(req.params.id, req.body?.valId));
}

// GET /api/orders/stats?buyerEmail=
export async function stats(req, res) {
  res.json(await service.getStats(req.query.buyerEmail));
}

// GET /api/orders/operator-stats?operatorEmail=
export async function operatorStats(req, res) {
  res.json(await service.getOperatorStats(req.query.operatorEmail));
}

// GET /api/orders/admin-stats
export async function adminStats(req, res) {
  res.json(await service.getAdminStats());
}
