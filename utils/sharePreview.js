const { readFile } = require("node:fs/promises");
const path = require("node:path");

const defaultIndex = path.resolve(__dirname, "../../nasheeds-all-night/build/index.html");
const htmlEntities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function renderSharePreview(html, nasheed) {
  if (nasheed?.isPublic !== true || typeof nasheed.engTitle !== "string") return html;

  const title = nasheed.engTitle.trim().replace(/[&<>"]/g, (char) => htmlEntities[char]);
  if (!title) return html;

  return html.replace(/<title>[^<]*<\/title>/, () =>
    `<title>${title} | Dhikrpedia</title><meta property="og:title" content="${title}">`,
  );
}

function createSharePreviewHandler(NasheedV2, indexFile = process.env.FRONTEND_INDEX_FILE || defaultIndex) {
  return async (req, res, next) => {
    let html;
    try {
      html = await readFile(indexFile, "utf8");
    } catch (error) {
      return next(error);
    }

    const key = req.query.nasheed;
    if (typeof key === "string" && key.length > 0 && key.length <= 200) {
      try {
        const identifiers = [{ slug: key }];
        if (/^[\da-f]{24}$/i.test(key)) identifiers.push({ _id: key });

        for (const identifier of identifiers) {
          const nasheed = await NasheedV2.findOne({ ...identifier, isPublic: true })
            .select("engTitle isPublic")
            .maxTimeMS(1500)
            .lean()
            .exec();
          if (nasheed) {
            html = renderSharePreview(html, nasheed);
            break;
          }
        }
      } catch (error) {
        console.error("Nasheed preview lookup failed:", error.message);
      }
    }

    return res.set("Cache-Control", "no-store").type("html").send(html);
  };
}

module.exports = { createSharePreviewHandler, renderSharePreview };
