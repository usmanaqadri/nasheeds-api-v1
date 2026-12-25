const express = require("express");
const http = require("http");
const app = express();
const { isTrustedProxy } = require("./utils/clientIp");
const { rateLimitPolicies } = require("./utils/rateLimitPolicies");
const { requestBodyPolicies: bodies } = require("./utils/requestBodyPolicies");
const { handleRequestBodyError } = require("./utils/requestBodyErrors");

// Trust forwarding headers from the immediate loopback peer only.
app.set("trust proxy", (ip, hop) => {
  return hop === 0 && isTrustedProxy(ip);
});
const { createHttpCors } = require("./utils/httpCors");
const { createOriginPolicy } = require("./utils/originPolicy");
require("dotenv").config();

const originPolicy = createOriginPolicy();
const { Nasheed } = require("./models");
const { createSharePreviewHandler } = require("./utils/sharePreview");
const { initializeSocket } = require("./services/socket");

const PORT = process.env.PORT || 3001;

//req db connection
require("./config/db.connections");

// Enforce approved origins before rate limiting and body parsing.
// Keep CORS response headers available on rate-limit responses.
app.use(createHttpCors(originPolicy));

// Lightweight health endpoint.
// Keep independent of application rate-limit counters.
app.get("/api/v1/", (req, res) => {
  const today = new Date();

  res.send(`
    <h1>Hello! This is the Nasheeds All Night backend API</h1>
    <p>Thanks for using our app</p>
    <p>${today}</p>
  `);
});

// Baseline IP protection before request body parsing.
app.use("/api/v1", rateLimitPolicies.api);

// Request bodies are parsed by endpoint-specific middleware.

const routes = require("./routes");
const server = http.createServer(app);
const io = initializeSocket(server, originPolicy);

app.set("io", io);

app.get(
  "/api/v1/share-preview",
  rateLimitPolicies.sharePreview,
  bodies.standard,
  createSharePreviewHandler(Nasheed),
);
app.use("/api/v1/live-session", routes.liveSession);
app.use("/api/v1/nasheed", routes.nasheed);
app.use("/api/v1/slideshow", routes.slideshow);
app.use("/api/v1/user", routes.user);
app.use("/api/v1/performance", routes.performance);

// Bound request bodies on unmatched API endpoints.
app.use("/api/v1", bodies.standard);

// Return safe, structured request body errors.
app.use(handleRequestBodyError);

if (require.main === module) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Server running on 127.0.0.1:${PORT}`);
  });
}

module.exports = { app, server, io };
