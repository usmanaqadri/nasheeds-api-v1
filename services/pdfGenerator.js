const db = require("../models");
const { isDeepStrictEqual } = require("node:util");
const { generateHTML } = require("../utils/nasheedHtml");
const { makeSlideshowParts } = require("../utils/slideshowHtml");
const { resolveSlideshow } = require("../utils/slideshowResolver");
const { renderPDF } = require("../utils/pdfRenderer");
const { acquirePDFSlot } = require("../utils/pdfCapacity");
const { assertPresentationWorkload } = require("../utils/pdfLimits");
const { createPDFCancellation } = require("../utils/pdfCancellation");
const {
  accessError,
  isValidId,
  loadAccessiblePresentation,
  loadActiveSessionPresentation,
  assertSessionUnchanged,
} = require("../utils/presentationAccess");

const safeFilename = (name) =>
  String(name || "export")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 120);

const getArrangerName = async (slideshow) => {
  const ownerId = String(slideshow.creatorId || "");

  if (!isValidId(ownerId)) {
    return "Unknown";
  }

  const owner = await db.User.findById(ownerId)
    .select("name")
    .lean();

  return owner?.name || "Unknown";
};

const authorizeExport = async ({
  type,
  id,
  userId,
  sessionId,
}) => {
  if (sessionId !== undefined) {
    return loadActiveSessionPresentation(
      sessionId,
      { type, id }
    );
  }

  return {
    session: null,
    presentation: await loadAccessiblePresentation(
      type,
      id,
      userId
    ),
  };
};

const presentationSnapshot = (presentation) => {
  if (presentation.type !== "slideshow") {
    return presentation;
  }

  return {
    ...presentation,
    nasheeds: [...presentation.nasheeds].sort(
      (a, b) =>
        String(a._id).localeCompare(String(b._id))
    ),
  };
};

async function generatePDF(req, res) {
  res.set("Cache-Control", "private, no-store");

  let releasePDFSlot = null;
  let cancellation = null;

  try {
    const {
      type,
      id,
      sessionId,
    } = req.body || {};

    if (
      !["nasheed", "slideshow"].includes(type) ||
      !isValidId(id)
    ) {
      throw accessError(
        400,
        "A valid resource type and MongoDB ID are required."
      );
    }

    if (
      sessionId !== undefined &&
      typeof sessionId !== "string"
    ) {
      throw accessError(
        400,
        "Invalid live session code."
      );
    }

    const authorization = {
      type,
      id,
      userId: req.user?._id,
      sessionId,
    };

    const {
      session,
      presentation,
    } = await authorizeExport(authorization);

    if (req.aborted || res.destroyed) {
      return;
    }

    releasePDFSlot = acquirePDFSlot();

    cancellation = createPDFCancellation(req, res);

    const { signal } = cancellation;

    signal.throwIfAborted();

    assertPresentationWorkload(presentation);


    let html;
    let title;
    let tocParts;

    if (presentation.type === "slideshow") {
      const {
        slideshow,
        nasheeds,
      } = presentation;

      const resolved = await resolveSlideshow(
        slideshow,
        nasheeds
      );

      title = resolved.title;

      const arranger = await getArrangerName(
        slideshow
      );

      tocParts = makeSlideshowParts(
        resolved,
        arranger
      );
    } else {
      title = presentation.nasheed.engTitle;

      html = generateHTML(
        presentation.nasheed
      );
    }

    if (req.aborted || res.destroyed) {
      return;
    }

    signal.throwIfAborted();

    const bytes = await renderPDF(html, {
      tocParts,
      signal,
    });

    signal.throwIfAborted();

    if (req.aborted || res.destroyed) {
      return;
    }

    // Revalidate authorization after rendering.
    const latest = await authorizeExport(
      authorization
    );

    signal.throwIfAborted();

    // Ensure the rendered content still matches
    // the currently authorized content.
    if (
      !isDeepStrictEqual(
        presentationSnapshot(presentation),
        presentationSnapshot(latest.presentation)
      )
    ) {
      throw accessError(
        409,
        "The exported content changed. Try again."
      );
    }

    // Check the original session identity and version.
    if (session) {
      await assertSessionUnchanged(session);
    }

    signal.throwIfAborted();

    if (req.aborted || res.destroyed) {
      return;
    }

    res.setHeader(
      "Content-Type",
      "application/pdf"
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeFilename(title)}.pdf"`
    );

    return res.end(Buffer.from(bytes));


  } catch (error) {
    if (res.destroyed || res.headersSent) {
      return;
    }

    if (
      (!error.status || error.status >= 500) &&
      error.status !== 503
    ) {
      console.error(
        "PDF generation failed:",
        error
      );
    }

    if (error.status === 503) {
      res.setHeader("Retry-After", "5");
    }

    return res.status(error.status || 500).json({
      message:
        error.status &&
          (
            error.status < 500 ||
            error.status === 503 ||
            error.status === 504
          )
          ? error.message
          : "PDF generation failed.",
    });
  } finally {
    cancellation?.cleanup();
    releasePDFSlot?.();
  }
}

module.exports = { generatePDF };
