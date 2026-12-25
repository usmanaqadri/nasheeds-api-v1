const express = require("express");
const router = express.Router();
const { requestBodyPolicies: bodies } = require("../utils/requestBodyPolicies");
const ctrls = require("../controllers");
const { generatePDF } = require("../services/pdfGenerator");

const {
    protect,
    optionalAuth,
} = require("../utils/middleware");

const {
    rateLimitPolicies: limits,
    authenticatedPdfLimit,
} = require("../utils/rateLimitPolicies");

// Public browsing with optional authentication.
router.get(
    "/",
    limits.nasheedRead,
    optionalAuth,
    bodies.standard,
    ctrls.nasheed.index,
);

router.get(
    "/id/:id",
    limits.nasheedRead,
    optionalAuth,
    bodies.standard,
    ctrls.nasheed.showById,
);

router.get(
    "/:slug",
    limits.nasheedRead,
    optionalAuth,
    bodies.standard,
    ctrls.nasheed.show,
);

// Authenticated operations.
router.post(
    "/create",
    protect,
    limits.nasheedWrite,
    bodies.document,
    ctrls.nasheed.create,
);

router.put(
    "/:id",
    protect,
    limits.nasheedWrite,
    bodies.document,
    ctrls.nasheed.update,
);

router.delete(
    "/:id",
    protect,
    limits.nasheedWrite,
    bodies.standard,
    ctrls.nasheed.destroy,
);

// PDF generation.
router.post(
    "/generate-pdf",
    limits.pdfIp,
    optionalAuth,
    authenticatedPdfLimit,
    bodies.small,
    generatePDF,
);

module.exports = router;