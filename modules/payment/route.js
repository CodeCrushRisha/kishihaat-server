// Payment routes: HTTP verbs mapped to controller functions.
// Mounted twice by index.js: at /api/payment (init/validate/record) and
// at /api/payments (the record list), matching the client contract.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.get("/", controller.listPayments);
router.post("/init", controller.init);
router.post("/validate", controller.validate);
router.post("/record", controller.record);

export default router;
