
const {
    S3Client,
    ListObjectsV2Command,
    PutObjectCommand,
    HeadObjectCommand,
    DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

const {
    getSignedUrl,
} = require("@aws-sdk/s3-request-presigner");

const s3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-1",
});

const BUCKET =
    process.env.S3_MEDIA_BUCKET || "dhikrpedia-media";

const UPLOAD_EXPIRATION_SECONDS = 900;

const getPerformancePrefix = (slug) => {
    if (
        typeof slug !== "string" ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ) {
        throw new Error("Invalid nasheed slug");
    }

    return `performances/${slug}/`;
};

const listPerformanceKeys = async (slug) => {
    const prefix = getPerformancePrefix(slug);

    const keys = [];
    let continuationToken;

    do {
        const response = await s3.send(
            new ListObjectsV2Command({
                Bucket: BUCKET,
                Prefix: prefix,
                ContinuationToken: continuationToken,
            })
        );

        for (const object of response.Contents || []) {
            if (object.Key) {
                keys.push(object.Key);
            }
        }

        continuationToken = response.NextContinuationToken;
    } while (continuationToken);

    return keys;
};

const generatePerformanceKey = async (
    slug,
    reservedKeys = []
) => {
    const prefix = getPerformancePrefix(slug);

    const existingKeys = await listPerformanceKeys(slug);

    const allKeys = [
        ...existingKeys,
        ...reservedKeys,
    ];

    let highestNumber = 0;

    for (const key of allKeys) {
        if (!key.startsWith(prefix)) continue;

        const filename = key.slice(prefix.length);

        const match = filename.match(
            /^performance-(\d+)\.mp3$/i
        );

        if (match) {
            highestNumber = Math.max(
                highestNumber,
                Number(match[1])
            );
        }
    }

    const nextNumber = String(
        highestNumber + 1
    ).padStart(2, "0");

    return `${prefix}performance-${nextNumber}.mp3`;
};

const generateUploadUrl = async (key, fileSize) => {
    const command = new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: "audio/mpeg",
        ContentLength: fileSize,
        IfNoneMatch: "*",
    });

    return getSignedUrl(s3, command, {
        expiresIn: UPLOAD_EXPIRATION_SECONDS,
        signableHeaders: new Set([
            "content-type",
            "content-length",
            "if-none-match",
        ]),
    });
};

const verifyUpload = async (key) => {
    const response = await s3.send(
        new HeadObjectCommand({
            Bucket: BUCKET,
            Key: key,
        })
    );

    return {
        contentType: response.ContentType,
        contentLength: response.ContentLength,
        etag: response.ETag,
    };
};

const deletePerformanceObject = async (key) => {
    await s3.send(
        new DeleteObjectCommand({
            Bucket: BUCKET,
            Key: key,
        })
    );
};

module.exports = {
    getPerformancePrefix,
    listPerformanceKeys,
    generatePerformanceKey,
    generateUploadUrl,
    verifyUpload,
    deletePerformanceObject,
};
