// Batch HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware.
import * as service from "./service.js";

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;
const isNumeric = (v) => v !== "" && v !== null && v !== undefined && Number.isFinite(Number(v));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => DATE_RE.test(String(v)) && !Number.isNaN(Date.parse(String(v)));

// GET /api/batches?status=&operatorEmail=&cropId=&limit=
export async function listBatches(req, res) {
  res.json(
    await service.listBatches({
      status: req.query.status,
      operatorEmail: req.query.operatorEmail,
      cropId: req.query.cropId,
      limit: req.query.limit,
    })
  );
}

// GET /api/batches/open?limit=&inStock=1
export async function listOpenBatches(req, res) {
  res.json(
    await service.listOpenBatches({ limit: req.query.limit, inStock: req.query.inStock })
  );
}

// GET /api/batches/:id -> 200 Batch | 404 {error: "Batch not found"}
export async function getBatch(req, res) {
  res.json(await service.getBatch(req.params.id));
}

// POST /api/batches {cropId, title, district, harvestDate, totalKg,
//                    pricePerKg, operatorEmail, ...} -> 201 | 400 | 404
export async function createBatch(req, res) {
  const b = req.body || {};
  const valid =
    isNonEmptyString(b.cropId) &&
    isNonEmptyString(b.title) &&
    isNonEmptyString(b.district) &&
    isNonEmptyString(b.operatorEmail) &&
    isDate(b.harvestDate) &&
    isNumeric(b.totalKg) &&
    isNumeric(b.pricePerKg);
  if (!valid) return res.status(400).json({ error: "Invalid request." });
  res.status(201).json(await service.createBatch(b));
}

// PUT /api/batches/:id — open batches only; never changes availableKg/status
export async function updateBatch(req, res) {
  const b = req.body || {};
  if (b.title !== undefined && !isNonEmptyString(b.title)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  if (b.district !== undefined && !isNonEmptyString(b.district)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  if (b.harvestDate !== undefined && !isDate(b.harvestDate)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  for (const key of ["totalKg", "pricePerKg", "minOrderKg", "deliveryCharge"]) {
    if (b[key] !== undefined && !isNumeric(b[key])) {
      return res.status(400).json({ error: "Invalid request." });
    }
  }
  res.json(await service.updateBatch(req.params.id, b));
}

// PUT /api/batches/:id/status {status, operatorEmail?}
//   -> 200 {batch, updatedOrders} | 400 | 403 | 404
export async function changeStatus(req, res) {
  const status = req.body?.status;
  if (!isNonEmptyString(status)) {
    return res.status(400).json({ error: "status is required." });
  }
  res.json(
    await service.changeBatchStatus(req.params.id, {
      status,
      operatorEmail: req.body?.operatorEmail,
    })
  );
}

// DELETE /api/batches/:id -> {success: true} | 400 (has orders) | 404
export async function deleteBatch(req, res) {
  res.json(await service.deleteBatch(req.params.id));
}

// GET /api/batches/stats?operatorEmail=
export async function operatorStats(req, res) {
  res.json(await service.getOperatorStats(req.query.operatorEmail));
}

// GET /api/batches/admin-stats
export async function adminStats(req, res) {
  res.json(await service.getAdminStats());
}
