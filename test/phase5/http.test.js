"use strict";
const { test, assert, owner, other } = require("./support");
const { Readable } = require("node:stream");
const { normalizeIp, resolveClientIp } = require("../../utils/clientIp");
const { getIpRateLimitKey } = require("../../utils/rateLimiter");
const { BoundedRateLimitStore } = require("../../utils/boundedRateLimitStore");
const { rateLimitPolicies: limits, authenticatedPdfLimit } = require("../../utils/rateLimitPolicies");
const { requestBodyPolicies: bodies } = require("../../utils/requestBodyPolicies");
const { handleRequestBodyError } = require("../../utils/requestBodyErrors");
const { createHttpCors } = require("../../utils/httpCors");
const { createOriginPolicy } = require("../../utils/originPolicy");

function run(fn, req) {
  return new Promise((resolve, reject) => {
    const res = {
      headers: {}, vary() {}, status(code) { this.code = code; return this; },
      getHeader(k) { return this.headers[k.toLowerCase()]; },
      setHeader(k,v) { this.headers[k.toLowerCase()] = v; },
      set(k,v) { this.setHeader(k,v); return this; },
      append(k,v) { this.setHeader(k,v); },
      json(data) { resolve({ ...this, data }); },
      end() { resolve(this); },
    };
    const next = err => err ? handleRequestBodyError(err, req, res, reject) : resolve(req.body ?? true);
    Promise.resolve(fn(req, res, next)).catch(reject);
  });
}
const request = (user, remoteAddress = "192.0.2.1") => ({
  socket: { remoteAddress }, headers: { "x-forwarded-for": "192.0.2.7" }, user,
});
test("only a loopback peer can forward a single canonical IP", () => {
  assert.equal(resolveClientIp(request()), "192.0.2.1");
  const proxy = request(null, "::ffff:127.0.0.1");
  assert.equal(resolveClientIp(proxy), "192.0.2.7");
  proxy.headers["x-forwarded-for"] += ", 192.0.2.8";
  assert.equal(resolveClientIp(proxy), "127.0.0.1");
  assert.equal(normalizeIp("2001:0DB8::01"), "2001:db8::1");
  assert.equal(normalizeIp("fe80::1%eth0"), null);
  assert.equal(getIpRateLimitKey("2001:db8::1"), getIpRateLimitKey("2001:db8::2"));
});
test("preflight allows canonical origins only and exposes no credentials", async () => {
  assert.throws(() => createOriginPolicy("https://*.example.org"));
  const cors = createHttpCors(createOriginPolicy("https://a.example"));
  for (const origin of ["null", "https://a.example/", "https://a.example.evil", ""]) {
    const res = await run(cors, { method:"OPTIONS", headers:{ origin } });
    assert.equal(res.code, 403);
    assert.equal(res.data.code, "ORIGIN_NOT_ALLOWED");
    assert.equal(res.headers["access-control-allow-origin"], undefined);
  }
  const res = await run(cors, { method:"OPTIONS", headers:{ origin:"https://a.example" } });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers["access-control-allow-origin"], "https://a.example");
  assert.equal(res.headers["access-control-allow-credentials"], undefined);
  assert.match(res.headers["access-control-allow-headers"], /Authorization/);
  assert.equal(await run(cors, { headers:{} }), true);
});
test("PDF scope enforces account limit across IPs and resets at expiry", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (let i=0; i<3; i++) assert.equal(await run(authenticatedPdfLimit, request(owner)), true);
  now += 58500;
  const res = await run(authenticatedPdfLimit, request(owner, "192.0.2.8"));
  assert.equal(res.code, 429);
  assert.equal(res.data.code, "RATE_LIMIT_EXCEEDED");
  assert.equal(res.data.scope, "pdf-user");
  assert.equal(res.headers["ratelimit-scope"], "pdf-user");
  assert.equal(res.headers["retry-after"], "2");
  assert.equal(res.data.retryAfter, 2);
  assert.equal(res.headers["cache-control"], "no-store");
  for (const user of [other, undefined]) assert.equal(await run(authenticatedPdfLimit, request(user)), true);
  assert.equal(await run(limits.pdfIp, request(owner)), true);
  now += 1500;
  assert.equal(await run(authenticatedPdfLimit, request(owner)), true);
});
test("saturation shares overflow without evicting active counters", async t => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const store = new BoundedRateLimitStore({ maxKeys:1 });
  store.init({ windowMs:100 });
  t.after(() => store.shutdown());
  for (const key of ["a","b"]) assert.equal((await store.increment(key)).totalHits, 1);
  assert.equal((await store.increment("c")).totalHits, 2);
  assert.equal(store.clients.size, 1);
  assert.equal((await store.get("a")).totalHits, 1);
  now = 100;
  assert.equal((await store.increment("c")).totalHits, 1);
  assert.equal(store.overflow, null);
  assert.equal(await store.get("a"), undefined);
});
function parse(policy, text, type = "application/json", headers = {}) {
  const req = Readable.from([Buffer.from(text)]);
  req.headers = { "content-type":type, "content-length":String(Buffer.byteLength(text)), ...headers };
  req.is = require("express").request.is;
  return run(policy, req);
}
for (const [name,kb] of [["small",8],["standard",16],["document",100]]) {
  test(name + " counts UTF-8 bytes at the JSON boundary", async () => {
    const prefix = '{"text":"سلام اردو';
    const text = prefix + "x".repeat(kb*1024 - Buffer.byteLength(prefix) - 2) + '"}';
    assert.deepEqual(await parse(bodies[name], text), JSON.parse(text));
    const res = await parse(bodies[name], text+" ");
    assert.equal(res.code, 413);
    assert.equal(res.data.code, "REQUEST_BODY_TOO_LARGE");
  });
}
test("parser sanitizes malformed and unsupported input", async () => {
  for (const [headers,status,code] of [
    [{ "content-encoding":"gzip" },415,"UNSUPPORTED_CONTENT_ENCODING"],
    [{ "content-type":"application/json; charset=iso-8859-1" },415,"UNSUPPORTED_CHARSET"],
    [{ "content-length":"20" },400,"INVALID_REQUEST_SIZE"],
  ]) {
    const res = await parse(bodies.small, "{}", undefined, headers);
    assert.equal(res.code,status);
    assert.equal(res.data.code,code);
  }
  const aborted = await run((req,res,next) => next({ type:"request.aborted", message:"private" }), {});
  assert.equal(aborted.code,400);
  assert.equal(aborted.data.code,"REQUEST_ABORTED");
  assert.doesNotMatch(JSON.stringify(aborted.data),/private/);
  for (const [type,status] of [["application/json",400],["text/plain",415]]) {
    const res = await parse(bodies.small, '{"private":', type);
    assert.equal(res.code, status);
    assert.doesNotMatch(JSON.stringify(res.data), /private/);
    assert.equal(res.headers["cache-control"], "no-store");
  }
});
test("registered routes apply authentication, quota and body policy in order", () => {
  const { protect, optionalAuth } = require("../../utils/middleware");
  const handler = () => {};
  const ctrl = new Proxy({}, { get: () => handler });
  for (const [path, value] of [
    ["controllers", new Proxy({}, { get: () => ctrl })],
    ["controllers/performance.ctrls", ctrl], ["services/pdfGenerator", { generatePDF:handler }],
  ]) require.cache[require.resolve("../../"+path)] = { loaded:true, exports:value };
  const names = new Map(Object.entries({ ...limits, ...bodies, protect, optionalAuth, authenticatedPdfLimit })
    .map(([k,v]) => [v,k]));
  for (const [route,expected] of Object.entries({
    nasheed:["nasheedRead optionalAuth standard","nasheedRead optionalAuth standard","nasheedRead optionalAuth standard",
      "protect nasheedWrite document","protect nasheedWrite document","protect nasheedWrite standard",
      "pdfIp optionalAuth authenticatedPdfLimit small"],
    performance:["performanceRead standard","protect performanceMine standard","protect performanceUploadInitiate standard",
      "protect performanceUploadComplete small","performanceRead standard","protect performanceWrite document","protect performanceWrite standard"],
    user:["auth small","currentUser protect standard"],
    liveSession:["audiencePresentation standard","audienceSession standard","protect","liveSessionRead standard",
      "liveSessionCreate small","liveSessionRead standard","liveSessionUpdate small","liveSessionDelete small"],
    slideshow:["protect","slideshowRead standard","slideshowWrite document","slideshowRead standard","slideshowWrite document","slideshowWrite standard"],
  })) {
    const stack = require("../../routes/"+route+".routes").stack;
    assert.deepEqual(stack.map(layer => layer.route ? layer.route.stack.slice(0,-1)
      .map(x => names.get(x.handle)).join(" ") : names.get(layer.handle)).filter(Boolean), expected);
  }
});
