const express = require("express");
const router = express.Router();

const ctrl = require("../controllers/performance.ctrls");

// Replace with your existing authentication middleware.
const { protect } = require("../utils/middleware");


router.get("/", ctrl.index);

router.get("/mine", protect, ctrl.mine);

router.get("/:id", ctrl.show);

router.post("/create", protect, ctrl.create);

router.put("/:id", protect, ctrl.update);

router.delete("/:id", protect, ctrl.destroy);

module.exports = router;