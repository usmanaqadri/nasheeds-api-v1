
const PDF_LIMITS = Object.freeze({
    MAX_SLIDESHOW_ITEMS: 50,
    MAX_SOURCE_BYTES: 2 * 1024 * 1024,
    MAX_HTML_BYTES: 2 * 1024 * 1024,
    MAX_TOTAL_HTML_BYTES: 10 * 1024 * 1024,
    MAX_PDF_BYTES: 20 * 1024 * 1024,
    TOTAL_TIMEOUT_MS: 60000,
    OPERATION_TIMEOUT_MS: 15000,
});

function workloadError(message) {
    return Object.assign(new Error(message), {
        status: 413,
    });
}

function assertPresentationWorkload(presentation) {
    if (presentation.type === "slideshow") {
        const slides = presentation.slideshow.slides || [];

        if (slides.length > PDF_LIMITS.MAX_SLIDESHOW_ITEMS) {
            throw workloadError(
                `PDF exports support up to ${PDF_LIMITS.MAX_SLIDESHOW_ITEMS} slideshow items.`
            );
        }
    }

    const sourceBytes = Buffer.byteLength(
        JSON.stringify(presentation),
        "utf8"
    );

    if (sourceBytes > PDF_LIMITS.MAX_SOURCE_BYTES) {
        throw workloadError(
            "This presentation is too large to export as a PDF."
        );
    }
}

module.exports = {
    PDF_LIMITS,
    workloadError,
    assertPresentationWorkload,
};
