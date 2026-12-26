const express = require("express");
const router = express.Router();
const { requestBodyPolicies: bodies } = require("../utils/requestBodyPolicies");
const ctrl = require("../controllers/performance.ctrls");
const { protect } = require("../utils/middleware");
const {
    rateLimitPolicies: limits,
} = require("../utils/rateLimitPolicies");

router.get(
    "/",
    limits.performanceRead,
    bodies.standard,
    ctrl.index,
);

router.get(
    "/mine",
    protect,
    limits.performanceMine,
    bodies.standard,
    ctrl.mine,
);

router.post(
    "/upload/initiate",
    protect,
    limits.performanceUploadInitiate,
    bodies.standard,
    ctrl.initiateUpload,
);

router.post(
    "/:id/upload/complete",
    protect,
    limits.performanceUploadComplete,
    bodies.small,
    ctrl.completeUpload,
);

router.get(
    "/:id",
    limits.performanceRead,
    bodies.standard,
    ctrl.show,
);

router.put(
    "/:id",
    protect,
    limits.performanceWrite,
    bodies.document,
    ctrl.update,
);

router.delete(
    "/:id",
    protect,
    limits.performanceWrite,
    bodies.standard,
    ctrl.destroy,
);

module.exports = router;