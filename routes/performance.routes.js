const express = require("express");
const router = express.Router();

const ctrl = require("../controllers/performance.ctrls");
const { protect } = require("../utils/middleware");

router.get("/", ctrl.index);

router.get("/mine", protect, ctrl.mine);

router.post(
    "/upload/initiate",
    protect,
    ctrl.initiateUpload
);

router.post(
    "/:id/upload/complete",
    protect,
    ctrl.completeUpload
);

router.get("/:id", ctrl.show);

router.put("/:id", protect, ctrl.update);

router.delete("/:id", protect, ctrl.destroy);

module.exports = router;