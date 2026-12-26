"use strict";

const assert = require("node:assert/strict");

function objectId(number) {
  assert.ok(Number.isSafeInteger(number) && number > 0);
  return number.toString(16).padStart(24, "0");
}

function user(number, admin = false) {
  const id = objectId(number);
  return { id, _id: id, admin };
}

// Exercise the handler itself, without importing server.js or opening a port.
async function invoke(handler, request) {
  const headers = new Map();
  let sent = false;
  const res = {
    status(code) { this.code = code; return this; },
    set(name, value) { headers.set(name.toLowerCase(), String(value)); return this; },
    json(data) {
      assert.equal(sent, false, "response already sent");
      sent = true;
      this.data = data;
      return this;
    },
  };
  await handler({ params: {}, query: {}, body: {}, headers: {}, ...request }, res);
  assert.ok(sent, "handler did not send JSON");
  return { code: res.code ?? 200, data: res.data, headers };
}

// Scope synthetic configuration to a test, including its failure path.
function withEnv(t, name, value) {
  const previous = process.env[name];
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  process.env[name] = value;
}

module.exports = { objectId, user, invoke, withEnv };
