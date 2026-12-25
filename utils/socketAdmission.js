const { resolveClientIp } = require("./clientIp");

const {
    socketRateLimitPolicies,
} = require("./socketRateLimitPolicies");

const createSocketAdmission = (
    protection,
    policies = socketRateLimitPolicies,
) => {
    const pending = new Map();
    const admittedConnections = new WeakMap();

    let closed = false;
    let engine = null;
    let httpServer = null;

    const detachPending = (req, entry) => {
        if (pending.get(req) !== entry) {
            return false;
        }

        pending.delete(req);

        clearTimeout(entry.timer);

        entry.networkSocket.removeListener(
            "close",
            entry.onClose,
        );

        return true;
    };

    const releasePending = (
        req,
        entry,
        destroySocket = false,
    ) => {
        if (!detachPending(req, entry)) {
            return;
        }

        try {
            if (
                destroySocket &&
                !entry.networkSocket.destroyed
            ) {
                entry.networkSocket.destroy();
            }
        } finally {
            entry.reservation.release();
        }
    };

    const authorize = async (req) => {
        if (closed) {
            return {
                allowed: false,
                code: "PROTECTION_CLOSED",
            };
        }

        const networkSocket = req.socket;

        if (
            !networkSocket ||
            networkSocket.destroyed
        ) {
            return {
                allowed: false,
                code: "CONNECTION_CLOSED",
            };
        }

        const address = resolveClientIp(req);

        const handshake =
            await protection.consumeHandshake(address);

        if (!handshake.allowed) {
            return handshake;
        }

        // Recheck after the asynchronous counter operation.
        if (closed || networkSocket.destroyed) {
            return {
                allowed: false,
                code: "CONNECTION_CLOSED",
            };
        }

        if (pending.has(req)) {
            return {
                allowed: false,
                code: "DUPLICATE_HANDSHAKE",
            };
        }

        const reservation =
            protection.reserveConnection(handshake.key);

        if (!reservation.allowed) {
            return reservation;
        }

        const entry = {
            reservation,
            networkSocket,

            identity: Object.freeze({
                address,
                key: handshake.key,
            }),

            timer: null,
            onClose: null,
        };

        try {
            entry.onClose = () => {
                releasePending(req, entry);
            };

            pending.set(req, entry);

            networkSocket.once(
                "close",
                entry.onClose,
            );

            entry.timer = setTimeout(() => {
                releasePending(req, entry, true);
            }, policies.handshake.pendingTimeoutMs);

            entry.timer.unref();

            return { allowed: true };

        } catch (error) {
            releasePending(req, entry, true);
            reservation.release();

            throw error;
        }
    };

    const allowRequest = (req, callback) => {
        authorize(req).then(
            (result) => {
                if (!result.allowed) {
                    callback(
                        "Connection temporarily unavailable.",
                        false,
                    );

                    return;
                }

                if (
                    closed ||
                    req.socket.destroyed ||
                    !pending.has(req)
                ) {
                    const entry = pending.get(req);

                    if (entry) {
                        releasePending(req, entry, true);
                    }

                    callback(
                        "Connection unavailable.",
                        false,
                    );

                    return;
                }

                callback(null, true);
            },

            () => {
                callback(
                    "Connection unavailable.",
                    false,
                );
            },
        );
    };

    const onConnectionError = ({ req }) => {
        const entry = pending.get(req);

        if (entry) {
            releasePending(req, entry);
        }
    };

    const onConnection = (connection) => {
        const req = connection.request;

        const entry = pending.get(req);

        if (
            closed ||
            !entry ||
            entry.networkSocket.destroyed ||
            connection.readyState !== "open"
        ) {
            if (entry) {
                releasePending(req, entry, true);
            }

            connection.close(true);

            return;
        }

        detachPending(req, entry);

        admittedConnections.set(
            connection,
            entry.identity,
        );

        const release = () => {
            admittedConnections.delete(connection);
            entry.reservation.release();
        };

        connection.once("close", release);

        if (connection.readyState === "closed") {
            release();
        }
    };

    const shutdown = () => {
        if (closed) return;

        closed = true;

        for (const [req, entry] of pending) {
            releasePending(req, entry, true);
        }

        protection.shutdown();
    };

    const attach = (io, server) => {
        if (closed) {
            throw new Error(
                "Socket admission has been shut down.",
            );
        }

        if (engine) {
            throw new Error(
                "Socket admission is already attached.",
            );
        }

        engine = io.engine;
        httpServer = server;

        engine.prependListener(
            "connection",
            onConnection,
        );

        engine.on(
            "connection_error",
            onConnectionError,
        );

        httpServer.once("close", shutdown);
    };

    const isAdmitted = (connection) => {
        return (
            !closed &&
            admittedConnections.has(connection) &&
            connection.readyState === "open"
        );
    };

    const getIdentity = (connection) => {
        if (!isAdmitted(connection)) {
            return null;
        }

        return admittedConnections.get(connection);
    };

    const getStats = () => ({
        pendingConnections: pending.size,
        closed,
    });

    return {
        allowRequest,
        attach,
        shutdown,
        isAdmitted,
        getIdentity,
        getStats,
    };
};

module.exports = {
    createSocketAdmission,
};