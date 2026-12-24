// Batch routes: HTTP verbs mapped to controller functions.
// Static paths (/open, /stats, /admin-stats) are declared before /:id so
// they are never shadowed by the parameterised route.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.get("/", controller.listBatches);
router.get("/open", controller.listOpenBatches);
router.get("/stats", controller.operatorStats);
router.get("/admin-stats", controller.adminStats);
router.get("/:id", controller.getBatch);

router.post("/", controller.createBatch);
router.put("/:id", controller.updateBatch);
router.put("/:id/status", controller.changeStatus);
router.delete("/:id", controller.deleteBatch);

export default router;
