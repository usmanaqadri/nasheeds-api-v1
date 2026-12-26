const express = require("express");
const router = express.Router();
const { requestBodyPolicies: bodies } = require("../utils/requestBodyPolicies");
const ctrls = require("../controllers");
const { protect } = require("../utils/middleware");
const { rateLimitPolicies: limits } = require("../utils/rateLimitPolicies");

router.post(
    "/auth",
    limits.auth,
    bodies.small,
    ctrls.user.auth,
);

router.get(
    "/me",
    limits.currentUser,
    protect,
    bodies.standard,
    ctrls.user.me,
);

module.exports = router;