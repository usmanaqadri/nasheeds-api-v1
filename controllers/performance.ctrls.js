const db = require("../models");

const {
    getPerformancePrefix,
    generatePerformanceKey,
    generateUploadUrl,
    verifyUpload,
} = require("../services/performanceStorage");

const MAX_AUDIO_SIZE = 100 * 1024 * 1024; // 100 MB
const UPLOAD_EXPIRATION_MS = 15 * 60 * 1000;

const isValidId = (id) =>
    typeof id === "string" &&
    /^[a-fA-F0-9]{24}$/.test(id);

const validatePerformance = async (performance) => {
    const nasheed = await db.Nasheed.findById(
        performance.nasheedId
    );

    if (!nasheed) {
        throw new Error("Nasheed not found");
    }

    const validLineIds = new Set(
        (nasheed.stanzas || []).flatMap((stanza) =>
            (stanza.lines || []).map((line) =>
                String(line._id)
            )
        )
    );


    for (const cue of performance.cues || []) {
        const cueLineIds = new Set(
            (cue.lineIds || []).map(String)
        );

        // Validate references to the original nasheed.
        for (const lineId of cueLineIds) {
            if (!validLineIds.has(lineId)) {
                throw new Error(
                    `Line ${lineId} does not belong to this nasheed`
                );
            }
        }

        // Validate performance-specific lyric overrides.
        const overriddenLineIds = new Set();

        for (const override of cue.lineOverrides || []) {
            const lineId = String(override.lineId);

            if (!cueLineIds.has(lineId)) {
                throw new Error(
                    `Override for line ${lineId} at ${cue.startMs}ms ` +
                    `must reference a line included in the cue`
                );
            }

            if (overriddenLineIds.has(lineId)) {
                throw new Error(
                    `Duplicate override for line ${lineId} ` +
                    `at ${cue.startMs}ms`
                );
            }

            const fields = ["arab", "rom", "eng"];

            const providedFields = fields.filter(
                (field) => override[field] !== undefined
            );

            if (
                providedFields.length === 0 ||
                providedFields.some(
                    (field) => typeof override[field] !== "string"
                )
            ) {
                throw new Error(
                    `Override for line ${lineId} must contain ` +
                    `at least one valid lyric field`
                );
            }

            overriddenLineIds.add(lineId);
        }
    }


    const key = performance.source?.key;

    if (
        typeof key !== "string" ||
        !key.startsWith("performances/") ||
        key.split("/").some(
            (part) => !part || part === "." || part === ".."
        ) ||
        /[\\?#]/.test(key) ||
        !key.toLowerCase().endsWith(".mp3")
    ) {
        throw new Error("Invalid performance audio key");
    }

    if (performance.isPublic && !nasheed.isPublic) {
        throw new Error(
            "Cannot publish a performance for a private nasheed"
        );
    }
    if (performance.isPublic) {
        if (
            !Number.isInteger(performance.durationMs) ||
            performance.durationMs <= 0
        ) {
            throw new Error(
                "A valid audio duration is required before publishing"
            );
        }

        if (!performance.cues?.length) {
            throw new Error(
                "At least one timestamp cue is required before publishing"
            );
        }
    }

    return nasheed;
};

const index = async (req, res) => {
    try {
        const filter = {
            isPublic: true,
            uploadStatus: { $ne: "pending" },
        };

        if (req.query.nasheedId) {
            if (!isValidId(req.query.nasheedId)) {
                return res.status(400).json({
                    message: "Invalid nasheed ID",
                });
            }

            filter.nasheedId = req.query.nasheedId;
        }

        const performances = await db.Performance
            .find(filter)
            .select("-cues")
            .sort({ createdAt: -1 })
            .lean();

        return res.status(200).json({ performances });
    } catch (error) {
        return res.status(400).json({
            message: error.message,
        });
    }
};

const mine = async (req, res) => {
    try {
        const filter = {
            creatorId: req.user.id,
            uploadStatus: { $ne: "pending" },
        };

        if (req.query.nasheedId) {
            if (!isValidId(req.query.nasheedId)) {
                return res.status(400).json({
                    message: "Invalid nasheed ID",
                });
            }

            filter.nasheedId = req.query.nasheedId;
        }

        const performances = await db.Performance
            .find(filter)
            .sort({ createdAt: -1 })
            .lean();

        return res.status(200).json({ performances });
    } catch (error) {
        return res.status(400).json({
            message: error.message,
        });
    }
};

const show = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid performance ID",
            });
        }

        const foundPerformance = await db.Performance.findOne({
            _id: req.params.id,
            isPublic: true,
            uploadStatus: { $ne: "pending" },
        });

        if (!foundPerformance) {
            return res.status(404).json({
                message: "Performance not found",
            });
        }

        return res.status(200).json({ foundPerformance });
    } catch (error) {
        console.error("Performance detail lookup failed");
        return res.status(500).json({
            message: "Unable to retrieve performance",
        });
    }
};

const initiateUpload = async (req, res) => {
    try {
        const {
            nasheedId,
            title,
            performer,
            description,
            originalUrl,
            fileSize,
        } = req.body;

        if (!isValidId(nasheedId)) {
            return res.status(400).json({
                message: "Invalid nasheed ID",
            });
        }

        if (typeof title !== "string" || !title.trim()) {
            return res.status(400).json({
                message: "Performance title is required",
            });
        }

        if (
            !Number.isInteger(fileSize) ||
            fileSize <= 0 ||
            fileSize > MAX_AUDIO_SIZE
        ) {
            return res.status(400).json({
                message: "Audio file must be between 1 byte and 100 MB",
            });
        }

        const nasheed = await db.Nasheed.findById(
            nasheedId
        );

        if (!nasheed) {
            return res.status(404).json({
                message: "Nasheed not found",
            });
        }

        if (
            !nasheed.isPublic &&
            String(nasheed.creatorId) !== String(req.user.id)
        ) {
            return res.status(403).json({
                message: "You cannot access this nasheed",
            });
        }

        const prefix = getPerformancePrefix(nasheed.slug);

        let performance;

        // Retry if another upload reserves the same key.
        for (let attempt = 0; attempt < 5; attempt++) {
            const reservedKeys = await db.Performance.distinct(
                "source.key",
                {
                    "source.key": {
                        $regex: `^${prefix}`,
                    },
                }
            );

            const key = await generatePerformanceKey(
                nasheed.slug,
                reservedKeys
            );

            try {
                performance = await db.Performance.create({
                    nasheedId,
                    title,
                    performer,
                    description,
                    source: {
                        provider: "s3",
                        key,
                        originalUrl: originalUrl || "",
                    },
                    cues: [],
                    creatorId: req.user.id,
                    isPublic: false,
                    uploadStatus: "pending",
                    uploadExpiresAt: new Date(
                        Date.now() + UPLOAD_EXPIRATION_MS
                    ),
                });

                break;
            } catch (error) {
                if (error.code !== 11000) {
                    throw error;
                }
            }
        }

        if (!performance) {
            return res.status(409).json({
                message: "Unable to reserve an audio filename. Please retry.",
            });
        }

        const uploadUrl = await generateUploadUrl(
            performance.source.key,
            fileSize
        );

        return res.status(201).json({
            performance,
            uploadUrl,
            uploadHeaders: {
                "Content-Type": "audio/mpeg",
                "If-None-Match": "*",
            },
        });
    } catch (error) {
        console.error("Performance upload initiation:", error);

        return res.status(500).json({
            message: "Unable to initiate performance upload",
        });
    }
};


const completeUpload = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid performance ID",
            });
        }

        const performance = await db.Performance.findById(
            req.params.id
        );

        if (!performance) {
            return res.status(404).json({
                message: "Performance not found",
            });
        }

        if (
            String(performance.creatorId) !== String(req.user.id)
        ) {
            return res.status(403).json({
                message: "Only the creator can complete this upload",
            });
        }

        // Allow safe retries of the completion request.
        if (performance.uploadStatus === "ready") {
            return res.status(200).json(performance);
        }

        let uploadedObject;

        try {
            uploadedObject = await verifyUpload(
                performance.source.key
            );
        } catch (error) {
            if (
                error.name === "NotFound" ||
                error.$metadata?.httpStatusCode === 404
            ) {
                return res.status(409).json({
                    message: "Audio upload has not completed",
                });
            }

            throw error;
        }

        if (uploadedObject.contentType !== "audio/mpeg") {
            return res.status(400).json({
                message: "Invalid audio content type",
            });
        }

        if (
            !uploadedObject.contentLength ||
            uploadedObject.contentLength > MAX_AUDIO_SIZE
        ) {
            return res.status(400).json({
                message: "Invalid audio file size",
            });
        }

        performance.uploadStatus = "ready";
        performance.uploadExpiresAt = undefined;

        await validatePerformance(performance);

        const completedPerformance = await performance.save();

        return res.status(200).json(completedPerformance);
    } catch (error) {
        console.error("Performance upload completion:", error);

        return res.status(500).json({
            message: "Unable to complete performance upload",
        });
    }
};


const update = async (req, res) => {
    try {
        const performance = await db.Performance.findById(
            req.params.id
        );

        if (!performance) {
            return res.status(404).json({
                message: "Performance not found",
            });
        }

        if (
            String(performance.creatorId) !== String(req.user.id)
        ) {
            return res.status(403).json({
                message: "Only the creator can update this performance",
            });
        }

        if (performance.uploadStatus === "pending") {
            return res.status(409).json({
                message: "Complete the audio upload before editing",
            });
        }


        if (Object.prototype.hasOwnProperty.call(req.body, "cues")) {
            if (!Array.isArray(req.body.cues)) {
                throw new Error("Cues must be an array");
            }

            for (const cue of req.body.cues) {
                if (!cue || typeof cue !== "object" || Array.isArray(cue)) {
                    throw new Error("Invalid cue");
                }

                if (cue.lineOverrides === undefined) continue;

                if (!Array.isArray(cue.lineOverrides)) {
                    throw new Error("Line overrides must be an array");
                }

                for (const override of cue.lineOverrides) {
                    if (
                        !override ||
                        typeof override !== "object" ||
                        Array.isArray(override)
                    ) {
                        throw new Error("Invalid lyric override");
                    }

                    for (const field of ["arab", "rom", "eng"]) {
                        if (
                            override[field] !== undefined &&
                            typeof override[field] !== "string"
                        ) {
                            throw new Error(
                                `Override field ${field} must be a string`
                            );
                        }
                    }
                }
            }
        }


        const editableFields = [
            "title",
            "performer",
            "description",
            "durationMs",
            "cues",
            "isPublic",
        ];

        for (const field of editableFields) {
            if (
                Object.prototype.hasOwnProperty.call(req.body, field)
            ) {
                performance[field] = req.body[field];
            }
        }

        if (
            typeof req.body.source?.originalUrl === "string"
        ) {
            performance.source.originalUrl =
                req.body.source.originalUrl;
        }

        await validatePerformance(performance);

        const updatedPerformance = await performance.save();

        return res.status(200).json(updatedPerformance);
    } catch (error) {
        return res.status(400).json({
            message: error.message,
        });
    }
};

const destroy = async (req, res) => {
    try {
        const performance = await db.Performance.findById(
            req.params.id
        );

        if (!performance) {
            return res.status(404).json({
                message: "Performance not found",
            });
        }

        if (
            String(performance.creatorId) !== String(req.user.id)
        ) {
            return res.status(403).json({
                message: "Only the creator can delete this performance",
            });
        }

        await db.Performance.findByIdAndDelete(req.params.id);

        return res.status(200).json({
            message: "Performance successfully deleted",
        });
    } catch (error) {
        return res.status(400).json({
            message: error.message,
        });
    }
};

module.exports = {
    index,
    mine,
    show,
    update,
    destroy,
    initiateUpload,
    completeUpload,
};