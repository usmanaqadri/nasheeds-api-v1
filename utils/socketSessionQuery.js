const {
    socketRateLimitPolicies,
} = require("./socketRateLimitPolicies");

const findSocketSession = async (
    LiveSession,
    filter,
    policy = socketRateLimitPolicies.database,
) => {
    if (LiveSession.db.readyState !== 1) {
        const error = new Error(
            "Database temporarily unavailable.",
        );

        error.code = "SOCKET_DATABASE_UNAVAILABLE";

        throw error;
    }

    const signal = AbortSignal.timeout(
        policy.operationTimeoutMs,
    );

    return await LiveSession.findOne(filter)
        .maxTimeMS(policy.maxTimeMS)
        .setOptions({ signal })
        .lean()
        .exec();
};

module.exports = {
    findSocketSession,
};