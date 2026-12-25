const express = require("express");

const BODY_LIMITS = Object.freeze({
    small: 8 * 1024,
    standard: 16 * 1024,
    document: 100 * 1024,
});

function hasRequestBody(req) {
    if (req.headers["transfer-encoding"] !== undefined) {
        return true;
    }

    const length = req.headers["content-length"];

    return length !== undefined && Number(length) > 0;
}

function createJsonBodyParser(limit) {
    const parse = express.json({
        limit,
        strict: true,
        inflate: false,
        type: "application/json",
    });

    return function jsonBodyParser(req, res, next) {
        if (!hasRequestBody(req)) {
            req.body = req.body || {};
            return next();
        }

        if (!req.is("application/json")) {
            res.set("Cache-Control", "no-store");

            return res.status(415).json({
                code: "UNSUPPORTED_CONTENT_TYPE",
                message: "Request body must use application/json.",
            });
        }

        return parse(req, res, next);
    };
}

const requestBodyPolicies = Object.freeze({
    small: createJsonBodyParser(BODY_LIMITS.small),
    standard: createJsonBodyParser(BODY_LIMITS.standard),
    document: createJsonBodyParser(BODY_LIMITS.document),
});

module.exports = {
    BODY_LIMITS,
    requestBodyPolicies,
};
