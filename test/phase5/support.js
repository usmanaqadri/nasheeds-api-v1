"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { user, objectId, invoke, withEnv } = require("../support/fixtures");
const db = require("../../models");
const owner = user(1), other = user(2), admin = user(3, true), id = objectId(10);
const lean = value => ({ lean: async () => value });
const args = mock => mock.mock.calls.map(call => call.arguments);
function stub(t, target, key, result) {
  return t.mock.method(target, key, () => result);
}
function logs(t) {
  return t.mock.method(console, "error", () => {});
}
module.exports = { test, assert, user, objectId, invoke, withEnv, db, owner, other, admin, id, lean, args, stub, logs };
