const { performance } = require("node:perf_hooks");

const {
    BoundedRateLimitStore,
} = require("./boundedRateLimitStore");

const {
    getIpRateLimitKey,
} = require("./rateLimiter");

const {
    socketRateLimitPolicies,
} = require("./socketRateLimitPolicies");

const createFixedWindowCounter = (windowMs, limit) => {
    let totalHits = 0;
    let resetAt = 0;

    return {
        consume() {
            const now = performance.now();

            if (now >= resetAt) {
                totalHits = 0;
                resetAt = now + windowMs;
            }

            if (totalHits >= limit) {
                return {
                    allowed: false,
                    retryAfter: Math.max(
                        1,
                        Math.ceil((resetAt - now) / 1000),
                    ),
                };
            }

            totalHits++;

            return {
                allowed: true,
                retryAfter: 0,
            };
        },
    };
};

const createIpCounter = (policy) => {
    const store = new BoundedRateLimitStore({
        maxKeys: policy.maxKeys,
    });

    store.init({
        windowMs: policy.windowMs,
    });

    return store;
};

const consumeIpCounter = async (store, key, limit) => {
    const result = await store.increment(key);

    if (result.totalHits > limit) {
        return {
            allowed: false,
            retryAfter: Math.max(
                1,
                Math.ceil(
                    (result.resetTime.getTime() - Date.now()) / 1000,
                ),
            ),
        };
    }

    return {
        allowed: true,
        retryAfter: 0,
    };
};

const denied = (code, retryAfter = 0) => ({
    allowed: false,
    code,
    retryAfter,
});

const createSocketProtection = (
    policies = socketRateLimitPolicies,
) => {
    const handshakeIpStore = createIpCounter(
        policies.handshake,
    );

    const joinIpStore = createIpCounter(
        policies.join,
    );

    const leaveIpStore = createIpCounter(
        policies.leave,
    );

    const globalHandshakeCounter =
        createFixedWindowCounter(
            policies.handshake.windowMs,
            policies.handshake.maxGlobal,
        );

    const connectionsByIp = new Map();

    let activeConnections = 0;
    let activeJoins = 0;
    let closed = false;

    const consumeHandshake = async (address) => {
        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        const key = getIpRateLimitKey(address);

        const ipResult = await consumeIpCounter(
            handshakeIpStore,
            key,
            policies.handshake.maxPerIp,
        );

        if (!ipResult.allowed) {
            return denied(
                "IP_HANDSHAKE_LIMIT",
                ipResult.retryAfter,
            );
        }

        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        const globalResult = globalHandshakeCounter.consume();

        if (!globalResult.allowed) {
            return denied(
                "GLOBAL_HANDSHAKE_LIMIT",
                globalResult.retryAfter,
            );
        }

        return {
            allowed: true,
            key,
        };
    };

    const reserveConnection = (key) => {
        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        if (activeConnections >= policies.connections.maxGlobal) {
            return denied("GLOBAL_CONNECTION_LIMIT");
        }

        const current = connectionsByIp.get(key) || 0;

        if (current >= policies.connections.maxPerIp) {
            return denied("IP_CONNECTION_LIMIT");
        }

        activeConnections++;

        connectionsByIp.set(key, current + 1);

        let released = false;

        return {
            allowed: true,

            release() {
                if (released) return;

                released = true;
                activeConnections--;

                const remaining =
                    (connectionsByIp.get(key) || 0) - 1;

                if (remaining <= 0) {
                    connectionsByIp.delete(key);
                } else {
                    connectionsByIp.set(key, remaining);
                }
            },
        };
    };

    const createSocketState = (address) => ({
        key: getIpRateLimitKey(address),

        events: createFixedWindowCounter(
            policies.events.windowMs,
            policies.events.maxPerSocket,
        ),

        join: createFixedWindowCounter(
            policies.join.windowMs,
            policies.join.maxPerSocket,
        ),

        leave: createFixedWindowCounter(
            policies.leave.windowMs,
            policies.leave.maxPerSocket,
        ),

        activeJoins: 0,
    });

    const consumeEvent = (state) => {
        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        const result = state.events.consume();

        if (!result.allowed) {
            return denied(
                "SOCKET_EVENT_LIMIT",
                result.retryAfter,
            );
        }

        return { allowed: true };
    };

    const consumeSessionEvent = async (state, event) => {
        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        if (event !== "join" && event !== "leave") {
            throw new TypeError("Invalid session event.");
        }

        const localResult = state[event].consume();

        if (!localResult.allowed) {
            return denied(
                event === "join"
                    ? "SOCKET_JOIN_LIMIT"
                    : "SOCKET_LEAVE_LIMIT",
                localResult.retryAfter,
            );
        }

        const store =
            event === "join"
                ? joinIpStore
                : leaveIpStore;

        const ipResult = await consumeIpCounter(
            store,
            state.key,
            policies[event].maxPerIp,
        );

        if (!ipResult.allowed) {
            return denied(
                event === "join"
                    ? "IP_JOIN_LIMIT"
                    : "IP_LEAVE_LIMIT",
                ipResult.retryAfter,
            );
        }

        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        return { allowed: true };
    };

    const reserveJoin = (state) => {
        if (closed) {
            return denied("PROTECTION_CLOSED");
        }

        if (
            state.activeJoins >=
            policies.join.maxConcurrentPerSocket
        ) {
            return denied("SOCKET_JOIN_BUSY", 1);
        }

        if (
            activeJoins >=
            policies.join.maxConcurrentGlobal
        ) {
            return denied("GLOBAL_JOIN_BUSY", 1);
        }

        state.activeJoins++;
        activeJoins++;

        let released = false;

        return {
            allowed: true,

            release() {
                if (released) return;

                released = true;
                state.activeJoins--;
                activeJoins--;
            },
        };
    };

    const getStats = () => ({
        activeConnections,
        activeConnectionIps: connectionsByIp.size,
        activeJoins,

        trackedHandshakeIps:
            handshakeIpStore.clients.size,

        trackedJoinIps:
            joinIpStore.clients.size,

        trackedLeaveIps:
            leaveIpStore.clients.size,

        closed,
    });

    const shutdown = () => {
        if (closed) return;

        closed = true;

        handshakeIpStore.shutdown();
        joinIpStore.shutdown();
        leaveIpStore.shutdown();
    };

    return {
        consumeHandshake,
        reserveConnection,
        createSocketState,
        consumeEvent,
        consumeSessionEvent,
        reserveJoin,
        getStats,
        shutdown,
    };
};

module.exports = {
    createFixedWindowCounter,
    createSocketProtection,
};