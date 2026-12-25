const SOCKET_ERRORS = Object.freeze({
    INVALID_SESSION_CODE: {
        message: "Invalid session code.",
        retryAfter: 0,
    },

    SOCKET_EVENT_LIMIT: {
        message: "Too many socket events. Please try again shortly.",
        retryAfter: 1,
    },

    SOCKET_JOIN_LIMIT: {
        message: "Too many session join attempts. Please try again shortly.",
        retryAfter: 1,
    },

    IP_JOIN_LIMIT: {
        message: "Too many session join attempts from your network. Please try again shortly.",
        retryAfter: 1,
    },

    SOCKET_LEAVE_LIMIT: {
        message: "Too many session leave attempts. Please try again shortly.",
        retryAfter: 1,
    },

    IP_LEAVE_LIMIT: {
        message: "Too many session leave attempts from your network. Please try again shortly.",
        retryAfter: 1,
    },

    SOCKET_JOIN_BUSY: {
        message: "A session join is already in progress.",
        retryAfter: 1,
    },

    GLOBAL_JOIN_BUSY: {
        message: "The server is temporarily busy. Please try again shortly.",
        retryAfter: 1,
    },

    SOCKET_DATABASE_UNAVAILABLE: {
        message: "Database temporarily unavailable. Please try again shortly.",
        retryAfter: 5,
    },

    SOCKET_DATABASE_TIMEOUT: {
        message: "The session lookup timed out. Please try again shortly.",
        retryAfter: 5,
    },

    PROTECTION_CLOSED: {
        message: "The server is temporarily unavailable.",
        retryAfter: 5,
    },

    SESSION_JOIN_FAILED: {
        message: "Unable to join live session.",
        retryAfter: 0,
    },

    SESSION_LEAVE_FAILED: {
        message: "Unable to leave live session.",
        retryAfter: 0,
    },

    SOCKET_OPERATION_FAILED: {
        message: "The operation is temporarily unavailable.",
        retryAfter: 0,
    },
});

const MAX_RETRY_AFTER = 60;

const createSocketError = (code, retryAfter) => {
    const safeCode =
        typeof code === "string" &&
            Object.hasOwn(SOCKET_ERRORS, code)
            ? code
            : "SOCKET_OPERATION_FAILED";

    const definition = SOCKET_ERRORS[safeCode];

    const safeRetryAfter =
        Number.isFinite(retryAfter) &&
            retryAfter > 0
            ? Math.min(
                MAX_RETRY_AFTER,
                Math.ceil(retryAfter),
            )
            : definition.retryAfter;

    return {
        code: safeCode,
        message: definition.message,
        retryAfter: safeRetryAfter,
    };
};

const classifySocketError = (
    error,
    fallback = "SOCKET_OPERATION_FAILED",
) => {
    if (
        error?.code === "SOCKET_DATABASE_UNAVAILABLE" ||
        error?.name === "MongoServerSelectionError" ||
        error?.name === "MongoNotConnectedError" ||
        error?.name === "MongoTopologyClosedError"
    ) {
        return "SOCKET_DATABASE_UNAVAILABLE";
    }

    if (
        error?.name === "TimeoutError" ||
        error?.name === "MongoOperationTimeoutError" ||
        error?.name === "MongoNetworkTimeoutError" ||
        error?.code === 50
    ) {
        return "SOCKET_DATABASE_TIMEOUT";
    }

    return fallback;
};

module.exports = {
    createSocketError,
    classifySocketError,
};