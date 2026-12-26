const assert = require("node:assert/strict");
const { test } = require("node:test");
const { objectId, user, invoke } = require("../test/support/fixtures");
const db = require("../models");
const controller = require("./liveSession.ctrls");

test("a host can start at the current slide, clear and switch sources, and reject stale or unauthorized writes", async (t) => {
  const nasheedId = "1".repeat(24);
  const slideshowId = "2".repeat(24);
  const privateId = "3".repeat(24);
  const events = [];
  let session;
  let request;
  const host = user(10);
  const guest = user(11);
  const recordId = objectId(12);
  const visibility = { $or: [{ isPublic: true }, { creatorId: host.id }] };
  const active = { leaderUserId: host.id, isActive: true };
  const owned = { _id: recordId, ...active };
  const sourceLookup = t.mock.method(db.Nasheed, "findOne", async (filter) => {
    assert.deepEqual(filter, { _id: request.body.presentation.id, ...visibility });
    return filter._id === nasheedId ? { _id: nasheedId, isPublic: true } : null;
  });
  t.mock.method(db.Slideshow, "findOne", async (filter) => {
    assert.deepEqual(filter, { _id: slideshowId, creatorId: host.id });
    return { ...filter, slides: [{ type: "nasheed", nasheedId }] };
  });
  const references = t.mock.method(db.Nasheed, "find", filter => {
    assert.deepEqual(filter, { _id: { $in: [nasheedId] }, ...visibility });
    return { lean: async () => [{ _id: nasheedId, isPublic: true }] };
  });
  t.mock.method(db.LiveSession, "exists", async (filter) => {
    assert.deepEqual(filter, active);
    return session?.isActive ? { _id: recordId } : null;
  });
  const create = t.mock.method(db.LiveSession, "create", async fields => {
    assert.equal(fields.leaderUserId, host.id);
    assert.equal(fields.hostSlot, host.id);
    session = { ...fields, _id: recordId, sessionId: "abc123", isActive: true, presentationVersion: 0, stateVersion: 0 };
    return session;
  });
  const lookup = t.mock.method(db.LiveSession, "findOne", filter => {
    if (!("_id" in filter)) {
      assert.deepEqual(filter, active);
      return { sort: async order => {
        assert.deepEqual(order, { startedAt: -1 });
        return session;
      } };
    }
    assert.deepEqual(filter, { ...owned, leaderUserId: request.actor.id });
    return filter.leaderUserId === session.leaderUserId ? session : null;
  });
  const remove = t.mock.method(db.LiveSession, "findOneAndDelete", async () => null);
  const write = t.mock.method(db.LiveSession, "findOneAndUpdate", async (query, changes, options) => {
    const expected = { ...owned, sessionId: session.sessionId };
    const replacing = request.body.replaceActive === true;
    const switching = "presentation" in request.body;
    if (!replacing) {
      const version = switching ? session.presentationVersion : request.body.presentationVersion;
      if (version === 0) {
        expected.$or = [{ presentationVersion: 0 }, { presentationVersion: { $exists: false } }];
      } else {
        expected.presentationVersion = version;
      }
      if (!switching) {
        expected.$and = [{ $or: [
          { nasheedId: { $type: "string" } }, { slideshowId: { $type: "string" } },
        ] }];
      }
    }
    assert.deepEqual(query, expected);
    assert.deepEqual(options, { returnDocument: "after", runValidators: true });
    if (!replacing && (query.presentationVersion ?? 0) !== session.presentationVersion) return null;
    session = {
      ...session,
      ...changes.$set,
      stateVersion: session.stateVersion + changes.$inc.stateVersion,
      presentationVersion: session.presentationVersion + (changes.$inc.presentationVersion || 0),
    };
    return session;
  });

  function call(handler, body, actor = host) {
    request = { actor, body };
    return invoke(handler, {
      params: { id: recordId }, body: { sessionId: session?.sessionId, ...body }, user: actor,
      app: { get: () => ({ to: (code) => ({ emit: (name, data) => events.push({ code, name, data }) }) }) },
    });
  }

  // Inaccessible sources and sessions are deliberately indistinguishable from missing ones.
  assert.equal((await call(controller.create, { presentation: { type: "nasheed", id: privateId } })).code, 404);
  assert.deepEqual(sourceLookup.mock.calls[0].arguments, [{ _id: privateId, ...visibility }]);
  assert.equal(create.mock.callCount(), 0);
  const started = await call(controller.create, { presentation: { type: "nasheed", id: nasheedId }, currentSlideIndex: 3 });
  assert.equal(started.code, 200);
  assert.equal(started.data.nasheedId, nasheedId);
  assert.equal(started.data.currentSlideIndex, 3);
  assert.equal((await call(controller.create, { presentation: null })).code, 409);
  assert.equal((await call(controller.update, { presentation: null }, guest)).code, 404);
  assert.deepEqual(lookup.mock.calls[0].arguments, [{ ...owned, leaderUserId: guest.id }]);
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(events, []);
  const blank = await call(controller.update, { presentation: null });
  assert.equal(blank.data.nasheedId, null);
  assert.equal(blank.data.slideshowId, null);
  assert.equal(blank.data.isActive, true);
  const switched = await call(controller.update, { presentation: { type: "slideshow", id: slideshowId } });
  assert.equal(references.mock.callCount(), 1);
  assert.equal(switched.data.slideshowId, slideshowId);
  assert.equal(switched.data.currentSlideIndex, 0);
  assert.equal(switched.data.sessionId, started.data.sessionId);
  assert.equal((await call(controller.update, { currentSlideIndex: 4, presentationVersion: 0 })).code, 409);
  assert.equal((await call(controller.update, { currentSlideIndex: 2, presentationVersion: 2 })).data.currentSlideIndex, 2);
  assert.deepEqual(events.map(({ code, name }) => [code, name]), Array(3).fill(["abc123", "session-updated"]));

  assert.equal((await call(controller.create, {
    presentation: { type: "nasheed", id: privateId }, replaceActive: true,
  })).code, 404);
  assert.deepEqual(sourceLookup.mock.calls.at(-1).arguments, [{ _id: privateId, ...visibility }]);
  assert.equal(write.mock.callCount(), 4);
  assert.equal(events.length, 3);
  assert.equal(session.sessionId, "abc123");
  const replacement = await call(controller.create, {
    presentation: { type: "nasheed", id: nasheedId }, currentSlideIndex: 3, replaceActive: true,
  });
  assert.equal(replacement.code, 200);
  assert.notEqual(replacement.data.sessionId, "abc123");
  assert.equal(replacement.data.currentSlideIndex, 3);
  assert.deepEqual(events.at(-1), {
    code: "abc123", name: "session-ended", data: { sessionId: "abc123", isActive: false },
  });
  assert.equal((await call(controller.update, { sessionId: "abc123", presentation: null })).code, 409);
  assert.equal((await call(controller.destroy, { sessionId: "abc123" })).code, 409);
  assert.equal(remove.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 5);
  assert.equal(events.length, 4);
});
