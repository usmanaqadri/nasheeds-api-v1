const cors = require("cors");

const {
    createOriginPolicy,
} = require("./originPolicy");

function createHttpCors(
    originPolicy = createOriginPolicy()
) {
    const corsMiddleware = cors({
        origin: originPolicy.corsOrigin,

        methods: [
            "GET",
            "HEAD",
            "POST",
            "PUT",
            "DELETE",
            "OPTIONS",
        ],

        allowedHeaders: [
            "Authorization",
            "Content-Type",
            "Accept",
        ],

        exposedHeaders: [
            "Retry-After",
            "RateLimit",
            "RateLimit-Policy",
            "RateLimit-Scope",
        ],

        credentials: false,

        optionsSuccessStatus: 204,
    });

    return function httpCors(req, res, next) {
        res.vary("Origin");

        const origin = req.headers.origin;

        if (!originPolicy.isAllowedOrigin(origin)) {
            res.set("Cache-Control", "no-store");

            return res.status(403).json({
                code: "ORIGIN_NOT_ALLOWED",
                message: "Request origin is not allowed.",
            });
        }

        return corsMiddleware(req, res, next);
    };
}

module.exports = {
    createHttpCors,
};
