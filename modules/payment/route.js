// Payment routes: HTTP verbs mapped to controller functions.
// `record` and the payments list are added alongside the order flows.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.post("/init", controller.init);
router.post("/validate", controller.validate);

export default router;
