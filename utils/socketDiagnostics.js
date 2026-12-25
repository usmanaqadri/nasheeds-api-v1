const { performance } = require("node:perf_hooks");

const {
    socketRateLimitPolicies,
} = require("./socketRateLimitPolicies");

const {
    createSocketError,
} = require("./socketErrors");

const createSocketDiagnostics = (
    policy = socketRateLimitPolicies.diagnostics,
    logger = console,
    now = () => performance.now(),
) => {
    let resetAt = 0;
    let emitted = 0;
    let suppressed = 0;

    const report = (code) => {
        const currentTime = now();

        if (currentTime >= resetAt) {
            resetAt = currentTime + policy.windowMs;
            emitted = 0;
        }

        if (emitted >= policy.maxLogs) {
            suppressed = Math.min(
                Number.MAX_SAFE_INTEGER,
                suppressed + 1,
            );

            return false;
        }

        const safeCode = createSocketError(code).code;

        emitted++;

        logger.error(
            "[Socket.IO]",
            safeCode,
            `suppressed=${suppressed}`,
        );

        suppressed = 0;

        return true;
    };

    const getStats = () => ({
        emitted,
        suppressed,
    });

    return {
        report,
        getStats,
    };
};

module.exports = {
    createSocketDiagnostics,
};