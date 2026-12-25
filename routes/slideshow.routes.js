const express = require("express");
const router = express.Router();
const { requestBodyPolicies: bodies } = require("../utils/requestBodyPolicies");
const ctrls = require("../controllers");
const { protect } = require("../utils/middleware");
const {
    rateLimitPolicies: limits,
} = require("../utils/rateLimitPolicies");

router.use(protect);

router.get(
    "/",
    limits.slideshowRead,
    bodies.standard,
    ctrls.slideshow.index,
);

router.post(
    "/create",
    limits.slideshowWrite,
    bodies.document,
    ctrls.slideshow.create,
);

router.get(
    "/:id",
    limits.slideshowRead,
    bodies.standard,
    ctrls.slideshow.show,
);

router.put(
    "/:id",
    limits.slideshowWrite,
    bodies.document,
    ctrls.slideshow.update,
);

router.delete(
    "/:id",
    limits.slideshowWrite,
    bodies.standard,
    ctrls.slideshow.destroy,
);

module.exports = router;