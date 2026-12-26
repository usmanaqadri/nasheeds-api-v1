const { Server } = require("socket.io");
const { createOriginPolicy } = require("../utils/originPolicy");
const { createSocketCors } = require("../utils/socketCors");
const db = require("../models");

const { createSocketError, classifySocketError } = require("../utils/socketErrors");
const { createSocketDiagnostics } = require("../utils/socketDiagnostics");
const { findSocketSession } = require("../utils/socketSessionQuery");
const { socketRateLimitPolicies } = require("../utils/socketRateLimitPolicies");
const { createSocketProtection } = require("../utils/socketProtection");
const { createSocketAdmission } = require("../utils/socketAdmission");
const { normalizeSessionId, serializeSession } = require("../utils/liveSession");

const initializeSocket = (
  server,
  originPolicy = createOriginPolicy(),
) => {
  const protection = createSocketProtection();
  const diagnostics = createSocketDiagnostics();

  const admission = createSocketAdmission(
    protection,
  );

  const io = new Server(server, {
    path:
      process.env.SOCKET_IO_PATH ||
      "/api/v1/socket.io",

    transports: ["polling", "websocket"],

    maxHttpBufferSize:
      socketRateLimitPolicies.maxHttpBufferSize,

    allowRequest: admission.allowRequest,

    cors: false,
  });

  // Validate origins before Engine.IO request verification.
  io.engine.use(createSocketCors(originPolicy));

  admission.attach(io, server);

  io.use((socket, next) => {
    const identity = admission.getIdentity(
      socket.conn,
    );

    if (!identity) {
      return next(
        new Error("Connection unavailable.")
      );
    }

    socket.data.clientIp = identity.address;

    return next();
  });

  io.on("connection", (socket) => {
    const socketState = protection.createSocketState(
      socket.data.clientIp,
    );

    const eventLimitError = new Error(
      "Socket event allowance exceeded.",
    );

    let eventLimitExceeded = false;

    socket.use((_packet, next) => {
      if (eventLimitExceeded) {
        return next(eventLimitError);
      }

      const result = protection.consumeEvent(
        socketState,
      );

      if (result.allowed) {
        return next();
      }

      eventLimitExceeded = true;

      if (socket.connected) {
        emitProtectionError(result);

        socket.disconnect(true);
      }

      return next(eventLimitError);
    });

    socket.on("error", (error) => {
      if (error === eventLimitError) {
        return;
      }

      // Unexpected socket errors terminate the connection.
      // Do not log arbitrary client-controlled error payloads.
      if (socket.connected) {
        socket.disconnect(true);
      }
    });

    const emitSessionError = (code, retryAfter) => {
      if (!socket.connected) {
        return;
      }

      return socket.emit(
        "session-error",
        createSocketError(code, retryAfter),
      );
    };

    const emitProtectionError = (result) => {
      return emitSessionError(
        result.code,
        result.retryAfter,
      );
    };
    let joinedSessionId = null;
    let pendingJoinSessionId = null;
    let joinVersion = 0;

    socket.on("join-session", async (payload) => {
      let reservation = null;
      let sessionId = null;
      let version = null;

      try {
        const rateResult =
          await protection.consumeSessionEvent(
            socketState,
            "join",
          );

        if (!socket.connected) {
          return;
        }

        if (!rateResult.allowed) {
          return emitProtectionError(rateResult);
        }

        sessionId = normalizeSessionId(
          payload?.sessionId,
        );

        if (!sessionId) {
          return emitSessionError(
            "INVALID_SESSION_CODE",
          );
        }

        const joinReservation =
          protection.reserveJoin(socketState);

        if (!joinReservation.allowed) {
          return emitProtectionError(
            joinReservation,
          );
        }

        reservation = joinReservation;

        pendingJoinSessionId = sessionId;

        version = ++joinVersion;

        const session = await findSocketSession(
          db.LiveSession,
          {
            sessionId,
            isActive: true,
          },
        );

        if (
          version !== joinVersion ||
          !socket.connected
        ) {
          return;
        }

        if (!session) {
          // Remove stale membership when rejoining
          // a session that is no longer active.
          if (joinedSessionId === sessionId) {
            socket.leave(sessionId);

            joinedSessionId = null;
          }

          return socket.emit("session-ended", {
            sessionId,
            isActive: false,
          });
        }

        // Room operations are synchronous with
        // our current in-memory adapter.
        if (
          joinedSessionId &&
          joinedSessionId !== sessionId
        ) {
          socket.leave(joinedSessionId);

          joinedSessionId = null;
        }

        socket.join(sessionId);

        joinedSessionId = sessionId;

        // Retrieve the latest state after joining.
        const current = await findSocketSession(
          db.LiveSession,
          {
            _id: session._id,
            sessionId,
            isActive: true,
          },
        );

        if (
          version !== joinVersion ||
          !socket.connected
        ) {
          return;
        }

        if (!current) {
          socket.leave(sessionId);

          joinedSessionId = null;

          return socket.emit("session-ended", {
            sessionId,
            isActive: false,
          });
        }

        return socket.emit(
          "session-joined",
          serializeSession(current),
        );

      } catch (error) {
        const code = classifySocketError(
          error,
          "SESSION_JOIN_FAILED",
        );

        diagnostics.report(code);

        if (
          !socket.connected ||
          (
            version !== null &&
            version !== joinVersion
          )
        ) {
          return;
        }

        if (
          reservation &&
          sessionId &&
          joinedSessionId === sessionId
        ) {
          socket.leave(sessionId);

          joinedSessionId = null;
        }

        return emitSessionError(code);
      } finally {
        if (reservation) {
          pendingJoinSessionId = null;

          reservation.release();
        }
      }
    });

    socket.on("leave-session", async (payload) => {
      try {
        const rateResult =
          await protection.consumeSessionEvent(
            socketState,
            "leave",
          );

        if (!socket.connected) {
          return;
        }

        if (!rateResult.allowed) {
          return emitProtectionError(rateResult);
        }

        const sessionId = normalizeSessionId(
          payload?.sessionId,
        );

        if (!sessionId) {
          return emitSessionError(
            "INVALID_SESSION_CODE",
          );
        }

        // Only invalidate a join targeting
        // the session being left.
        if (pendingJoinSessionId === sessionId) {
          joinVersion++;
        }

        // Only remove membership in the
        // currently joined live session.
        if (joinedSessionId === sessionId) {
          socket.leave(sessionId);

          joinedSessionId = null;
        }

        return socket.emit("session-left", {
          sessionId,
        });

      } catch (error) {
        const code = "SESSION_LEAVE_FAILED";

        diagnostics.report(code);

        return emitSessionError(code);
      }
    });

    socket.on("disconnect", () => {
      // Invalidate any outstanding join result.
      joinVersion++;

      // Socket.IO removes actual room membership.
      joinedSessionId = null;
    });
  });

  return io;
};

module.exports = { initializeSocket };
