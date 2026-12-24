// AI routes: HTTP verbs mapped to controller functions.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.post("/chat", controller.chat);
router.post("/description", controller.description);

export default router;
