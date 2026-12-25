
const { PDF_LIMITS } = require("./pdfLimits");

function createPDFCancellation(req, res) {
    const controller = new AbortController();

    const abort = (status, message) => {
        if (controller.signal.aborted) return;

        controller.abort(
            Object.assign(new Error(message), { status })
        );
    };

    const onDisconnect = () => {
        if (!res.writableFinished) {
            abort(499, "The PDF request was cancelled.");
        }
    };

    req.once("aborted", onDisconnect);
    res.once("close", onDisconnect);

    const timer = setTimeout(() => {
        abort(504, "PDF generation timed out. Please try again.");
    }, PDF_LIMITS.TOTAL_TIMEOUT_MS);

    timer.unref?.();

    if (req.aborted || res.destroyed) {
        onDisconnect();
    }

    return {
        signal: controller.signal,

        cleanup() {
            clearTimeout(timer);
            req.removeListener("aborted", onDisconnect);
            res.removeListener("close", onDisconnect);
        },
    };
}

module.exports = {
    createPDFCancellation,
};
