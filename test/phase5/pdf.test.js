"use strict";
const { test, assert, db, owner, admin, id, objectId, lean, stub, args, logs, invoke } = require("./support");
const { EventEmitter } = require("node:events");
const puppeteer = { launch() { throw new Error("Unexpected render"); } };
require.cache[require.resolve("puppeteer")] = { loaded:true,exports:puppeteer };
const { generatePDF } = require("../../services/pdfGenerator");
const { renderPDF } = require("../../utils/pdfRenderer");
const { PDF_LIMITS:L, assertPresentationWorkload } = require("../../utils/pdfLimits");
const { PDF_FONT_CSS, getFontAsset } = require("../../utils/pdfFonts");
const { acquirePDFSlot } = require("../../utils/pdfCapacity");
const { resolveSlideshow } = require("../../utils/slideshowResolver");
const ctrl = require("../../controllers/slideshow.ctrls");
const stanzaId = objectId(11), refrainId = objectId(12), lineId = objectId(13);
const line = { _id:lineId,arab:"السلام اردو",rom:"Salām",eng:"Peace <script>bad()</script>" };
const song = { _id:id,creatorId:owner.id,isPublic:false,engTitle:"Song / Test",arabTitle:"سلام",language:["ur"],
  stanzas:[{ _id:stanzaId,lines:[line] }],refrains:[{ _id:refrainId,stanzaId,lineIds:[lineId] }],
  sequence:[{ type:"stanza",stanzaId },{ type:"refrain",refrainId }] };
const deck = { _id:objectId(14),creatorId:owner.id,title:"<script>deck</script>",
  slides:[{ type:"nasheed",nasheedId:id,blocks:song.sequence.map(block => ({ ...block,lineIds:[lineId] })) },
    { type:"custom",title:"Final",lines:[{ eng:"Goodbye" }] }] };
const body = { type:"nasheed",id };
const bytes = Buffer.from("%PDF-1.7\n/Type /Page\n%%EOF");
function job(data = body,user) {
  const req = Object.assign(new EventEmitter(),{ body:data,user });
  const res = Object.assign(new EventEmitter(),{
    headers:{},code:200,
    setHeader(k,v) { this.headers[k] = v; }, set(k,v) { this.setHeader(k,v); },
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; }, end(buffer) { this.bytes = buffer; },
  });
  return { req,res,async run() {
    await generatePDF(req,res);
    assert.equal(req.listenerCount("aborted"),0);
    assert.equal(res.listenerCount("close"),0);
    return res;
  } };
}
function browser(t) {
  logs(t);
  const page = Object.assign(new EventEmitter(),{
    setJavaScriptEnabled:t.mock.fn(),setBypassServiceWorker:t.mock.fn(),setRequestInterception:t.mock.fn(),
    setDefaultTimeout:t.mock.fn(),setContent:t.mock.fn(),evaluate:t.mock.fn(async () => []),pdf:t.mock.fn(async () => bytes),
  });
  const close = t.mock.fn(async () => {});
  const launch = stub(t,puppeteer,"launch",{ newPage:async () => page,close });
  const find = stub(t,db.Nasheed,"findOne",lean({ ...song,isPublic:true }));
  return { page,close,launch,find };
}
function available() {
  const release = acquirePDFSlot();
  release();
  release();
}
test("anonymous public export escapes multilingual content and serves only packaged fonts", async t => {
  const { page,close,find } = browser(t);
  const res = await job().run();
  assert.deepEqual(args(find),Array(2).fill([{ _id:id,isPublic:true }]));
  assert.equal(res.headers["Content-Type"],"application/pdf");
  assert.equal(res.headers["Cache-Control"],"private, no-store");
  assert.equal(res.headers["Content-Disposition"],'attachment; filename="Song___Test.pdf"');
  assert.equal(res.bytes.subarray(0,5).toString(),"%PDF-");
  assert.deepEqual(args(page.setJavaScriptEnabled),[[false]]);
  assert.deepEqual(args(page.setBypassServiceWorker),[[true]]);
  assert.deepEqual(args(page.setRequestInterception),[[true]]);
  const html = args(page.setContent)[0][0];
  for (const part of ["السلام","اردو","Salām","Peace","Noto Nastaliq Urdu","Amiri","Noto Serif","serif"]) {
    assert.ok(html.includes(part),part);
  }
  assert.equal(html.split("Salām").length,3);
  assert.ok(!html.includes("<script>"));
  const url = PDF_FONT_CSS.match(/url\("([^"]+)"/)[1];
  assert.ok(getFontAsset(url));
  const intercept = page.listeners("request")[0];
  for (const [target,type,method,allowed] of [[url,"font","GET",true],[url,"image","GET",false],
    [url,"font","POST",false],["https://other.invalid/x","font","GET",false],["file:///x","image","GET",false]]) {
    const abort = t.mock.fn(),respond = t.mock.fn();
    await intercept({ url:() => target,method:() => method,resourceType:() => type,
      isInterceptResolutionHandled:() => false,abort,respond });
    assert.equal(args(abort).length,Number(!allowed));
    assert.equal(args(respond).length,Number(allowed));
    if (allowed) assert.ok(args(respond)[0][0].body.length > 0);
  }
  assert.equal(args(close).length,1);
});
test("bad requests and inaccessible private exports never open a browser", async t => {
  const { launch,find } = browser(t);
  find.mock.mockImplementation(() => lean(null));
  for (const data of [{},{ ...body,id:"bad" },{ ...body,type:"other" },{ ...body,sessionId:5 }]) {
    assert.equal((await job(data).run()).code,400);
  }
  assert.equal(args(find).length,0);
  for (const user of [undefined,admin]) assert.equal((await job(body,user).run()).code,404);
  assert.deepEqual(args(find)[1],[{ _id:id,$or:[{ isPublic:true },{ creatorId:admin.id }] }]);
  assert.equal(args(launch).length,0);
});
test("private owner succeeds, revoked or edited snapshot never sends stale bytes", async t => {
  const { find } = browser(t);
  find.mock.mockImplementation(() => lean(song));
  assert.deepEqual((await job(body,owner).run()).bytes,bytes);
  assert.deepEqual(args(find)[0],[{ _id:id,$or:[{ isPublic:true },{ creatorId:owner.id }] }]);
  for (const latest of [null,{ ...song,engTitle:"Revised" }]) {
    find.mock.mockImplementation(() => lean(latest));
    find.mock.mockImplementationOnce(() => lean(song));
    const res = await job(body,owner).run();
    assert.equal(res.code,latest ? 409 : 404);
    assert.equal(res.bytes,undefined);
    available();
  }
});
test("session export binds exact source to host and checks original version after rendering", async t => {
  const { find,launch } = browser(t);
  find.mock.mockImplementation(() => lean(song));
  const session = { _id:deck._id,sessionId:"abc123",isActive:true,leaderUserId:owner.id,nasheedId:id,presentationVersion:2 };
  const lookup = stub(t,db.LiveSession,"findOne",lean(session));
  const data = { ...body,sessionId:"abc123" };
  assert.equal((await job({ ...data,id:deck._id }).run()).code,404);
  assert.equal(args(launch).length,0);
  assert.deepEqual((await job(data).run()).bytes,bytes);
  assert.deepEqual(args(find)[0],[{ _id:id,$or:[{ isPublic:true },{ creatorId:owner.id }] }]);
  let reads = 0;
  lookup.mock.mockImplementation(() => lean(++reads <= 2 ? session : { ...session,presentationVersion:3 }));
  const res = await job(data).run();
  assert.equal(res.code,409);
  assert.equal(res.bytes,undefined);
});
test("slideshow requires owner and all references, renders ordered sections and linked TOC", async t => {
  const { page,launch } = browser(t);
  const data = { type:"slideshow",id:deck._id };
  const lookup = stub(t,db.Slideshow,"findOne",lean(null));
  assert.equal((await job(data,admin).run()).code,404);
  assert.deepEqual(args(lookup)[0],[{ _id:deck._id,creatorId:admin.id }]);
  lookup.mock.mockImplementation(() => lean(deck));
  const sources = stub(t,db.Nasheed,"find",lean([]));
  assert.equal((await job(data,owner).run()).code,403);
  assert.equal(args(launch).length,0);
  sources.mock.mockImplementation(() => lean([song]));
  stub(t,db.User,"findById",{ select:() => lean({ name:"A & B" }) });
  assert.deepEqual((await job(data,owner).run()).bytes,bytes);
  assert.equal(args(page.pdf).length,4);
  const html = args(page.setContent).at(-1)[0];
  for (const fragment of ['href="#item-1"','class="toc-page">2','class="toc-page">3',"A &amp; B","Goodbye","Salām"]) {
    assert.ok(html.includes(fragment),fragment);
  }
  assert.ok(!html.includes("<script>"));
  assert.equal(html.split("Salām").length,3);
});
test("slideshow creation validates schema and rejects missing references, non-owner edits and deletion", async t => {
  const insert = t.mock.method(db.Slideshow,"create",async data => {
    await new db.Slideshow(data).validate();
    return data;
  });
  const sources = stub(t,db.Nasheed,"find",lean([]));
  const req = { body:{ ...deck,creatorId:admin.id },user:owner,params:{ id:deck._id } };
  assert.equal((await invoke(ctrl.create,req)).code,400);
  assert.equal(args(insert).length,0);
  sources.mock.mockImplementation(() => lean([song]));
  const created = await invoke(ctrl.create,req);
  assert.equal(created.code,201,created.data.message);
  assert.equal(created.data.slideshow.creatorId,owner.id);
  for (const [fn,method] of [[ctrl.update,"findOne"],[ctrl.destroy,"findOneAndDelete"]]) {
    const find = stub(t,db.Slideshow,method,null);
    assert.equal((await invoke(fn,{ ...req,user:admin })).code,404);
    assert.deepEqual(args(find),[[{ _id:deck._id,creatorId:admin.id }]]);
  }
  await assert.rejects(resolveSlideshow(deck,[]),{ status:422 });
  await assert.rejects(resolveSlideshow(deck,[{ ...song,refrains:[] }]),{ status:422 });
});
test("item count, UTF-8 source, markup, aggregate and PDF output ceilings", async t => {
  const { page,close } = browser(t);
  const slides = Array(50).fill({});
  assertPresentationWorkload({ type:"slideshow",slideshow:{ slides } });
  slides.push({});
  assert.throws(() => assertPresentationWorkload({ type:"slideshow",slideshow:{ slides } }),{ status:413 });
  assert.throws(() => assertPresentationWorkload({ text:"س".repeat(L.MAX_SOURCE_BYTES/2) }),{ status:413 });
  const max = "x".repeat(L.MAX_HTML_BYTES);
  await assert.rejects(renderPDF(max+"x"),{ status:413 });
  assert.equal(args(page.setContent).length,0);
  await assert.rejects(renderPDF("",{ tocParts:{ cover:max,sections:Array(5).fill(max),wrap:x => x } }),{ status:413 });
  assert.equal(args(page.pdf).length,5);
  page.pdf.mock.mockImplementation(() => ({ length:L.MAX_PDF_BYTES+1 }));
  await assert.rejects(renderPDF("ok"),{ status:413 });
  assert.equal(args(close).length,3);
});
for (const mode of ["close","aborted","timeout"]) test("busy response and recovery after "+mode,async t => {
  const { page,close,launch } = browser(t);
  const started = Promise.withResolvers(),pending = Promise.withResolvers();
  page.pdf.mock.mockImplementationOnce(() => { started.resolve(); return pending.promise; });
  let expire;
  if (mode === "timeout") {
    const original = setTimeout;
    t.mock.method(global,"setTimeout",(fn,ms,...rest) => {
      if (ms !== 60000) return original(fn,ms,...rest);
      expire = fn;
      return { unref() {} };
    });
  }
  const active = job(),running = active.run();
  await started.promise;
  const busy = await job().run();
  assert.equal(busy.code,503);
  assert.equal(busy.headers["Retry-After"],"5");
  assert.equal(args(launch).length,1);
  if (mode === "timeout") expire();
  else if (mode === "close") { active.res.destroyed = true; active.res.emit("close"); }
  else { active.req.aborted = true; active.req.emit("aborted"); }
  assert.equal(args(close).length,1);
  pending.resolve(bytes);
  const res = await running;
  assert.equal(res.bytes,undefined);
  if (!res.destroyed) assert.equal(res.code,mode === "timeout" ? 504 : 499);
  assert.equal(args(close).length,1);
  assert.deepEqual((await job().run()).bytes,bytes);
});
for (const mode of ["font","TimeoutError","print","launch"]) test(mode+" failure releases capacity and sanitizes errors",async t => {
  const { page,close,launch } = browser(t);
  const fail = () => { throw Object.assign(new Error("private"),{ name:mode }); };
  if (mode === "font") page.evaluate.mock.mockImplementation(() => [{ family:"missing" }]);
  else (mode === "launch" ? launch : page.pdf).mock.mockImplementation(fail);
  const res = await job().run();
  assert.equal(res.code,mode === "TimeoutError" ? 504 : 500);
  assert.doesNotMatch(res.data.message,/private/);
  assert.equal(res.bytes,undefined);
  assert.equal(args(close).length,Number(mode !== "launch"));
  available();
});
