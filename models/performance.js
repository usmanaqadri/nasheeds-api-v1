const mongoose = require("mongoose");

const lineOverrideSchema = new mongoose.Schema(
    {
        lineId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        arab: {
            type: String,
        },
        rom: {
            type: String,
        },
        eng: {
            type: String,
        },
    },
    {
        _id: false,
    }
);

const cueSchema = new mongoose.Schema(
    {
        startMs: {
            type: Number,
            required: true,
            min: 0,
            validate: Number.isInteger,
        },

        lineIds: {
            type: [mongoose.Schema.Types.ObjectId],
            default: [],
        },

        lineOverrides: {
            type: [lineOverrideSchema],
            default: undefined,
        },
    },
    { _id: false }
);

const performanceSchema = new mongoose.Schema(
    {
        nasheedId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Nasheed",
            required: true,
        },

        title: {
            type: String,
            required: true,
            trim: true,
        },

        performer: {
            type: String,
            trim: true,
            default: "",
        },

        description: {
            type: String,
            default: "",
        },

        source: {
            provider: {
                type: String,
                enum: ["s3"],
                default: "s3",
                required: true,
            },

            key: {
                type: String,
                required: true,
                trim: true,
            },

            originalUrl: {
                type: String,
                default: "",
            },
        },

        uploadStatus: {
            type: String,
            enum: ["pending", "ready"],
            default: "ready",
        },

        uploadExpiresAt: {
            type: Date,
        },

        durationMs: {
            type: Number,
            min: 1,
            validate: Number.isInteger,
        },

        cues: {
            type: [cueSchema],
            default: [],
            validate: {
                validator: (cues) =>
                    cues.every(
                        (cue, index) =>
                            index === 0 ||
                            cue.startMs > cues[index - 1].startMs
                    ),
                message: "Cue timestamps must be strictly increasing",
            },
        },

        creatorId: {
            type: String,
            required: true,
        },

        isPublic: {
            type: Boolean,
            default: false,
        },
    },
    { timestamps: true }
);

performanceSchema.index({
    nasheedId: 1,
    isPublic: 1,
});

performanceSchema.index(
    { "source.key": 1 },
    { unique: true }
);

performanceSchema.pre("validate", function (next) {
    if (
        this.durationMs != null &&
        this.cues.some((cue) => cue.startMs >= this.durationMs)
    ) {
        this.invalidate(
            "cues",
            "Cue timestamps must be within the recording duration"
        );
    }

    if (
        this.isPublic &&
        this.uploadStatus !== "ready"
    ) {
        this.invalidate(
            "isPublic",
            "Cannot publish a performance before its audio upload is complete"
        );
    }

    next();
});

const Performance = mongoose.model(
    "Performance",
    performanceSchema
);

module.exports = Performance;