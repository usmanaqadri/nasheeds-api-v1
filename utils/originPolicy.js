const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
    "https://dhikrpedia.com",
    "https://www.dhikrpedia.com",
]);

const MAX_ADDITIONAL_ORIGINS = 20;
const MAX_ORIGIN_LENGTH = 512;

function isCanonicalOrigin(value) {
    if (
        typeof value !== "string" ||
        value.length === 0 ||
        value.includes("*") ||
        value.length > MAX_ORIGIN_LENGTH
    ) {
        return false;
    }

    try {
        const parsed = new URL(value);

        return (
            ["http:", "https:"].includes(parsed.protocol) &&
            !parsed.username &&
            !parsed.password &&
            parsed.origin === value
        );
    } catch {
        return false;
    }
}

function parseAdditionalOrigins(value) {
    if (value === undefined || value === "") {
        return [];
    }

    if (typeof value !== "string") {
        throw new Error(
            "Invalid CORS_ALLOWED_ORIGINS configuration."
        );
    }

    if (
        value.length >
        MAX_ADDITIONAL_ORIGINS * (MAX_ORIGIN_LENGTH + 1)
    ) {
        throw new Error(
            "CORS_ALLOWED_ORIGINS configuration is too large."
        );
    }

    const origins = value
        .split(",")
        .map(origin => origin.trim());

    if (origins.length > MAX_ADDITIONAL_ORIGINS) {
        throw new Error(
            "Too many additional allowed origins."
        );
    }

    for (const origin of origins) {
        if (!isCanonicalOrigin(origin)) {
            throw new Error(
                "Invalid origin in CORS_ALLOWED_ORIGINS."
            );
        }
    }

    return origins;
}

function createOriginPolicy(
    additionalOrigins = process.env.CORS_ALLOWED_ORIGINS
) {
    const allowedOrigins = new Set([
        ...DEFAULT_ALLOWED_ORIGINS,
        ...parseAdditionalOrigins(additionalOrigins),
    ]);

    function isAllowedOrigin(origin) {
        // Non-browser clients and some same-origin
        // requests do not supply an Origin header.
        if (origin === undefined) {
            return true;
        }

        return (
            typeof origin === "string" &&
            allowedOrigins.has(origin)
        );
    }

    function corsOrigin(origin, callback) {
        return callback(
            null,
            origin !== undefined &&
            isAllowedOrigin(origin)
        );
    }

    function getAllowedOrigins() {
        return Object.freeze([...allowedOrigins]);
    }

    return Object.freeze({
        isAllowedOrigin,
        corsOrigin,
        getAllowedOrigins,
    });
}

module.exports = {
    createOriginPolicy,
};
