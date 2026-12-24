// Order routes: HTTP verbs mapped to controller functions.
// Static paths (/tran/:tranId, /stats, ...) are declared before any
// parameterised path so they are never shadowed.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.get("/", controller.listOrders);
router.get("/tran/:tranId", controller.getByTran);

router.post("/", controller.createOrder);

export default router;
