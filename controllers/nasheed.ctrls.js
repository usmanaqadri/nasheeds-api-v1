const db = require("../models");
const slugify = require("../utils/slugify");

const EDITABLE_FIELDS = [
  "arabTitle",
  "engTitle",
  "type",
  "genres",
  "stanzas",
  "refrains",
  "sequence",
  "footnotes",
  "recordings",
  "poet",
  "author",
  "description",
  "language",
  "performers",
  "tags",
  "alternateTitles",
  "isPublic",
];

const WORK_TYPES = [
  "nasheed",
  "wird",
  "ratib",
  "hizb",
  "dua",
];

const GENRES = [
  "hamd",
  "naat",
  "salam",
  "salawat",
  "manqabat",
  "munajat",
  "dhikr",
  "tasawwuf",
  "zuhdiyyat",
  "mawlid",
  "marsiya",
];

const AWRAD_TYPES = [
  "wird",
  "ratib",
  "hizb",
];

const getVisibilityFilter = (req) => {
  if (!req.user) {
    return { isPublic: true };
  }

  return {
    $or: [
      { isPublic: true },
      { creatorId: String(req.user._id) },
    ],
  };
};

const getModerationFilter = (
  req,
  { ownerOnly = false } = {}
) => {
  const ownerFilter = {
    creatorId: String(req.user._id),
  };

  if (ownerOnly || req.user.admin !== true) {
    return ownerFilter;
  }

  return {
    $or: [
      ownerFilter,
      { isPublic: true },
    ],
  };
};

const index = async (req, res) => {
  const { type, genre } = req.query;
  const filter = getVisibilityFilter(req);

  // Filter by work type
  if (type !== undefined) {
    if (type === "awrad") {
      filter.type = { $in: AWRAD_TYPES };
    } else if (WORK_TYPES.includes(type)) {
      filter.type = type;
    } else {
      return res.status(400).json({
        error: "Invalid work type",
      });
    }
  }

  // Filter by genre
  if (genre !== undefined) {
    if (!GENRES.includes(genre)) {
      return res.status(400).json({
        error: "Invalid genre",
      });
    }

    filter.genres = genre;
  }

  try {
    const nasheeds = await db.Nasheed.find(filter);

    return res.status(200).json({
      nasheeds,
      requestedAt: new Date().toLocaleString(),
    });
  } catch (error) {
    return res.status(400).json({
      error: error.message,
    });
  }
};

const create = async (req, res) => {
  const nasheedToCreate = {
    ...req.body,
    creatorId: String(req.user._id),
  };

  // Do not allow client-supplied document metadata.
  delete nasheedToCreate._id;
  delete nasheedToCreate.__v;
  delete nasheedToCreate.createdAt;
  delete nasheedToCreate.updatedAt;
  delete nasheedToCreate.slug;

  try {
    if (
      typeof nasheedToCreate.engTitle !== "string" ||
      !nasheedToCreate.engTitle.trim()
    ) {
      return res.status(400).json({
        message: "English title is required.",
      });
    }

    const baseSlug = slugify(nasheedToCreate.engTitle);

    if (!baseSlug) {
      return res.status(400).json({
        message: "Could not generate a slug from the English title.",
      });
    }

    // Generate a unique slug, including collision handling
    // for simultaneous creation requests.
    for (let attempt = 0; attempt < 100; attempt++) {
      const slug =
        attempt === 0
          ? baseSlug
          : `${baseSlug}-${attempt + 1}`;

      if (await db.Nasheed.exists({ slug })) {
        continue;
      }

      try {
        const createdNasheed = await db.Nasheed.create({
          ...nasheedToCreate,
          slug,
        });

        return res.status(200).json(createdNasheed);
      } catch (err) {
        if (
          err.code === 11000 &&
          (err.keyPattern?.slug || err.keyValue?.slug)
        ) {
          continue;
        }

        throw err;
      }
    }

    return res.status(409).json({
      message: "Unable to allocate a unique nasheed slug.",
    });
  } catch (err) {
    return res.status(400).json({
      message: err.message,
      code: err.code,
    });
  }
};

const update = async (req, res) => {
  const updates = {};

  for (const field of EDITABLE_FIELDS) {
    if (
      Object.prototype.hasOwnProperty.call(
        req.body,
        field
      )
    ) {
      updates[field] = req.body[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({
      message: "No editable fields provided",
    });
  }

  try {
    const updatedNasheed =
      await db.Nasheed.findOneAndUpdate(
        {
          _id: req.params.id,
          ...getModerationFilter(req, {
            ownerOnly: Object.prototype.hasOwnProperty.call(
              updates,
              "isPublic"
            ),
          }),
        },
        {
          $set: updates,
        },
        {
          returnDocument: "after",
          runValidators: true,
        }
      );

    if (!updatedNasheed) {
      return res.status(404).json({
        message: "Nasheed not found or not accessible",
      });
    }

    return res.status(200).json(updatedNasheed);
  } catch (err) {
    return res.status(400).json({
      message: err.message,
      code: err.code,
    });
  }
};

const show = async (req, res) => {
  try {
    const foundNasheed = await db.Nasheed.findOne({
      slug: req.params.slug,
      ...getVisibilityFilter(req),
    });

    if (!foundNasheed) {
      return res.status(404).json({
        error: "Nasheed not found",
      });
    }

    return res.status(200).json({
      foundNasheed,
    });
  } catch (error) {
    return res.status(400).json({
      error: error.message,
    });
  }
};

const showById = async (req, res) => {
  try {
    const foundNasheed = await db.Nasheed.findOne({
      _id: req.params.id,
      ...getVisibilityFilter(req),
    });

    if (!foundNasheed) {
      return res.status(404).json({
        error: "Nasheed not found",
      });
    }

    return res.status(200).json({
      foundNasheed,
    });
  } catch (error) {
    return res.status(400).json({
      error: error.message,
    });
  }
};

const destroy = async (req, res) => {
  try {
    const deletedNasheed =
      await db.Nasheed.findOneAndDelete({
        _id: req.params.id,
        ...getModerationFilter(req),
      });

    if (!deletedNasheed) {
      return res.status(404).json({
        error: "Nasheed not found or not accessible",
      });
    }

    return res.status(200).json({
      message:
        `Nasheed ${deletedNasheed.engTitle} ` +
        "was successfully deleted",
    });
  } catch (err) {
    return res.status(400).json({
      error: err.message,
    });
  }
};

module.exports = { index, create, show, showById, update, destroy };
