const { randomBytes } = require("node:crypto");
const db = require("../models");

const emitSessionUpdate = (req, eventName, payload) => {
  const io = req.app.get("io");

  if (io && payload?.sessionId) {
    io.to(payload.sessionId).emit(eventName, payload);
  }
};

const index = (req, res) => {
  const userId = req.query.userId;

  db.LiveSession.find({ leaderUserId: userId }, (error, liveSessions) => {
    if (error) return res.status(400).json({ error: error.message });

    return res.status(200).json({
      liveSessions,
      requestedAt: new Date().toLocaleString(),
    });
  });
};

const sessionError = (status, message) => Object.assign(new Error(message), { status });

const getPresentationFields = async (presentation, userId) => {
  if (presentation === null) return { nasheedId: null, slideshowId: null };

  const { type, id } = presentation || {};
  if (!["nasheed", "slideshow"].includes(type) || typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw sessionError(400, "Choose a valid nasheed or slideshow.");
  }

  const source = await (type === "nasheed" ? db.Nasheed : db.Slideshow).findById(id);
  if (!source) throw sessionError(404, "Presentation not found.");

  if (type === "nasheed") {
    if (!source.isPublic) throw sessionError(403, "Only public nasheeds can be presented live.");
    return { nasheedId: id, slideshowId: null };
  }

  if (String(source.creatorId) !== String(userId)) {
    throw sessionError(403, "You can only present your own slideshows.");
  }
  return { slideshowId: id, nasheedId: null };
};

const validateSlideIndex = (index) => {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw sessionError(400, "Invalid slide index.");
  }
  return index;
};

const create = async (req, res) => {
  try {
    const leaderUserId = req.user.id;
    const replaceActive = req.body.replaceActive === true;
    if (!replaceActive && await db.LiveSession.exists({ leaderUserId, isActive: true })) {
      throw sessionError(409, "You are already hosting a live session.");
    }

    const presentation = req.body.presentation ??
      (req.body.slideshowId ? { type: "slideshow", id: req.body.slideshowId } : null);
    const fields = await getPresentationFields(presentation, req.user.id);
    const currentSlideIndex = presentation ? validateSlideIndex(req.body.currentSlideIndex ?? 0) : 0;

    if (replaceActive) {
      const previous = await db.LiveSession.findOne({ leaderUserId, isActive: true })
        .sort({ startedAt: -1 });
      if (previous) {
        let sessionId = randomBytes(3).toString("hex");
        while (sessionId === previous.sessionId) {
          sessionId = randomBytes(3).toString("hex");
        }
        const replacement = await db.LiveSession.findOneAndUpdate(
          { _id: previous._id, leaderUserId, sessionId: previous.sessionId, isActive: true },
          {
            $set: {
              ...fields,
              sessionId,
              startedAt: new Date(),
              currentSlideIndex,
            },
            $inc: { presentationVersion: 1, stateVersion: 1 },
          },
          { new: true, runValidators: true },
        );
        if (!replacement) {
          throw sessionError(409, "Your hosted session changed. Try starting again.");
        }

        emitSessionUpdate(req, "session-ended", { sessionId: previous.sessionId, isActive: false });
        return res.status(200).json(replacement);
      }
    }

    const session = await db.LiveSession.create({
      ...fields,
      leaderUserId,
      hostSlot: leaderUserId,
      currentSlideIndex,
    });
    return res.status(200).json(session);
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.hostSlot) {
      return res.status(409).json({ message: "You are already hosting a live session." });
    }
    return res.status(error.status || 500).json({ message: error.message });
  }
};

const update = async (req, res) => {
  try {
    const session = await db.LiveSession.findById(req.params.id);
    if (!session?.isActive) throw sessionError(404, "Live session not found or inactive.");
    if (session.leaderUserId !== req.user.id) {
      throw sessionError(403, "Only the session leader can update this live session.");
    }

    if (req.body.sessionId !== session.sessionId) {
      throw sessionError(409, "This session has been replaced.");
    }

    const switching = Object.prototype.hasOwnProperty.call(req.body, "presentation");
    const fields = switching
      ? { ...await getPresentationFields(req.body.presentation, req.user.id), currentSlideIndex: 0 }
      : { currentSlideIndex: validateSlideIndex(req.body.currentSlideIndex) };
    const version = switching
      ? session.presentationVersion
      : validateSlideIndex(req.body.presentationVersion);

    const updated = await db.LiveSession.findOneAndUpdate(
      {
        _id: session._id,
        sessionId: req.body.sessionId,
        isActive: true,
        ...(version === 0
          ? { $or: [{ presentationVersion: 0 }, { presentationVersion: { $exists: false } }] }
          : { presentationVersion: version }),
        ...(switching ? {} : { $and: [{ $or: [
          { nasheedId: { $type: "string" } },
          { slideshowId: { $type: "string" } },
        ] }] }),
      },
      {
        $set: fields,
        $inc: { stateVersion: 1, ...(switching ? { presentationVersion: 1 } : {}) },
      },
      { new: true, runValidators: true },
    );

    if (!updated) throw sessionError(409, "The active presentation changed. Try again.");
    emitSessionUpdate(req, "session-updated", updated);
    return res.status(200).json(updated);
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
};

const show = (req, res) => {
  db.LiveSession.findById(req.params.id, (error, foundLiveSession) => {
    if (error) return res.status(400).json({ error });
    if (!foundLiveSession)
      return res.status(404).json({ error: "live session not found" });

    return res.status(200).json({ foundLiveSession });
  });
};

const showBySessionId = async (req, res) => {
  try {
    const sessionId = req.params.sessionId.trim();

    const escapedSessionId = sessionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const foundLiveSession = await db.LiveSession.findOne({
      sessionId: {
        $regex: `^${escapedSessionId}$`,
        $options: "i",
      },
    });

    if (!foundLiveSession) {
      return res.status(404).json({
        error: "live session not found",
      });
    }

    return res.status(200).json({ foundLiveSession });
  } catch (error) {
    return res.status(400).json({
      error: error.message,
    });
  }
};

const destroy = async (req, res) => {
  try {
    const existingLiveSession = await db.LiveSession.findById(req.params.id);

    if (!existingLiveSession) {
      return res.status(400).json({ error: "live session not found" });
    }

    if (existingLiveSession.leaderUserId !== req.user.id) {
      return res.status(403).json({
        message: "Only the session leader can delete this live session",
      });
    }

    const deleted = await db.LiveSession.findOneAndDelete({
      _id: req.params.id,
      leaderUserId: req.user.id,
      sessionId: req.body.sessionId,
    });
    if (!deleted) {
      return res.status(409).json({ message: "This session has been replaced." });
    }

    emitSessionUpdate(req, "session-ended", { sessionId: deleted.sessionId, isActive: false });

    return res.status(200).json({
      message: `Live session ${existingLiveSession.sessionId} was successfully deleted`,
    });
  } catch (err) {
    return res.status(400).json({ err });
  }
};

const echo = (req, res) => {
  const { message } = req.body;
  return res.status(200).json(message);
};

module.exports = {
  index,
  create,
  echo,
  show,
  showBySessionId,
  update,
  destroy,
};
