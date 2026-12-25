const SECOND = 1000;
const MINUTE = 60 * SECOND;

const socketRateLimitPolicies = Object.freeze({
    maxHttpBufferSize: 16 * 1024,

    connections: Object.freeze({
        maxGlobal: 250,
        maxPerIp: 200,
    }),

    handshake: Object.freeze({
        windowMs: MINUTE,
        maxGlobal: 1000,
        maxPerIp: 300,
        maxKeys: 2000,
        pendingTimeoutMs: 10 * SECOND,
    }),

    events: Object.freeze({
        windowMs: MINUTE,
        maxPerSocket: 60,
    }),

    database: Object.freeze({
        maxTimeMS: 1500,
        operationTimeoutMs: 5 * SECOND,
    }),

    diagnostics: Object.freeze({
        windowMs: MINUTE,
        maxLogs: 10,
    }),

    join: Object.freeze({
        windowMs: MINUTE,
        maxPerSocket: 20,
        maxPerIp: 300,
        maxKeys: 2000,
        maxConcurrentPerSocket: 1,
        maxConcurrentGlobal: 20,
    }),

    leave: Object.freeze({
        windowMs: MINUTE,
        maxPerSocket: 30,
        maxPerIp: 600,
        maxKeys: 2000,
    }),
});

module.exports = {
    socketRateLimitPolicies,
};