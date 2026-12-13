const mongoose = require("mongoose");
const crypto = require("crypto");

const liveSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      default: () => crypto.randomBytes(3).toString("hex"),
    },
    slideshowId: { type: String, default: null },
    nasheedId: { type: String, default: null },
    presentationVersion: { type: Number, default: 0 },
    stateVersion: { type: Number, default: 0 },
    hostSlot: { type: String },
    leaderUserId: { type: String, required: true },
    currentSlideIndex: { type: Number, required: true, default: 0, min: 0 },
    isActive: { type: Boolean, required: true, default: true },
    startedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

// Existing sessions have no slot. New active sessions reserve one slot per host.
liveSessionSchema.index(
  { hostSlot: 1 },
  { unique: true, partialFilterExpression: { hostSlot: { $type: "string" }, isActive: true } },
);

const LiveSession = mongoose.model("LiveSession", liveSessionSchema);

module.exports = LiveSession;
