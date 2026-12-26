const {
    createRateLimiter,
    getIpRateLimitKey,
} = require("./rateLimiter");

const {
    resolveClientIp,
} = require("./clientIp");

const MINUTE = 60 * 1000;

const getUserRateLimitKey = (req) => {
    const userId = req.user?._id;

    if (userId) {
        return `user:${String(userId)}`;
    }

    return getIpRateLimitKey(resolveClientIp(req));
};

const createIpPolicy = (
    identifier,
    limit,
    minutes,
    maxKeys,
    options = {},
) =>
    createRateLimiter({
        identifier,
        windowMs: minutes * MINUTE,
        limit,
        maxKeys,
        ...options,
    });

const createUserPolicy = (
    identifier,
    limit,
    minutes,
    maxKeys,
    options = {},
) =>
    createRateLimiter({
        identifier,
        windowMs: minutes * MINUTE,
        limit,
        maxKeys,
        keyGenerator: getUserRateLimitKey,
        ...options,
    });

const rateLimitPolicies = Object.freeze({
    // General API protection
    api: createIpPolicy(
        "api", 1200, 1, 10000,
    ),

    // Authentication
    auth: createIpPolicy(
        "auth", 20, 5, 3000,
        {
            message:
                "Too many authentication attempts. Please try again shortly.",
        },
    ),

    currentUser: createIpPolicy(
        "current-user", 120, 1, 3000,
    ),

    // Share previews
    sharePreview: createIpPolicy(
        "share-preview", 120, 1, 3000,
    ),

    // Public live-session access
    audienceSession: createIpPolicy(
        "audience-session", 180, 1, 5000,
    ),

    audiencePresentation: createIpPolicy(
        "audience-presentation", 300, 1, 5000,
    ),

    // Authenticated live-session management
    liveSessionRead: createUserPolicy(
        "live-session-read", 120, 1, 2000,
    ),

    liveSessionCreate: createUserPolicy(
        "live-session-create", 10, 5, 1000,
    ),

    liveSessionUpdate: createUserPolicy(
        "live-session-update", 240, 1, 2000,
    ),

    liveSessionDelete: createUserPolicy(
        "live-session-delete", 10, 5, 1000,
    ),

    // Nasheeds
    nasheedRead: createIpPolicy(
        "nasheed-read", 300, 1, 5000,
    ),

    nasheedWrite: createUserPolicy(
        "nasheed-write", 60, 1, 1000,
    ),

    // PDF generation
    pdfIp: createIpPolicy(
        "pdf-ip", 10, 1, 2000,
        {
            message:
                "Too many PDF requests from your network. Please try again shortly.",
        },
    ),

    pdfUser: createUserPolicy(
        "pdf-user", 3, 1, 1000,
        {
            message:
                "You have reached the PDF export limit. Please try again shortly.",
        },
    ),

    // Slideshows
    slideshowRead: createUserPolicy(
        "slideshow-read", 120, 1, 2000,
    ),

    slideshowWrite: createUserPolicy(
        "slideshow-write", 60, 1, 1000,
    ),

    // Performances
    performanceRead: createIpPolicy(
        "performance-read", 240, 1, 3000,
    ),

    performanceMine: createUserPolicy(
        "performance-mine", 120, 1, 2000,
    ),

    performanceUploadInitiate: createUserPolicy(
        "performance-upload-initiate", 10, 15, 500,
        {
            message:
                "Too many audio upload requests. Please try again later.",
        },
    ),

    performanceUploadComplete: createUserPolicy(
        "performance-upload-complete", 20, 5, 1000,
    ),

    performanceWrite: createUserPolicy(
        "performance-write", 60, 1, 1000,
    ),
});

const authenticatedPdfLimit = (req, res, next) => {
    if (!req.user?._id) {
        return next();
    }

    return rateLimitPolicies.pdfUser(req, res, next);
};

module.exports = {
    rateLimitPolicies,
    getUserRateLimitKey,
    authenticatedPdfLimit,
};