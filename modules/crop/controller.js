// Crop HTTP handlers: validate the body shape only, delegate to the
// service, and send JSON. Express 5 forwards rejected promises from these
// async handlers to the central error middleware.
import * as service from "./service.js";
import { CROP_CATEGORIES } from "./model.js";

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

// GET /api/crops?isActive=1
export async function listCrops(req, res) {
  res.json(await service.listCrops({ isActive: req.query.isActive }));
}

// POST /api/crops {name, category, season?, image?, description?} -> 201
export async function createCrop(req, res) {
  const body = req.body || {};
  if (!isNonEmptyString(body.name) || !isNonEmptyString(body.category)) {
    return res.status(400).json({ error: "name and category are required." });
  }
  if (!CROP_CATEGORIES.includes(body.category)) {
    return res.status(400).json({ error: "Invalid crop category." });
  }
  res.status(201).json(await service.createCrop(body));
}

// PUT /api/crops/:id — any subset of fields, incl. isActive -> 200 | 404
export async function updateCrop(req, res) {
  const body = req.body || {};
  if (body.name !== undefined && !isNonEmptyString(body.name)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  if (body.category !== undefined && !CROP_CATEGORIES.includes(body.category)) {
    return res.status(400).json({ error: "Invalid crop category." });
  }
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
    return res.status(400).json({ error: "Invalid request." });
  }
  res.json(await service.updateCrop(req.params.id, body));
}

// DELETE /api/crops/:id -> {success: true} | 400 (used by a batch) | 404
export async function deleteCrop(req, res) {
  res.json(await service.deleteCrop(req.params.id));
}
