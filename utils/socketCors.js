const cors = require("cors");

const {
    createOriginPolicy,
} = require("./originPolicy");

function createSocketCors(
    originPolicy = createOriginPolicy()
) {
    const corsMiddleware = cors({
        origin: originPolicy.corsOrigin,

        methods: ["GET", "POST"],

        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "Accept",
        ],

        credentials: false,

        optionsSuccessStatus: 204,
    });

    return function socketCors(req, res, next) {
        const origin = req.headers.origin;

        if (!originPolicy.isAllowedOrigin(origin)) {
            return next(
                new Error("Request origin is not allowed.")
            );
        }

        return corsMiddleware(req, res, next);
    };
}

module.exports = {
    createSocketCors,
};
