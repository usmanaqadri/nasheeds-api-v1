const { Server } = require("socket.io");
const db = require("../models");

const initializeSocket = (server) => {
  const io = new Server(server, {
    path: process.env.SOCKET_IO_PATH || "/api/v1/socket.io",
    cors: {
      origin: "*",
      methods: ["GET", "POST", "PUT", "DELETE"],
    },
  });

  io.on("connection", (socket) => {
    socket.on("join-session", async ({ sessionId } = {}) => {
      try {
        if (typeof sessionId !== "string") return;
        const session = await db.LiveSession.findOne({ sessionId });

        if (!session?.isActive) {
          return socket.emit("session-error", {
            message: "Session not found or inactive",
          });
        }

        await socket.join(sessionId);
        // Read again after joining so a switch during the first lookup isn't lost.
        const current = await db.LiveSession.findById(session._id);
        if (!current?.isActive) {
          socket.leave(sessionId);
          return socket.emit("session-ended", { sessionId, isActive: false });
        }
        return socket.emit("session-joined", current);
      } catch (error) {
        return socket.emit("session-error", { message: error.message });
      }
    });

    socket.on("leave-session", ({ sessionId } = {}) => {
      if (typeof sessionId !== "string") return;
      socket.leave(sessionId);
      socket.emit("session-left", { sessionId });
    });
  });

  return io;
};

module.exports = { initializeSocket };
