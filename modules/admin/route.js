// Admin routes: mounted by index.js at /api/admin.
// Every route requires a valid token AND the admin role (401 / 403).
import { Router } from "express";
import * as controller from "./controller.js";
import { verifyToken, verifyAdmin } from "../../middleware/auth.js";

const router = Router();

router.get("/users", verifyToken, verifyAdmin, controller.listUsers);
router.patch("/users/:id/verify", verifyToken, verifyAdmin, controller.verifyUser);
router.get("/batches", verifyToken, verifyAdmin, controller.batches);
router.get("/payments", verifyToken, verifyAdmin, controller.payments);
router.get("/stats", verifyToken, verifyAdmin, controller.stats);

export default router;
