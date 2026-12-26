const puppeteer = require("puppeteer");
const fs = require("node:fs/promises");
const { getFontAsset } = require("./pdfFonts");

const {
  PDF_LIMITS,
  workloadError,
} = require("./pdfLimits");

function countPages(bytes) {
  // Chromium-generated PDF page dictionaries.
  // Not a general-purpose PDF parser.
  const count = (
    Buffer.from(bytes)
      .toString("latin1")
      .match(/\/Type\s*\/Page\b/g) || []
  ).length;

  if (!count) {
    throw new Error(
      "Unable to count Chromium PDF pages for TOC"
    );
  }

  return count;
}

async function renderPDF(
  html,
  { tocParts, signal } = {}
) {
  let browser;
  let closePromise;

  const closeBrowser = () => {
    if (!browser) {
      return Promise.resolve();
    }

    if (!closePromise) {
      closePromise = browser.close().catch((error) => {
        const child = browser.process();

        if (child && child.exitCode === null) {
          child.kill("SIGKILL");
        }

        console.error(
          "Chromium cleanup failed:",
          error.message
        );
      });
    }

    return closePromise;
  };

  const onAbort = () => {
    void closeBrowser();
  };

  signal?.throwIfAborted();

  signal?.addEventListener("abort", onAbort, {
    once: true,
  });

  try {
    browser = await puppeteer.launch({
      headless: true,
      timeout: PDF_LIMITS.OPERATION_TIMEOUT_MS,

      ...(process.env.CHROME_PATH
        ? { executablePath: process.env.CHROME_PATH }
        : {}),
    });

    signal?.throwIfAborted();

    const page = await browser.newPage();


    await page.setJavaScriptEnabled(false);

    await page.setBypassServiceWorker(true);

    await page.setRequestInterception(true);

    page.on("request", async (request) => {
      try {
        if (request.isInterceptResolutionHandled()) {
          return;
        }

        const asset =
          request.resourceType() === "font" &&
            request.method() === "GET"
            ? getFontAsset(request.url())
            : null;

        if (!asset) {
          await request.abort("blockedbyclient");
          return;
        }

        const body = await fs.readFile(asset.filePath);

        if (request.isInterceptResolutionHandled()) {
          return;
        }

        await request.respond({
          status: 200,
          contentType: asset.contentType,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
          },
          body,
        });

      } catch (error) {
        if (!signal?.aborted) {
          console.error(
            "PDF resource interception failed:",
            error.message
          );
        }

        try {
          if (!request.isInterceptResolutionHandled()) {
            await request.abort("failed");
          }
        } catch {
          // Chromium may already have closed.
        }
      }
    });


    page.setDefaultTimeout(
      PDF_LIMITS.OPERATION_TIMEOUT_MS
    );

    signal?.throwIfAborted();

    const options = {
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font:14px Arial,sans-serif;color:#555;text-align:right;padding-right:18mm"><span class="pageNumber"></span></div>`,
    };

    let totalHtmlBytes = 0;

    const waitForFonts = async () => {
      let timer;

      try {
        signal?.throwIfAborted();

        const failedFonts = await Promise.race([
          page.evaluate(async () => {
            await document.fonts.ready;

            return Array.from(document.fonts)
              .filter(font => font.status === "error")
              .map(font => ({
                family: font.family,
                weight: font.weight,
                style: font.style,
              }));
          }),

          new Promise((_, reject) => {
            timer = setTimeout(() => {
              reject(
                Object.assign(
                  new Error(
                    "PDF font loading timed out. Please try again."
                  ),
                  { status: 504 }
                )
              );
            }, PDF_LIMITS.OPERATION_TIMEOUT_MS);
          }),
        ]);

        signal?.throwIfAborted();

        if (failedFonts.length > 0) {
          console.error(
            "[PDF] Failed font faces:",
            failedFonts
          );

          throw new Error(
            "One or more required PDF fonts failed to load."
          );
        }
      } finally {
        clearTimeout(timer);
      }
    };

    const load = async (markup) => {
      signal?.throwIfAborted();

      const htmlBytes = Buffer.byteLength(
        markup,
        "utf8"
      );

      if (htmlBytes > PDF_LIMITS.MAX_HTML_BYTES) {
        throw workloadError(
          "The generated PDF document is too large."
        );
      }

      totalHtmlBytes += htmlBytes;

      if (
        totalHtmlBytes >
        PDF_LIMITS.MAX_TOTAL_HTML_BYTES
      ) {
        throw workloadError(
          "This presentation exceeds the PDF rendering workload limit."
        );
      }

      await page.setContent(markup, {
        waitUntil: "domcontentloaded",
        timeout: PDF_LIMITS.OPERATION_TIMEOUT_MS,
      });

      signal?.throwIfAborted();

      await waitForFonts();

      signal?.throwIfAborted();
    };

    const printPDF = async () => {
      signal?.throwIfAborted();

      const bytes = await page.pdf({
        ...options,
        timeout: PDF_LIMITS.OPERATION_TIMEOUT_MS,
      });

      signal?.throwIfAborted();

      if (bytes.length > PDF_LIMITS.MAX_PDF_BYTES) {
        throw workloadError(
          "The generated PDF exceeds the maximum file size."
        );
      }

      return bytes;
    };


    if (tocParts) {
      await load(tocParts.wrap(tocParts.cover));

      let nextPage =
        countPages(await printPDF()) + 1;

      const pageNumbers = [];

      for (const section of tocParts.sections) {
        signal?.throwIfAborted();

        pageNumbers.push(nextPage);

        await load(tocParts.wrap(section));

        nextPage += countPages(await printPDF());
      }

      html = tocParts.makeFinal(pageNumbers);
    }

    await load(html);

    return await printPDF();

  } catch (error) {
    if (signal?.aborted) {
      throw signal.reason;
    }

    if (error.name === "TimeoutError") {
      throw Object.assign(
        new Error(
          "PDF generation timed out. Please try again."
        ),
        { status: 504 }
      );
    }

    throw error;

  } finally {
    signal?.removeEventListener("abort", onAbort);

    await closeBrowser();
  }
}

module.exports = { renderPDF };
