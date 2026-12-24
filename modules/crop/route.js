// Crop routes: HTTP verbs mapped to controller functions.
import { Router } from "express";
import * as controller from "./controller.js";

const router = Router();

router.get("/", controller.listCrops);
router.post("/", controller.createCrop);
router.put("/:id", controller.updateCrop);
router.delete("/:id", controller.deleteCrop);

export default router;
