// Order routes: HTTP verbs mapped to controller functions.
// Static paths (/tran/:tranId, /stats, ...) are declared before any
// parameterised path so they are never shadowed.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.get("/", controller.listOrders);
router.get("/tran/:tranId", controller.getByTran);

router.post("/", controller.createOrder);
router.put("/:id/cancel", controller.cancelOrder);
router.put("/:id/confirm", controller.confirmOrder);

export default router;
