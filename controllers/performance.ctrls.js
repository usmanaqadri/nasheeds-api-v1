const mongoose = require("mongoose");
const db = require("../models");

const isValidId = (id) =>
    mongoose.Types.ObjectId.isValid(id);

const validatePerformance = async (performance) => {
    const nasheed = await db.NasheedV2.findById(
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
        for (const lineId of cue.lineIds || []) {
            if (!validLineIds.has(String(lineId))) {
                throw new Error(
                    `Line ${lineId} does not belong to this nasheed`
                );
            }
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

    return nasheed;
};

const index = async (req, res) => {
    try {
        const filter = { isPublic: true };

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
        const foundPerformance = await db.Performance.findOne({
            _id: req.params.id,
            isPublic: true,
        });

        if (!foundPerformance) {
            return res.status(404).json({
                message: "Performance not found",
            });
        }

        return res.status(200).json({ foundPerformance });
    } catch (error) {
        return res.status(400).json({
            message: error.message,
        });
    }
};

const create = async (req, res) => {
    try {
        const {
            nasheedId,
            title,
            performer,
            description,
            source,
            durationMs,
            cues,
        } = req.body;

        const performance = new db.Performance({
            nasheedId,
            title,
            performer,
            description,
            source,
            durationMs,
            cues,
            creatorId: req.user.id,
            isPublic: false,
        });

        const nasheed = await validatePerformance(performance);

        if (
            !nasheed.isPublic &&
            String(nasheed.creatorId) !== String(req.user.id)
        ) {
            return res.status(403).json({
                message: "You cannot access this nasheed",
            });
        }

        const createdPerformance = await performance.save();

        return res.status(201).json(createdPerformance);
    } catch (error) {
        return res.status(400).json({
            message: error.message,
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

        const editableFields = [
            "title",
            "performer",
            "description",
            "source",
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
    create,
    update,
    destroy,
};