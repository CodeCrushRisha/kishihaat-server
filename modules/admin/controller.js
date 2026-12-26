// Admin HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware.
import * as service from "./service.js";

const isBoolean = (v) => typeof v === "boolean";

// GET /api/admin/users?role= -> 200 [User]
export async function listUsers(req, res) {
  res.json(await service.listUsers({ role: req.query.role }));
}

// PATCH /api/admin/users/:id/verify {isVerified} -> 200 User | 400 | 404
export async function verifyUser(req, res) {
  if (!isBoolean(req.body?.isVerified)) {
    return res.status(400).json({ error: "isVerified must be a boolean." });
  }
  res.json(await service.setUserVerified(req.params.id, req.body.isVerified));
}

// GET /api/admin/batches -> 200 [Batch]
export async function batches(req, res) {
  res.json(await service.listAllBatches());
}

// GET /api/admin/payments -> 200 [Payment]
export async function payments(req, res) {
  res.json(await service.listAllPayments({ limit: req.query.limit }));
}

// GET /api/admin/stats -> 200 {users, batches, orders}
export async function stats(req, res) {
  res.json(await service.getAdminStats());
}
