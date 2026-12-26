const express = require("express");
const router = express.Router();
const { requestBodyPolicies: bodies } = require("../utils/requestBodyPolicies");
const ctrls = require("../controllers");
const { protect } = require("../utils/middleware");
const {
    rateLimitPolicies: limits,
} = require("../utils/rateLimitPolicies");

// Prevent caching of live session data.
router.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});

// Public audience endpoints.
router.get(
    "/session/:sessionId/presentation",
    limits.audiencePresentation,
    bodies.standard,
    ctrls.liveSession.showPresentation,
);

router.get(
    "/session/:sessionId",
    limits.audienceSession,
    bodies.standard,
    ctrls.liveSession.showBySessionId,
);

// Authenticated management endpoints.
router.use(protect);

router.get(
    "/",
    limits.liveSessionRead,
    bodies.standard,
    ctrls.liveSession.index,
);

router.post(
    "/create",
    limits.liveSessionCreate,
    bodies.small,
    ctrls.liveSession.create,
);

router.get(
    "/:id",
    limits.liveSessionRead,
    bodies.standard,
    ctrls.liveSession.show,
);

router.put(
    "/:id",
    limits.liveSessionUpdate,
    bodies.small,
    ctrls.liveSession.update,
);

router.delete(
    "/:id",
    limits.liveSessionDelete,
    bodies.small,
    ctrls.liveSession.destroy,
);

module.exports = router;