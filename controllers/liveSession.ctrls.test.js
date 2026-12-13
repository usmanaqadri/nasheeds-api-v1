const assert = require("node:assert/strict");
const { test } = require("node:test");
const db = require("../models");
const controller = require("./liveSession.ctrls");

test("a host can start at the current slide, clear and switch sources, and reject stale or unauthorized writes", async (t) => {
  const nasheedId = "1".repeat(24);
  const slideshowId = "2".repeat(24);
  const privateId = "3".repeat(24);
  const events = [];
  let session;
  t.mock.method(db.Nasheed, "findById", async (id) => ({ isPublic: id === nasheedId }));
  t.mock.method(db.Slideshow, "findById", async () => ({ creatorId: "host" }));
  t.mock.method(db.LiveSession, "exists", async () => Boolean(session?.isActive));
  t.mock.method(db.LiveSession, "create", async (fields) => (
    session = { ...fields, _id: "record", sessionId: "code", isActive: true, presentationVersion: 0, stateVersion: 0 }
  ));
  t.mock.method(db.LiveSession, "findById", async () => session);
  t.mock.method(db.LiveSession, "findOne", () => ({
    sort: async () => session,
  }));
  t.mock.method(db.LiveSession, "findOneAndDelete", async (query) => (
    query.sessionId === session.sessionId ? session : null
  ));
  t.mock.method(db.LiveSession, "findOneAndUpdate", async (query, changes) => {
    if (query.sessionId !== session.sessionId) return null;
    if (query.presentationVersion !== undefined && query.presentationVersion !== session.presentationVersion) return null;
    if (query.$or && session.presentationVersion !== 0) return null;
    return session = {
      ...session,
      ...changes.$set,
      stateVersion: session.stateVersion + changes.$inc.stateVersion,
      presentationVersion: session.presentationVersion + (changes.$inc.presentationVersion || 0),
    };
  });

  async function call(handler, body, user = "host") {
    const req = {
      params: { id: "record" }, body: { sessionId: session?.sessionId, ...body }, user: { id: user },
      app: { get: () => ({ to: (code) => ({ emit: (name, data) => events.push({ code, name, data }) }) }) },
    };
    const res = {
      status(code) { this.code = code; return this; },
      json(data) { return { code: this.code, data }; },
    };
    return handler(req, res);
  }

  assert.equal((await call(controller.create, { presentation: { type: "nasheed", id: privateId } })).code, 403);
  const started = await call(controller.create, { presentation: { type: "nasheed", id: nasheedId }, currentSlideIndex: 3 });
  assert.equal(started.data.currentSlideIndex, 3);
  assert.equal((await call(controller.create, { presentation: null })).code, 409);
  assert.equal((await call(controller.update, { presentation: null }, "guest")).code, 403);
  const blank = await call(controller.update, { presentation: null });
  assert.equal(blank.data.nasheedId, null);
  assert.equal(blank.data.slideshowId, null);
  assert.equal(blank.data.isActive, true);
  const switched = await call(controller.update, { presentation: { type: "slideshow", id: slideshowId } });
  assert.equal(switched.data.slideshowId, slideshowId);
  assert.equal(switched.data.currentSlideIndex, 0);
  assert.equal(switched.data.sessionId, started.data.sessionId);
  assert.equal((await call(controller.update, { currentSlideIndex: 4, presentationVersion: 0 })).code, 409);
  assert.equal((await call(controller.update, { currentSlideIndex: 2, presentationVersion: 2 })).data.currentSlideIndex, 2);
  assert.deepEqual(events.map(({ code, name }) => [code, name]), Array(3).fill(["code", "session-updated"]));

  assert.equal((await call(controller.create, {
    presentation: { type: "nasheed", id: privateId }, replaceActive: true,
  })).code, 403);
  assert.equal(session.sessionId, "code");
  const replacement = await call(controller.create, {
    presentation: { type: "nasheed", id: nasheedId }, currentSlideIndex: 3, replaceActive: true,
  });
  assert.equal(replacement.code, 200);
  assert.notEqual(replacement.data.sessionId, "code");
  assert.equal(replacement.data.currentSlideIndex, 3);
  assert.deepEqual(events.at(-1), {
    code: "code", name: "session-ended", data: { sessionId: "code", isActive: false },
  });
  assert.equal((await call(controller.update, { sessionId: "code", presentation: null })).code, 409);
  assert.equal((await call(controller.destroy, { sessionId: "code" })).code, 409);
});
