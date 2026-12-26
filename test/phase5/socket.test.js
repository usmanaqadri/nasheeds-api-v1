"use strict";
const { test, assert, db, owner, admin, id, invoke, args, stub, lean, logs } = require("./support");
const { EventEmitter } = require("node:events");
const { createSocketProtection } = require("../../utils/socketProtection");
const { socketRateLimitPolicies: policies } = require("../../utils/socketRateLimitPolicies");
const { createSocketAdmission } = require("../../utils/socketAdmission");
const ctrl = require("../../controllers/liveSession.ctrls");
const { loadActiveSessionPresentation } = require("../../utils/presentationAccess");
const session = { _id:id, sessionId:"abc123", leaderUserId:owner.id, isActive:true, presentationVersion:2 };
const request = () => ({ headers:{}, socket:Object.assign(new EventEmitter(), {
  remoteAddress:"192.0.2.4", destroy() { this.destroyed = true; },
}) });
const admit = (allow,req) => new Promise(resolve => allow(req,(err,ok) => resolve([err,ok])));

test("only host may end current session and only successful deletion broadcasts", async t => {
  const events = [];
  const app = { get:() => ({ to:room => ({ emit:(...event) => events.push([room,...event]) }) }) };
  const lookup = t.mock.method(db.LiveSession,"findOne", f => f.leaderUserId === owner.id ? session : null);
  const remove = stub(t,db.LiveSession,"findOneAndDelete",null);
  const end = user => invoke(ctrl.destroy,{ user, app, params:{ id }, body:{ sessionId:"abc123" } });
  assert.equal((await end(admin)).code,404);
  assert.deepEqual(args(lookup)[0], [{ _id:id, leaderUserId:admin.id, isActive:true }]);
  assert.equal(args(remove).length,0);
  assert.equal((await end(owner)).code,409);
  assert.deepEqual(args(remove)[0],[{ _id:id, leaderUserId:owner.id, sessionId:"abc123", isActive:true }]);
  assert.deepEqual(events,[]);
  remove.mock.mockImplementation(() => session);
  assert.equal((await end(owner)).code,200);
  assert.deepEqual(events,[["abc123","session-ended",{ sessionId:"abc123", isActive:false }]]);
});
test("replacement race is scoped to current host, active code and document", async t => {
  const find = stub(t,db.LiveSession,"findOne",{ sort:() => session });
  const write = stub(t,db.LiveSession,"findOneAndUpdate",null);
  const result = await invoke(ctrl.create,{ user:owner, body:{ presentation:null, replaceActive:true } });
  assert.equal(result.code,409);
  assert.deepEqual(args(find)[0],[{ leaderUserId:owner.id,isActive:true }]);
  assert.deepEqual(args(write)[0][0],{ _id:id,leaderUserId:owner.id,sessionId:"abc123",isActive:true });
});
test("session-scoped reads reject malformed codes, mismatched resources and version races", async t => {
  const find = stub(t,db.LiveSession,"findOne",lean(session));
  await assert.rejects(loadActiveSessionPresentation("zzzzzz"),{ status:404 });
  assert.equal(args(find).length,0);
  await assert.rejects(loadActiveSessionPresentation(" ABC123 ",{ type:"nasheed",id }),{ status:404 });
  find.mock.mockImplementation(f => lean(f._id ? { ...session,presentationVersion:3 } : session));
  await assert.rejects(loadActiveSessionPresentation("abc123"),{ status:409 });
  assert.deepEqual(args(find).at(-1)[0],{ _id:id,sessionId:"abc123",isActive:true });
});
test("failed, duplicate, closed and saturated handshakes release exactly once", async t => {
  const p = createSocketProtection({ ...policies, connections:{ maxGlobal:2,maxPerIp:1 } });
  const a = createSocketAdmission(p), engine = new EventEmitter();
  a.attach({ engine },new EventEmitter());
  t.after(a.shutdown);
  const req = request();
  assert.deepEqual(await admit(a.allowRequest,req),[null,true]);
  for (const candidate of [req,request()]) {
    assert.deepEqual(await admit(a.allowRequest,candidate),["Connection temporarily unavailable.",false]);
  }
  assert.equal(p.getStats().activeConnections,1);
  engine.emit("connection_error",{ req });
  req.socket.emit("close");
  assert.equal(p.getStats().activeConnections,0);
  const next = request();
  assert.deepEqual(await admit(a.allowRequest,next),[null,true]);
  a.shutdown();
  assert.equal(next.socket.destroyed,true);
  assert.equal(a.getStats().pendingConnections,0);
  assert.equal(p.getStats().activeConnectionIps,0);
  assert.equal((await admit(a.allowRequest,request()))[1],false);
});
test("per-IP handshake saturation, bounded keys, concurrent join caps and expiry", async t => {
  let now = 0;
  t.mock.method(Date,"now",() => now);
  t.mock.method(require("node:perf_hooks").performance,"now",() => now);
  const p = createSocketProtection({ ...policies, handshake:{ ...policies.handshake,maxKeys:1,maxPerIp:1 },
    join:{ ...policies.join,maxConcurrentGlobal:1 } });
  t.after(p.shutdown);
  const ip = "192.0.2.4";
  assert.ok((await p.consumeHandshake(ip)).allowed);
  assert.deepEqual(await p.consumeHandshake(ip),{ allowed:false,code:"IP_HANDSHAKE_LIMIT",retryAfter:60 });
  await p.consumeHandshake("192.0.2.5");
  assert.equal(p.getStats().trackedHandshakeIps,1);
  const a = p.createSocketState(ip), b = p.createSocketState(ip);
  const hold = p.reserveJoin(a);
  assert.equal(p.reserveJoin(a).code,"SOCKET_JOIN_BUSY");
  assert.equal(p.reserveJoin(b).code,"GLOBAL_JOIN_BUSY");
  hold.release();
  hold.release();
  assert.equal(p.getStats().activeJoins,0);
  for (let i=0;i<20;i++) assert.ok((await p.consumeSessionEvent(a,"join")).allowed);
  assert.equal((await p.consumeSessionEvent(a,"join")).code,"SOCKET_JOIN_LIMIT");
  now = 60000;
  assert.ok((await p.consumeSessionEvent(a,"join")).allowed);
  assert.ok((await p.consumeHandshake(ip)).allowed);
});

class Server extends EventEmitter {
  constructor(server,options) {
    super();
    this.options = options;
    this.engine = new EventEmitter();
    this.engine.use = fn => { this.cors = fn; };
  }
  use(fn) { this.guard = fn; }
}
require.cache[require.resolve("socket.io")] = { loaded:true,exports:{ Server } };
const { initializeSocket } = require("../../services/socket");
async function transport(t) {
  const server = new EventEmitter(), io = initializeSocket(server);
  const req = request(), conn = Object.assign(new EventEmitter(),{ request:req,readyState:"open" });
  t.after(() => { conn.emit("close"); server.emit("close"); });
  assert.equal(io.options.maxHttpBufferSize,16384);
  io.guard({ conn },err => assert.match(err.message,/unavailable/));
  io.cors({ headers:{ origin:"https://evil.example" } },{},err => assert.match(err.message,/origin/));
  io.cors(req,{},assert.ifError);
  assert.deepEqual(await admit(io.options.allowRequest,req),[null,true]);
  io.engine.emit("connection",conn);
  const handlers = {}, rooms = new Set(), events = [];
  const socket = {
    conn, data:{}, connected:true, handlers, rooms, events,
    use(fn) { this.packet = fn; }, on(name,fn) { handlers[name] = fn; },
    emit(...event) { events.push(event); }, join(room) { rooms.add(room); }, leave(room) { rooms.delete(room); },
    disconnect() { this.connected = false; handlers.disconnect(); conn.emit("close"); },
  };
  io.guard(socket,assert.ifError);
  assert.equal(socket.data.clientIp,"192.0.2.4");
  io.emit("connection",socket);
  assert.deepEqual(Object.keys(handlers).sort(),["disconnect","error","join-session","leave-session"]);
  return socket;
}
function queries(t,results) {
  const find = t.mock.fn(() => ({
    maxTimeMS(ms) { assert.equal(ms,1500); return this; },
    setOptions({ signal }) { assert.ok(signal instanceof AbortSignal); return this; },
    lean() { return this; }, exec() { return results.shift()(); },
  }));
  const original = db.LiveSession;
  t.after(() => { db.LiveSession = original; });
  db.LiveSession = { db:{ readyState:1 },findOne:find };
  return find;
}
test("guest joins only active rooms, receives second snapshot and leaves old room", async t => {
  const s = await transport(t);
  const find = queries(t,[() => null,() => session,() => ({ ...session,stateVersion:9,secret:true }),
    () => ({ ...session,sessionId:"def456" }),() => null]);
  const join = s.handlers["join-session"];
  await join({ sessionId:["abc123"] });
  assert.equal(s.events.at(-1)[1].code,"INVALID_SESSION_CODE");
  assert.equal(args(find).length,0);
  await join({ sessionId:"aaa111" });
  assert.equal(s.rooms.size,0);
  await join({ sessionId:" ABC123 " });
  assert.deepEqual(args(find)[1],[{ sessionId:"abc123",isActive:true }]);
  assert.deepEqual(args(find)[2],[{ _id:id,sessionId:"abc123",isActive:true }]);
  assert.equal(s.events.at(-1)[1].stateVersion,9);
  assert.equal(s.events.at(-1)[1].secret,undefined);
  assert.deepEqual([...s.rooms],["abc123"]);
  await join({ sessionId:"def456" });
  assert.equal(s.rooms.size,0);
  assert.deepEqual(s.events.at(-1),["session-ended",{ sessionId:"def456",isActive:false }]);
});
for (const action of ["leave","disconnect"]) test(action+" invalidates deferred join", async t => {
  const s = await transport(t), started = Promise.withResolvers(), pending = Promise.withResolvers();
  queries(t,[() => { started.resolve(); return pending.promise; }]);
  const payload = { sessionId:"abc123" };
  const joining = s.handlers["join-session"](payload);
  await started.promise;
  if (action === "leave") await s.handlers["leave-session"](payload);
  else s.disconnect();
  pending.resolve(session);
  await joining;
  assert.equal(s.rooms.size,0);
  assert.deepEqual(s.events.map(e => e[0]),action === "leave" ? ["session-left"] : []);
});
test("timeout frees room and reservation, packet flood disconnects once", async t => {
  logs(t);
  const s = await transport(t);
  queries(t,[() => session,() => { throw Object.assign(new Error("private"),{ code:50 }); },() => null]);
  const join = () => s.handlers["join-session"]({ sessionId:"abc123" });
  await join();
  assert.equal(s.rooms.size,0);
  assert.equal(s.events[0][1].code,"SOCKET_DATABASE_TIMEOUT");
  assert.doesNotMatch(JSON.stringify(s.events),/private/);
  await join();
  assert.equal(s.events[1][0],"session-ended");
  for (let i=0;i<60;i++) s.packet([],assert.ifError);
  for (let i=0;i<2;i++) s.packet([],err => assert.ok(err));
  assert.equal(s.connected,false);
  assert.equal(s.events.length,3);
  assert.equal(s.events[2][1].code,"SOCKET_EVENT_LIMIT");
  assert.ok(s.events[2][1].retryAfter > 0);
});

test("slide updates reject invalid versions and compare active source and version atomically", async t => {
  stub(t,db.LiveSession,"findOne",session);
  const write = stub(t,db.LiveSession,"findOneAndUpdate",null);
  const update = presentationVersion => invoke(ctrl.update,{
    params:{ id },user:owner,body:{ sessionId:"abc123",currentSlideIndex:4,presentationVersion },
  });
  for (const version of [-1,0.5,"2",undefined]) assert.equal((await update(version)).code,400);
  assert.equal(args(write).length,0);
  assert.equal((await update(2)).code,409);
  assert.deepEqual(args(write),[[{
    _id:id,leaderUserId:owner.id,sessionId:"abc123",isActive:true,presentationVersion:2,
    $and:[{ $or:[{ nasheedId:{ $type:"string" } },{ slideshowId:{ $type:"string" } }] }],
  },{ $set:{ currentSlideIndex:4 },$inc:{ stateVersion:1 } },{ returnDocument:"after",runValidators:true }]]);
});
