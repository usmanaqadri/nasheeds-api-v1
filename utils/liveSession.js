const normalizeSessionId = (value) => {
    if (typeof value !== "string") return null;

    const sessionId = value.trim().toLowerCase();

    return /^[a-f\d]{6}$/.test(sessionId)
        ? sessionId
        : null;
};

const serializeSession = (session) => ({
    _id: String(session._id),
    sessionId: session.sessionId,
    leaderUserId: String(session.leaderUserId),
    nasheedId: session.nasheedId ?? null,
    slideshowId: session.slideshowId ?? null,
    presentationVersion: session.presentationVersion ?? 0,
    stateVersion: session.stateVersion ?? 0,
    currentSlideIndex: session.currentSlideIndex ?? 0,
    isActive: session.isActive,
    startedAt: session.startedAt,
});

module.exports = {
    normalizeSessionId,
    serializeSession,
};