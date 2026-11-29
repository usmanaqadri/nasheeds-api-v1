const assert = require("node:assert/strict");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createSharePreviewHandler, renderSharePreview } = require("./sharePreview");

const html = '<html><head><title>Dhikrpedia</title></head><body><div id="root"></div></body></html>';

test("adds escaped preview metadata to the existing React page", () => {
  const result = renderSharePreview(html, { isPublic: true, engTitle: 'Ḥādī & "friends"' });
  assert.match(result, /<meta property="og:title" content="Ḥādī &amp; &quot;friends&quot;">/);
  assert.match(result, /<div id="root"><\/div>/);
  assert.equal(renderSharePreview(html, { isPublic: false, engTitle: "Private" }), html);
});

test("looks up public records by slug and falls back to ID for existing ID links", async (t) => {
  const fixtureDir = await mkdtemp(path.join(tmpdir(), "nasheed-preview-"));
  t.after(() => rm(fixtureDir, { recursive: true }));
  const indexFile = path.join(fixtureDir, "index.html");
  await writeFile(indexFile, html);

  const key = "686c5a482f8080cb76a15eef";
  const filters = [];
  const NasheedV2 = {
    findOne(filter) {
      filters.push(filter);
      return {
        select() { return this; },
        maxTimeMS() { return this; },
        lean() { return this; },
        async exec() {
          return filter._id ? { isPublic: true, engTitle: "Example" } : null;
        },
      };
    },
  };
  const handler = createSharePreviewHandler(NasheedV2, indexFile);
  let body;
  const response = {
    set() { return this; },
    type() { return this; },
    send(html) { body = html; },
  };
  await handler({ query: { nasheed: key } }, response, (error) => { throw error; });

  assert.deepEqual(filters, [{ slug: key, isPublic: true }, { _id: key, isPublic: true }]);
  assert.match(body, /<meta property="og:title" content="Example">/);
});
