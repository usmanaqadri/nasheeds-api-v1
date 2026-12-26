
const MAX_CONCURRENT_PDF_JOBS = 1;

let activeJobs = 0;

function acquirePDFSlot() {
    if (activeJobs >= MAX_CONCURRENT_PDF_JOBS) {
        throw Object.assign(
            new Error(
                "The PDF service is busy. Please try again shortly."
            ),
            { status: 503 }
        );
    }

    activeJobs += 1;

    let released = false;

    return function releasePDFSlot() {
        if (released) return;

        released = true;
        activeJobs -= 1;
    };
}

module.exports = {
    acquirePDFSlot,
};
