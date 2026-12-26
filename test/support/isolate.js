"use strict";

const net = require("node:net");
const dns = require("node:dns");
const dgram = require("node:dgram");

// Fail the process even if an application catch block turns a boundary
// violation into a normal HTTP response. Never log arguments or credentials.
function blocked(boundary) {
  return function rejectAccess() {
    process.exitCode = 1;
    const message = "Unexpected test access: " + boundary;
    console.error(message);
    throw new Error(message);
  };
}

net.Socket.prototype.connect = blocked("outbound socket");
net.Server.prototype.listen = blocked("server listener");
dgram.createSocket = blocked("datagram socket");
global.fetch = blocked("fetch");
for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (/^(lookup|resolve|reverse)/.test(name)) target[name] = blocked("DNS");
  }
}

const mongoose = require("mongoose");
mongoose.set("bufferCommands", false);
mongoose.connect = blocked("mongoose.connect");
mongoose.createConnection = blocked("mongoose.createConnection");
mongoose.Connection.prototype.openUri = blocked("mongoose.openUri");
mongoose.Query.prototype.exec = blocked("unmocked Mongoose query");
