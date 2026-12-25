const db = require("../models");
const { randomBytes } = require("node:crypto");
const {
  normalizeSessionId,
  serializeSession,
} = require("../utils/liveSession");
const {
  getPresentationVisibilityFilter,
  getAccessibleSlideshowNasheeds,
  loadActiveSessionPresentation,
} = require("../utils/presentationAccess");

const emitSessionUpdate = (req, eventName, payload) => {
  const io = req.app.get("io");

  if (io && payload?.sessionId) {
    io.to(payload.sessionId).emit(eventName, payload);
  }
};

const index = async (req, res) => {
  try {
    const liveSessions = await db.LiveSession.find({
      leaderUserId: String(req.user._id),
    })
      .sort({ startedAt: -1 })
      .lean();

    return res.status(200).json({
      liveSessions: liveSessions.map(serializeSession),
    });
  } catch (error) {
    return handleSessionError(res, error);
  }
};

const sessionError = (status, message) => Object.assign(new Error(message), { status });

const isValidId = (id) =>
  typeof id === "string" && /^[a-f\d]{24}$/i.test(id);

const handleSessionError = (res, error) => {
  if (!error.status || error.status >= 500) {
    console.error("Live session request failed:", error);
  }

  return res.status(error.status || 500).json({
    message:
      error.status && error.status < 500
        ? error.message
        : "Unable to complete live session request.",
  });
};


const getPresentationFields = async (presentation, userId) => {
  if (presentation === null) {
    return {
      nasheedId: null,
      slideshowId: null,
    };
  }

  const { type, id } = presentation || {};

  if (
    !["nasheed", "slideshow"].includes(type) ||
    typeof id !== "string" ||
    !/^[a-f\d]{24}$/i.test(id)
  ) {
    throw sessionError(
      400,
      "Choose a valid nasheed or slideshow."
    );
  }

  if (type === "nasheed") {
    const source = await db.Nasheed.findOne({
      _id: id,
      ...getPresentationVisibilityFilter(userId),
    });

    if (!source) {
      throw sessionError(
        404,
        "Nasheed not found or not accessible.",
      );
    }

    return {
      nasheedId: id,
      slideshowId: null,
    };
  }

  const slideshow = await db.Slideshow.findOne({
    _id: id,
    creatorId: String(userId),
  });

  if (!slideshow) {
    throw sessionError(
      404,
      "Slideshow not found or not accessible."
    );
  }

  // Every referenced nasheed must be public
  // or owned by the session leader.
  await getAccessibleSlideshowNasheeds(
    slideshow,
    userId,
  );

  return {
    slideshowId: id,
    nasheedId: null,
  };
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
          { returnDocument: "after", runValidators: true },
        );
        if (!replacement) {
          throw sessionError(409, "Your hosted session changed. Try starting again.");
        }

        emitSessionUpdate(req, "session-ended", { sessionId: previous.sessionId, isActive: false });
        return res.status(200).json(
          serializeSession(replacement),
        );
      }
    }

    const session = await db.LiveSession.create({
      ...fields,
      leaderUserId,
      hostSlot: leaderUserId,
      currentSlideIndex,
    });
    return res.status(200).json(
      serializeSession(session),
    );
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.hostSlot) {
      return res.status(409).json({ message: "You are already hosting a live session." });
    }
    return handleSessionError(res, error);
  }
};

const update = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      throw sessionError(404, "Live session not found.");
    }

    const leaderUserId = String(req.user._id);

    const session = await db.LiveSession.findOne({
      _id: req.params.id,
      leaderUserId,
      isActive: true,
    });

    if (!session) {
      throw sessionError(
        404,
        "Live session not found or inactive.",
      );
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
        leaderUserId,
        sessionId: req.body.sessionId,
        isActive: true,
        ...(version === 0
          ? { $or: [{ presentationVersion: 0 }, { presentationVersion: { $exists: false } }] }
          : { presentationVersion: version }),
        ...(switching ? {} : {
          $and: [{
            $or: [
              { nasheedId: { $type: "string" } },
              { slideshowId: { $type: "string" } },
            ]
          }]
        }),
      },
      {
        $set: fields,
        $inc: { stateVersion: 1, ...(switching ? { presentationVersion: 1 } : {}) },
      },
      { returnDocument: "after", runValidators: true },
    );

    if (!updated) throw sessionError(409, "The active presentation changed. Try again.");
    const payload = serializeSession(updated);

    emitSessionUpdate(req, "session-updated", payload);

    return res.status(200).json(payload);
  } catch (error) {
    return handleSessionError(res, error);
  }
};

const show = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      throw sessionError(404, "Live session not found.");
    }

    const session = await db.LiveSession.findOne({
      _id: req.params.id,
      leaderUserId: String(req.user._id),
    }).lean();

    if (!session) {
      throw sessionError(404, "Live session not found.");
    }

    return res.status(200).json({
      foundLiveSession: serializeSession(session),
    });
  } catch (error) {
    return handleSessionError(res, error);
  }
};

const showBySessionId = async (req, res) => {
  try {
    const sessionId = normalizeSessionId(
      req.params.sessionId,
    );

    if (!sessionId) {
      throw sessionError(404, "Live session not found.");
    }

    const session = await db.LiveSession.findOne({
      sessionId,
      isActive: true,
    }).lean();

    if (!session) {
      throw sessionError(
        404,
        "Live session not found or inactive.",
      );
    }

    return res.status(200).json({
      foundLiveSession: serializeSession(session),
    });
  } catch (error) {
    return handleSessionError(res, error);
  }
};

const showPresentation = async (req, res) => {
  res.set("Cache-Control", "private, no-store");

  try {
    const {
      session,
      presentation,
    } = await loadActiveSessionPresentation(
      req.params.sessionId
    );

    const publicPresentation =
      presentation?.type === "slideshow"
        ? {
          type: "slideshow",
          slideshow: {
            _id: presentation.slideshow._id,
            title: presentation.slideshow.title,
            slides: presentation.slideshow.slides,
          },
          nasheeds: presentation.nasheeds,
        }
        : presentation;

    return res.status(200).json({
      sessionId: session.sessionId,
      presentationVersion:
        session.presentationVersion ?? 0,
      presentation: publicPresentation,
    });
  } catch (error) {
    return handleSessionError(res, error);
  }
};



const destroy = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      throw sessionError(404, "Live session not found.");
    }

    const leaderUserId = String(req.user._id);

    const existingSession = await db.LiveSession.findOne({
      _id: req.params.id,
      leaderUserId,
      isActive: true,
    });

    if (!existingSession) {
      throw sessionError(404, "Live session not found.");
    }

    if (req.body.sessionId !== existingSession.sessionId) {
      throw sessionError(
        409,
        "This session has been replaced.",
      );
    }

    const deleted = await db.LiveSession.findOneAndDelete({
      _id: existingSession._id,
      leaderUserId,
      sessionId: req.body.sessionId,
      isActive: true,
    });

    if (!deleted) {
      throw sessionError(
        409,
        "This session has been replaced or ended.",
      );
    }

    emitSessionUpdate(req, "session-ended", {
      sessionId: deleted.sessionId,
      isActive: false,
    });

    return res.status(200).json({
      message: "Live session successfully ended.",
    });
  } catch (error) {
    return handleSessionError(res, error);
  }
};

module.exports = {
  index,
  create,
  show,
  showBySessionId,
  showPresentation,
  update,
  destroy,
};
