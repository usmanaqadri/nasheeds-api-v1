const {
    rateLimit,
    ipKeyGenerator,
} = require("express-rate-limit");

const {
    normalizeIp,
    resolveClientIp,
} = require("./clientIp");

const {
    BoundedRateLimitStore,
    DEFAULT_MAX_KEYS,
} = require("./boundedRateLimitStore");

const IPV6_SUBNET = 56;

const getIpRateLimitKey = (address) => {
    const ip = normalizeIp(address);

    if (!ip) return "ip:unknown";

    return `ip:${ipKeyGenerator(ip, IPV6_SUBNET)}`;
};

const createRateLimiter = ({
    windowMs,
    limit,
    identifier,
    message = "Too many requests. Please try again shortly.",
    keyGenerator,
    store,
    maxKeys = DEFAULT_MAX_KEYS,
}) => {
    if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
        throw new TypeError("windowMs must be a positive integer.");
    }

    if (!Number.isSafeInteger(limit) || limit <= 0) {
        throw new TypeError("limit must be a positive integer.");
    }

    return rateLimit({
        windowMs,
        limit,

        standardHeaders: "draft-8",
        legacyHeaders: false,
        ...(identifier !== undefined ? { identifier } : {}),

        skipSuccessfulRequests: false,
        skipFailedRequests: false,

        passOnStoreError: false,

        keyGenerator:
            keyGenerator ||
            ((req) => getIpRateLimitKey(resolveClientIp(req))),

        store: store ?? new BoundedRateLimitStore({ maxKeys }),

        handler: (req, res) => {
            const resetTime = req.rateLimit?.resetTime;

            const retryAfter = resetTime
                ? Math.max(
                    1,
                    Math.ceil(
                        (resetTime.getTime() - Date.now()) / 1000
                    ),
                )
                : Math.ceil(windowMs / 1000);

            res.set("Retry-After", String(retryAfter));
            res.set("Cache-Control", "no-store");

            const scope =
                typeof identifier === "string" &&
                    /^[a-z][a-z0-9-]{0,63}$/.test(identifier)
                    ? identifier
                    : null;

            if (scope) {
                res.set("RateLimit-Scope", scope);
            }

            return res.status(429).json({
                code: "RATE_LIMIT_EXCEEDED",
                message,
                retryAfter,
                ...(scope ? { scope } : {}),
            });
        },
    });
};

module.exports = {
    IPV6_SUBNET,
    getIpRateLimitKey,
    createRateLimiter,
};