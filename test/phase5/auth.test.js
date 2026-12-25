"use strict";
const { test, assert, user, invoke, withEnv, db, owner, other, admin, id, lean, args, stub, logs } = require("./support");
const jwt = require("jsonwebtoken");
const { protect, optionalAuth } = require("../../utils/middleware");
const n = require("../../controllers/nasheed.ctrls");
const { loadAccessiblePresentation } = require("../../utils/presentationAccess");
const secret = "synthetic-test-only-key";
const bearer = (claims, key = secret, algorithm = "HS256") =>
  "Bearer " + jwt.sign(claims, key, { algorithm });
const auth = (middleware, authorization) => invoke((req, res) =>
  middleware(req, res, () => res.json(req.user)), { headers: { authorization }, user: admin });

for (const [name, header] of [
  ["malformed", "Basic invalid"], ["invalid", "Bearer invalid"], ["no identity", bearer({ admin: true })],
  ["expired", bearer({ id, exp: 1 })], ["wrong signature", bearer({ id, admin: true }, "other-test-key")],
  ["disallowed algorithm", bearer({ id }, secret, "HS384")],
]) test("required and optional auth reject " + name, async t => {
  withEnv(t, "JWT_SECRET", secret);
  const lookup = stub(t, db.User, "findById", null);
  for (const middleware of [protect, optionalAuth]) {
    const result = await auth(middleware, header);
    assert.equal(result.code, 401);
    assert.deepEqual(Object.keys(result.data), ["message"]);
    assert.ok(!result.data.message.includes(header));
  }
  assert.equal(lookup.mock.callCount(), 0);
});

test("absent credentials are optional only for public access", async () => {
  assert.equal((await auth(protect)).code, 401);
  assert.equal((await auth(optionalAuth)).data, null);
});

for (const account of [null, owner, user(1, true)]) test("database identity overrides JWT role: " + account?.admin, async t => {
  withEnv(t, "JWT_SECRET", secret);
  const select = t.mock.fn(async () => account);
  const lookup = stub(t, db.User, "findById", { select });
  const result = await auth(protect, bearer({ id: owner.id, admin: !account?.admin }));
  assert.deepEqual(args(lookup), [[owner.id]]);
  assert.deepEqual(args(select), [["-password"]]);
  assert.equal(result.code, account ? 200 : 401);
  if (account) assert.equal(result.data, account);
  const optional = await auth(optionalAuth, bearer({ id: owner.id, admin: !account?.admin }));
  assert.equal(optional.code, result.code);
  assert.deepEqual(optional.data, result.data);
});

for (const role of [false, true]) test("Google login preserves database role " + role, async t => {
  withEnv(t, "JWT_SECRET", secret);
  withEnv(t, "GOOGLE_CLIENT_ID", "fixture");
  const profile = { sub: "person", email: "a@example.invalid", name: "Example", email_verified: true };
  const exchange = stub(t, global, "fetch", { ok: true, json: async () => ({ id_token: "synthetic" }) });
  const verify = stub(t, require("google-auth-library").OAuth2Client.prototype, "verifyIdToken", { getPayload: () => profile });
  const upsert = stub(t, db.User, "findOneAndUpdate", { toObject: () => user(1, role) });
  const result = await invoke(require("../../controllers/user.ctrls").auth, { body: { code: "fixture", admin: !role } });
  assert.equal(result.code, 200);
  assert.equal(exchange.mock.callCount(), 1);
  assert.deepEqual(args(verify), [[{ idToken: "synthetic", audience: "fixture" }]]);
  assert.deepEqual(args(upsert), [[{ googleId: profile.sub }, {
    $setOnInsert: { googleId: profile.sub, email: profile.email, name: profile.name, admin: false },
  }, { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }]]);
  assert.equal(jwt.verify(result.data.token, secret, { algorithms: ["HS256"] }).admin, role);
});

test("Google failures never upsert or disclose provider details to client", async t => {
  logs(t);
  stub(t, global, "fetch", { ok: false });
  const upsert = stub(t, db.User, "findOneAndUpdate", null);
  const { auth } = require("../../controllers/user.ctrls");
  assert.equal((await invoke(auth, { body: {} })).code, 400);
  const result = await invoke(auth, { body: { code: "fixture" } });
  assert.equal(result.code, 401);
  assert.deepEqual(result.data, { message: "Authentication failed" });
  assert.equal(upsert.mock.callCount(), 0);
});

const params = { id, slug: "example" };
const protectedFields = { _id: other.id, creatorId: other.id, slug: "override", createdAt: 1, updatedAt: 1, __v: 9 };
for (const [name, actor, visible, editable] of [
  ["guest", null, [true, false], [false, false]],
  ["non-owner", other, [true, false], [false, false]],
  ["owner", owner, [true, true], [true, true]],
  ["admin", admin, [true, false], [true, false]],
  ["admin owner", user(1, true), [true, true], [true, true]],
]) for (const [index, isPublic] of [true, false].entries()) {
  test(name + " public=" + isPublic + " list, slug, ID, update, visibility and delete", async t => {
    const doc = { _id: id, creatorId: owner.id, slug: params.slug, engTitle: "Example", isPublic };
    const req = { user: actor, params };
    const read = actor ? { $or: [{ isPublic: true }, { creatorId: actor.id }] } : { isPublic: true };
    const accessible = visible[index] ? doc : null;
    const list = stub(t, db.Nasheed, "find", accessible ? [doc] : []);
    const find = stub(t, db.Nasheed, "findOne", accessible);
    assert.deepEqual((await invoke(n.index, req)).data.nasheeds, accessible ? [doc] : []);
    assert.deepEqual(args(list), [[read]]);
    for (const handler of [n.show, n.showById]) {
      const result = await invoke(handler, req);
      assert.equal(result.code, accessible ? 200 : 404);
      assert.equal(result.data.foundNasheed, accessible ?? undefined);
    }
    assert.deepEqual(args(find), [[{ slug: params.slug, ...read }], [{ _id: id, ...read }]]);
    const writes = [];
    const update = t.mock.method(db.Nasheed, "findOneAndUpdate", (filter, change) => {
      if (!editable[index] || ("isPublic" in change.$set && actor.id !== owner.id)) return null;
      writes.push(change);
      return { ...doc, ...change.$set };
    });
    const remove = stub(t, db.Nasheed, "findOneAndDelete", editable[index] ? doc : null);
    if (!actor) {
      for (const handler of [n.create, n.update, n.destroy]) {
        const denied = await invoke((request, res) => protect(request, res, () => handler(request, res)), req);
        assert.equal(denied.code, 401);
      }
      assert.equal(update.mock.callCount() + remove.mock.callCount(), 0);
      return;
    }
    const own = { creatorId: actor.id };
    const filter = { _id: id, ...(actor.admin ? { $or: [own, { isPublic: true }] } : own) };
    const options = { returnDocument: "after", runValidators: true };
    assert.equal((await invoke(n.update, { ...req, body: protectedFields })).code, 400);
    const title = { engTitle: "Revised" };
    const result = await invoke(n.update, { ...req, body: { ...protectedFields, ...title } });
    assert.equal(result.code, editable[index] ? 200 : 404);
    if (editable[index]) assert.deepEqual(result.data, { ...doc, ...title });
    assert.deepEqual(args(update), [[filter, { $set: title }, options]]);
    for (const value of [isPublic, !isPublic]) {
      const body = { ...title, isPublic: value };
      assert.equal((await invoke(n.update, { ...req, body })).code, actor.id === owner.id ? 200 : 404);
      assert.deepEqual(args(update).at(-1), [{ _id: id, ...own }, { $set: body }, options]);
    }
    assert.equal(writes.length, actor.id === owner.id ? 3 : Number(editable[index]));
    assert.equal((await invoke(n.destroy, req)).code, editable[index] ? 200 : 404);
    assert.deepEqual(args(remove), [[filter]]);
  });
}

const create = body => invoke(n.create, { user: owner, body });
test("slug normalization, sequential collisions, protected metadata and schema defaults", async t => {
  const exists = t.mock.method(db.Nasheed, "exists", ({ slug }) => ["hadi-dhkhr", "hadi-dhkhr-2"].includes(slug));
  const insert = t.mock.method(db.Nasheed, "create", async data => {
    const doc = new db.Nasheed(data);
    await doc.validate();
    return doc;
  });
  const titles = { engTitle: " Ḥādī — ذکر! ", arabTitle: "ذكر" };
  const result = await create({ ...titles, ...protectedFields });
  assert.equal(result.code, 200);
  assert.equal(result.data.isPublic, false);
  assert.match(result.data.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(exists.mock.callCount(), 3);
  assert.deepEqual(args(insert), [[{ ...titles, creatorId: owner.id, slug: "hadi-dhkhr-3" }]]);
});

test("invalid title fails before lookup and invalid schema fields fail validation", async t => {
  const exists = stub(t, db.Nasheed, "exists", false);
  for (const engTitle of [undefined, null, 4, "  ", "!!!"]) assert.equal((await create({ engTitle })).code, 400);
  assert.equal(exists.mock.callCount(), 0);
  await assert.rejects(new db.Nasheed({ type: "unknown" }).validate(), err =>
    ["slug", "creatorId", "engTitle", "arabTitle", "type"].every(key => err.errors[key]));
});

for (const [kind, status, count] of [["slug", 200, 2], ["arabTitle", 400, 1], ["exhausted", 409, 100]]) {
  test("simulated duplicate key: " + kind, async t => {
    stub(t, db.Nasheed, "exists", null);
    const insert = t.mock.method(db.Nasheed, "create", async doc => {
      if (kind === "slug" && doc.slug === "example-2") return doc;
      throw Object.assign(new Error("duplicate"), { code: 11000, keyPattern: { [kind === "exhausted" ? "slug" : kind]: 1 } });
    });
    const result = await create({ engTitle: "Example", arabTitle: "ذكر" });
    assert.equal(result.code, status);
    assert.equal(insert.mock.callCount(), count);
    if (status === 200) assert.equal(result.data.slug, "example-2");
  });
}

test("admin does not inherit slideshow ownership or access to private references", async t => {
  const show = stub(t, db.Slideshow, "findOne", lean(null));
  await assert.rejects(loadAccessiblePresentation("slideshow", id, admin.id), { status: 404 });
  assert.deepEqual(args(show), [[{ _id: id, creatorId: admin.id }]]);
  show.mock.mockImplementation(() => lean({ slides: [{ nasheedId: other.id }] }));
  const sources = stub(t, db.Nasheed, "find", lean([]));
  await assert.rejects(loadAccessiblePresentation("slideshow", id, admin.id), { status: 403 });
  assert.deepEqual(args(sources), [[{ _id: { $in: [other.id] }, $or: [{ isPublic: true }, { creatorId: admin.id }] }]]);
});
