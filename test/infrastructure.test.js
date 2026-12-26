"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { tmpdir } = require("node:os");
const { resolve } = require("node:path");
const mongoose = require("mongoose");
const { invoke, user, withEnv } = require("./support/fixtures");

test("the isolated child cannot read startup configuration or write application files", () => {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.HOME, tmpdir());
  for (const file of [".env", "server.js", "config/db.connections.js", "scripts"]) {
    assert.equal(process.permission.has("fs.read", resolve(file)), false);
  }
  assert.equal(process.permission.has("fs.write", resolve("package.json")), false);
  assert.equal(process.permission.has("fs.write", tmpdir()), true);
  assert.equal(process.permission.has("child"), false);
  assert.equal(mongoose.connection.readyState, 0);
  assert.equal(mongoose.get("bufferCommands"), false);
});

test("synthetic handlers and scoped service mocks restore their state", async t => {
  const actor = user(42);
  const storage = { read: () => { throw new Error("unconfigured fixture"); } };
  const original = storage.read;
  const name = "DHIKRPEDIA_FIXTURE_MODE";
  assert.equal(process.env[name], undefined);
  await t.test("exercise an injected service with a controlled clock", async child => {
    withEnv(child, name, "synthetic");
    let now = 1000;
    child.mock.method(storage, "read", id => ({ id, expires: now + 500 }));
    const handler = (req, res) => res.status(200).set("X-Mode", process.env[name])
      .json(storage.read(req.user.id));
    now += 250;
    const result = await invoke(handler, { user: actor });
    assert.equal(result.code, 200);
    assert.equal(result.headers.get("x-mode"), "synthetic");
    assert.deepEqual(result.data, { id: actor.id, expires: 1750 });
  });
  assert.equal(storage.read, original);
  assert.equal(process.env[name], undefined);
});
