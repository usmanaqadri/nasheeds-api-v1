"use strict";
const { test, assert, owner, admin, id, objectId, db, invoke, args, stub, logs } = require("./support");
const { Performance: P, Nasheed: N } = db;
const nasheedId = objectId(25), line = objectId(26);
const prefix = "performances/example-1/", key = prefix+"performance-01.mp3";
const song = { _id:nasheedId,slug:"example-1",creatorId:owner.id,isPublic:true,stanzas:[{ lines:[{ _id:line }] }] };
const cue = { startMs:0,lineIds:[line] };
const record = () => ({ _id:id,nasheedId,title:"Track",creatorId:owner.id,source:{ key },durationMs:100,
  cues:[cue],isPublic:false,uploadStatus:"ready" });
const upload = { nasheedId,title:"Track",fileSize:42,creatorId:admin.id,isPublic:true,source:{ key:"bad" } };
const metadata = { ContentType:"audio/mpeg",ContentLength:42 };
const call = (handler,body={},user=owner) => invoke(handler,{ user,params:{ id },body });
class Command { constructor(input) { this.input = input; } }
class List extends Command {}
class Put extends Command {}
class Head extends Command {}
class Delete extends Command {}
class Client { send() { throw new Error("Unexpected SDK call"); } }
const signer = { getSignedUrl() { throw new Error("Unexpected signing"); } };
process.env.S3_MEDIA_BUCKET = "synthetic-only";
require.cache[require.resolve("@aws-sdk/client-s3")] = { loaded:true,exports:{
  S3Client:Client,ListObjectsV2Command:List,PutObjectCommand:Put,HeadObjectCommand:Head,DeleteObjectCommand:Delete,
} };
const sign = require("node:test").mock.fn();
signer.getSignedUrl = sign;
require.cache[require.resolve("@aws-sdk/s3-request-presigner")] = { loaded:true,exports:signer };
const storage = require("../../services/performanceStorage");
const c = require("../../controllers/performance.ctrls");
function setup(t,doc = record(),source = song) {
  logs(t);
  sign.mock.resetCalls();
  sign.mock.mockImplementation(() => "synthetic-upload");
  const send = stub(t,Client.prototype,"send",metadata);
  const lookup = stub(t,P,"findById",doc);
  const parent = stub(t,N,"findById",source);
  const remove = stub(t,P,"findByIdAndDelete",doc);
  doc.save = t.mock.fn(async () => doc);
  return { doc,send,lookup,parent,remove };
}
test("public summary, personal drafts and legacy detail use distinct filters", async t => {
  const legacy = { ...record(),isPublic:true };
  delete legacy.uploadStatus;
  const select = t.mock.fn(function () { return this; });
  const find = stub(t,P,"find",{ select,sort(order) {
    assert.deepEqual(order,{ createdAt:-1 }); return this;
  },lean:() => [legacy] });
  for (const handler of [c.index,c.mine]) {
    assert.equal((await invoke(handler,{ user:admin,query:{ nasheedId:"bad" } })).code,400);
    const result = await invoke(handler,{ user:admin,query:{ nasheedId } });
    assert.deepEqual(result.data,{ performances:[legacy] });
  }
  const filter = { nasheedId,uploadStatus:{ $ne:"pending" } };
  assert.deepEqual(args(find),[[{ ...filter,isPublic:true }],[{ ...filter,creatorId:admin.id }]]);
  assert.deepEqual(args(select),[["-cues"]]);
  const detail = stub(t,P,"findOne",legacy);
  assert.deepEqual((await call(c.show)).data,{ foundPerformance:legacy });
  assert.deepEqual(args(detail),[[{ _id:id,isPublic:true,uploadStatus:{ $ne:"pending" } }]]);
  detail.mock.mockImplementation(() => null);
  assert.equal((await call(c.show)).code,404);
});
test("non-owner admin cannot create on private parent, complete, publish, unpublish or delete", async t => {
  const { doc,send,remove } = setup(t,record(),{ ...song,isPublic:false });
  for (const [handler,body] of [[c.initiateUpload,upload],[c.completeUpload,{}],[c.destroy,{}],
    [c.update,{ isPublic:true }],[c.update,{ isPublic:false }]]) {
    assert.equal((await call(handler,body,admin)).code,403);
  }
  for (const mock of [send,sign,doc.save,remove]) assert.equal(args(mock).length,0);
});
test("unsafe slugs, file sizes and IDs stop before storage", async t => {
  const { send,lookup,parent } = setup(t);
  for (const slug of ["../a","a/","a--b","x.*","a?b",""]) assert.throws(() => storage.getPerformancePrefix(slug));
  for (const patch of [{ title:" " },{ nasheedId:"bad" },{ fileSize:0 },{ fileSize:1.5 },{ fileSize:104857601 }]) {
    assert.equal((await call(c.initiateUpload,{ ...upload,...patch })).code,400);
  }
  assert.equal((await invoke(c.completeUpload,{ params:{ id:"123" } })).code,400);
  for (const mock of [send,sign,lookup,parent]) assert.equal(args(mock).length,0);
});
test("pagination and reserved keys choose next number under exact slug", async t => {
  const { send } = setup(t);
  send.mock.mockImplementationOnce(() => ({ Contents:[{ Key:key }],NextContinuationToken:"page" }));
  send.mock.mockImplementation(() => ({ Contents:[{ Key:prefix+"performance-12.mp3" }] }));
  assert.equal(await storage.generatePerformanceKey(song.slug,[prefix+"performance-11.mp3","other/performance-99.mp3"]),
    prefix+"performance-13.mp3");
  assert.deepEqual(args(send).map(([cmd]) => cmd.input),[undefined,"page"].map(ContinuationToken =>
    ({ Bucket:"synthetic-only",Prefix:prefix,ContinuationToken })));
});
test("reservation collision retries before signing one conditional, bounded upload", async t => {
  const { send } = setup(t);
  t.mock.method(Date,"now",() => 1000);
  const distinct = stub(t,P,"distinct",[]);
  const create = t.mock.method(P,"create",data => data);
  create.mock.mockImplementationOnce(() => { distinct.mock.mockImplementation(() => [key]); throw { code:11000 }; });
  const res = await call(c.initiateUpload,upload);
  assert.equal(res.code,201);
  const doc = res.data.performance;
  assert.equal(doc.creatorId,owner.id);
  assert.equal(doc.isPublic,false);
  assert.equal(doc.uploadStatus,"pending");
  assert.equal(doc.uploadExpiresAt.getTime(),901000);
  assert.equal(doc.source.key,prefix+"performance-02.mp3");
  assert.deepEqual(args(distinct)[0],["source.key",{ "source.key":{ $regex:"^"+prefix } }]);
  assert.ok(args(send).every(([cmd]) => cmd instanceof List));
  assert.equal(args(sign).length,1);
  const [,cmd,options] = args(sign)[0];
  assert.ok(cmd instanceof Put);
  assert.deepEqual(cmd.input,{ Bucket:"synthetic-only",Key:doc.source.key,ContentType:"audio/mpeg",ContentLength:42,IfNoneMatch:"*" });
  assert.equal(options.expiresIn,900);
  assert.deepEqual(options.signableHeaders,new Set(["content-type","content-length","if-none-match"]));
  assert.deepEqual(res.data.uploadHeaders,{ "Content-Type":"audio/mpeg","If-None-Match":"*" });
  assert.equal(res.data.uploadUrl,"synthetic-upload");
});
for (const step of ["list","reserve","sign"]) test(step+" failure never destroys media or claims success", async t => {
  const { send,remove } = setup(t);
  stub(t,P,"distinct",[]);
  const create = t.mock.method(P,"create",data => data);
  const failure = () => { throw new Error("internal"); };
  ({ list:send,reserve:create,sign })[step].mock.mockImplementation(failure);
  const res = await call(c.initiateUpload,upload);
  assert.equal(res.code,500);
  assert.doesNotMatch(JSON.stringify(res.data),/internal/);
  assert.equal(args(create).length,step === "list" ? 0 : 1);
  assert.equal(args(sign).length,step === "sign" ? 1 : 0);
  assert.equal(args(remove).length,0);
  assert.ok(args(send).every(([cmd]) => cmd instanceof List));
});
const pending = () => ({ ...record(),uploadStatus:"pending",uploadExpiresAt:new Date(1) });
for (const [name,response,status] of [
  ["missing",{ name:"NotFound" },409],["unavailable",{ name:"Unavailable" },500],
  ["wrong type",{ ...metadata,ContentType:"text/plain" },400],
  ["empty",{ ...metadata,ContentLength:0 },400],["oversize",{ ...metadata,ContentLength:104857601 },400],
]) test("completion rejects "+name+" without saving", async t => {
  const { doc,send } = setup(t,pending());
  send.mock.mockImplementation(() => { if (response.name) throw response; return response; });
  assert.equal((await call(c.completeUpload)).code,status);
  assert.equal(doc.uploadStatus,"pending");
  assert.equal(args(doc.save).length,0);
  assert.deepEqual(args(send),[[new Head({ Bucket:"synthetic-only",Key:key })]]);
});
test("late completion verifies object, clears expiry and ready replay is idempotent", async t => {
  const { doc,send } = setup(t,pending());
  assert.equal((await call(c.update,{ title:"edit" })).code,409);
  for (let i=0;i<2;i++) assert.equal((await call(c.completeUpload)).data.uploadStatus,"ready");
  assert.equal(doc.uploadExpiresAt,undefined);
  assert.equal(args(doc.save).length,1);
  assert.equal(args(send).length,1);
});
test("ambiguous save returns generic failure and a fresh ready read reconciles without rewriting", async t => {
  const { doc,send,lookup,remove } = setup(t,pending());
  doc.save.mock.mockImplementation(() => { throw new Error("internal"); });
  const result = await call(c.completeUpload);
  assert.equal(result.code,500);
  assert.deepEqual(result.data,{ message:"Unable to complete performance upload" });
  lookup.mock.mockImplementation(() => record());
  assert.equal((await call(c.completeUpload)).code,200);
  assert.equal(args(doc.save).length,1);
  assert.equal(args(send).length,1);
  assert.equal(args(remove).length,0);
});
test("schema enforces strict cue ordering, duration, readiness and timestamp boundaries", async () => {
  const valid = { ...record(),isPublic:true,cues:[cue,{ startMs:99 }] };
  await new P(valid).validate();
  for (const patch of [{ durationMs:0 },{ durationMs:100.1 },{ uploadStatus:"pending" },
    ...[[-1],[0.5],[100],[1,1],[2,1]].map(times => ({ cues:times.map(startMs => ({ startMs })) }))]) {
    await assert.rejects(new P({ ...valid,...patch }).validate(),{ name:"ValidationError" });
  }
});
test("publish and unpublish preserve identity, parent and key, deletion is database-only", async t => {
  const { doc,parent,remove,send } = setup(t);
  for (const isPublic of [true,false]) {
    const res = await call(c.update,{ isPublic,creatorId:admin.id,nasheedId:id,source:{ key:"bad",originalUrl:"example" } });
    assert.equal(res.code,200);
    assert.equal(res.data.isPublic,isPublic);
    assert.equal(doc.creatorId,owner.id);
    assert.equal(doc.source.key,key);
    assert.equal(doc.source.originalUrl,"example");
  }
  assert.deepEqual(args(parent),[[nasheedId],[nasheedId]]);
  assert.equal((await call(c.destroy)).code,200);
  assert.deepEqual(args(remove),[[id]]);
  assert.equal(args(send).length,0);
});
test("publication rejects missing prerequisites, unrelated lines, duplicate overrides and unsafe keys", async t => {
  const { lookup,parent } = setup(t);
  const override = { lineId:line,eng:"Text" };
  for (const patch of [{ durationMs:undefined },{ cues:[] },{ cues:[{ ...cue,lineIds:[id] }] },
    { cues:[{ ...cue,lineOverrides:[override,override] }] },{ cues:[{ ...cue,lineOverrides:[{ lineId:id,eng:"X" }] }] },
    { source:{ key:"performances/../bad.mp3" } },{}]) {
    const doc = { ...record(),...patch,save:t.mock.fn() };
    lookup.mock.mockImplementation(() => doc);
    if (!Object.keys(patch).length) parent.mock.mockImplementation(() => ({ ...song,isPublic:false }));
    assert.equal((await call(c.update,{ isPublic:true })).code,400);
    assert.equal(args(doc.save).length,0);
  }
});
test("public detail must not disclose internal database errors", async t => {
  logs(t);
  t.mock.method(P,"findOne",() => { throw new Error("synthetic-private-db-host"); });
  const res = await invoke(c.show,{ params:{ id } });
  assert.doesNotMatch(JSON.stringify(res.data),/synthetic-private-db-host/);
});
test("public detail validates IDs before lookup and preserves 404 and success contracts", async t => {
  const find = t.mock.method(P,"findOne", record());
  assert.equal((await invoke(c.show,{ params:{ id:"invalid" } })).code,400);
  assert.equal(find.mock.callCount(),0);
  find.mock.mockImplementation(() => null);
  assert.equal((await invoke(c.show,{ params:{ id } })).code,404);
  find.mock.mockImplementation(() => record());
  const result = await invoke(c.show,{ params:{ id } });
  assert.equal(result.code,200);
  assert.deepEqual(result.data,{ foundPerformance:record() });
});
