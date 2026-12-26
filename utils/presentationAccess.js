const db = require("../models");

const {
    normalizeSessionId,
} = require("./liveSession");

const accessError = (status, message) =>
    Object.assign(new Error(message), { status });

const isValidId = (id) =>
    typeof id === "string" &&
    /^[a-f\d]{24}$/i.test(id);

const sameId = (a, b) =>
    String(a ?? "") === String(b ?? "");

const getPresentationVisibilityFilter = (userId) => {
    if (!userId) {
        return { isPublic: true };
    }

    return {
        $or: [
            { isPublic: true },
            { creatorId: String(userId) },
        ],
    };
};

const getAccessibleSlideshowNasheeds = async (
    slideshow,
    userId
) => {
    const ids = [
        ...new Set(
            (slideshow.slides || [])
                .filter(
                    (slide) =>
                        (slide.type || "nasheed") === "nasheed"
                )
                .map((slide) => String(slide.nasheedId || ""))
        ),
    ];

    if (!ids.length) return [];

    if (ids.some((id) => !isValidId(id))) {
        throw accessError(
            400,
            "The slideshow contains an invalid nasheed reference."
        );
    }

    const nasheeds = await db.Nasheed.find({
        _id: { $in: ids },
        ...getPresentationVisibilityFilter(userId),
    }).lean();

    if (nasheeds.length !== ids.length) {
        throw accessError(
            403,
            "The slideshow contains inaccessible nasheeds."
        );
    }

    return nasheeds;
};

const loadAccessiblePresentation = async (
    type,
    id,
    userId
) => {
    if (
        !["nasheed", "slideshow"].includes(type) ||
        !isValidId(id)
    ) {
        throw accessError(
            400,
            "Choose a valid nasheed or slideshow."
        );
    }

    if (type === "nasheed") {
        const nasheed = await db.Nasheed.findOne({
            _id: id,
            ...getPresentationVisibilityFilter(userId),
        }).lean();

        if (!nasheed) {
            throw accessError(
                404,
                "Nasheed not found or not accessible."
            );
        }

        return {
            type: "nasheed",
            nasheed,
        };
    }

    if (!userId) {
        throw accessError(
            404,
            "Slideshow not found or not accessible."
        );
    }

    const slideshow = await db.Slideshow.findOne({
        _id: id,
        creatorId: String(userId),
    }).lean();

    if (!slideshow) {
        throw accessError(
            404,
            "Slideshow not found or not accessible."
        );
    }

    const nasheeds = await getAccessibleSlideshowNasheeds(
        slideshow,
        userId
    );

    return {
        type: "slideshow",
        slideshow,
        nasheeds,
    };
};

const assertSessionUnchanged = async (session) => {
    const current = await db.LiveSession.findOne({
        _id: session._id,
        sessionId: session.sessionId,
        isActive: true,
    }).lean();

    if (
        !current ||
        (current.presentationVersion ?? 0) !==
        (session.presentationVersion ?? 0) ||
        !sameId(current.leaderUserId, session.leaderUserId) ||
        !sameId(current.nasheedId, session.nasheedId) ||
        !sameId(current.slideshowId, session.slideshowId)
    ) {
        throw accessError(
            409,
            "The live presentation changed. Try again."
        );
    }

    return current;
};

const loadActiveSessionPresentation = async (
    rawSessionId,
    expectedResource = null
) => {
    const sessionId = normalizeSessionId(rawSessionId);

    if (!sessionId) {
        throw accessError(
            404,
            "Live session not found."
        );
    }

    const session = await db.LiveSession.findOne({
        sessionId,
        isActive: true,
    }).lean();

    if (!session) {
        throw accessError(
            404,
            "Live session not found or inactive."
        );
    }

    let type = null;
    let id = null;

    if (session.nasheedId) {
        type = "nasheed";
        id = String(session.nasheedId);
    } else if (session.slideshowId) {
        type = "slideshow";
        id = String(session.slideshowId);
    }

    if (
        expectedResource &&
        (
            expectedResource.type !== type ||
            !sameId(expectedResource.id, id)
        )
    ) {
        throw accessError(
            404,
            "This resource is not being presented."
        );
    }

    const presentation = type
        ? await loadAccessiblePresentation(
            type,
            id,
            session.leaderUserId
        )
        : null;

    await assertSessionUnchanged(session);

    return {
        session,
        presentation,
    };
};

module.exports = {
    accessError,
    isValidId,
    getPresentationVisibilityFilter,
    getAccessibleSlideshowNasheeds,
    loadAccessiblePresentation,
    loadActiveSessionPresentation,
    assertSessionUnchanged,
};
