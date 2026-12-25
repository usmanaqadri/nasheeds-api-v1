const fs = require("node:fs");
const path = require("node:path");

const FONT_ORIGIN = "https://pdf-assets.invalid";

const FONT_PACKAGES = {
    cormorant: [
        "300.css",
        "400.css",
        "500.css",
    ],

    amiri: [
        "400.css",
        "700.css",
    ],

    "noto-nastaliq-urdu": [
        "400.css",
        "600.css",
    ],

    "noto-serif": [
        "400.css",
        "600.css",
        "400-italic.css",
    ],
};

const fontAssets = new Map();
const stylesheets = [];

for (const [family, styles] of Object.entries(
    FONT_PACKAGES
)) {
    for (const stylesheet of styles) {
        const cssPath = require.resolve(
            `@fontsource/${family}/${stylesheet}`
        );

        const packageDirectory = path.dirname(cssPath);

        let css = fs.readFileSync(cssPath, "utf8");

        css = css.replace(
            /url\(\.\/files\/([a-zA-Z0-9_-]+\.(?:woff2|woff))\)/g,
            (_, filename) => {
                const filePath = path.join(
                    packageDirectory,
                    "files",
                    filename
                );

                const url =
                    `${FONT_ORIGIN}/fonts/${family}/${filename}`;

                if (!fontAssets.has(url)) {
                    if (!fs.statSync(filePath).isFile()) {
                        throw new Error(
                            `Missing PDF font asset: ${filename}`
                        );
                    }

                    fontAssets.set(url, {
                        filePath,
                        contentType: filename.endsWith(".woff2")
                            ? "font/woff2"
                            : "font/woff",
                    });
                }

                return `url("${url}")`;
            }
        );

        css = css.replace(
            /font-display:\s*swap\s*;/g,
            "font-display: block;"
        );

        stylesheets.push(css);
    }
}

const PDF_FONT_CSS = stylesheets.join("\n");

function getFontAsset(url) {
    return fontAssets.get(url);
}

module.exports = {
    PDF_FONT_CSS,
    FONT_ORIGIN,
    getFontAsset,
    FONT_ASSET_COUNT: fontAssets.size,
};
