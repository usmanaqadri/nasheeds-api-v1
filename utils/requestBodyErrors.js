const BODY_ERRORS = Object.freeze({
    "entity.too.large": Object.freeze({
        status: 413,
        code: "REQUEST_BODY_TOO_LARGE",
        message: "Request body exceeds the allowed size.",
    }),

    "entity.parse.failed": Object.freeze({
        status: 400,
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON.",
    }),

    "encoding.unsupported": Object.freeze({
        status: 415,
        code: "UNSUPPORTED_CONTENT_ENCODING",
        message: "Request body encoding is not supported.",
    }),

    "charset.unsupported": Object.freeze({
        status: 415,
        code: "UNSUPPORTED_CHARSET",
        message: "Request body character set is not supported.",
    }),

    "request.aborted": Object.freeze({
        status: 400,
        code: "REQUEST_ABORTED",
        message: "Request body transmission was interrupted.",
    }),

    "request.size.invalid": Object.freeze({
        status: 400,
        code: "INVALID_REQUEST_SIZE",
        message: "Request body size is invalid.",
    }),
});

function handleRequestBodyError(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }

    const type = error?.type;

    if (
        typeof type !== "string" ||
        !Object.hasOwn(BODY_ERRORS, type)
    ) {
        return next(error);
    }

    const response = BODY_ERRORS[type];

    res.set("Cache-Control", "no-store");

    return res.status(response.status).json({
        code: response.code,
        message: response.message,
    });
}

module.exports = {
    handleRequestBodyError,
};
