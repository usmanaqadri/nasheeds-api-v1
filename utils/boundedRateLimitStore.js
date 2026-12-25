const DEFAULT_MAX_KEYS = 10000;
const MAX_TIMER_MS = 2147483647;

class BoundedRateLimitStore {
    constructor({ maxKeys = DEFAULT_MAX_KEYS } = {}) {
        if (!Number.isSafeInteger(maxKeys) || maxKeys <= 0) {
            throw new TypeError("maxKeys must be a positive integer.");
        }

        this.maxKeys = maxKeys;
        this.localKeys = true;
        this.clients = new Map();
        this.overflow = null;
        this.windowMs = null;
        this.interval = null;
    }

    init(options) {
        const { windowMs } = options;

        if (
            !Number.isSafeInteger(windowMs) ||
            windowMs <= 0 ||
            windowMs > MAX_TIMER_MS
        ) {
            throw new TypeError("Invalid rate-limit window.");
        }

        if (this.interval) {
            clearInterval(this.interval);
        }

        this.clients.clear();
        this.overflow = null;
        this.windowMs = windowMs;

        this.interval = setInterval(() => {
            this.clearExpired();
        }, Math.min(windowMs, 30000));

        this.interval.unref();
    }

    createClient(now) {
        return {
            totalHits: 0,
            resetTime: new Date(now + this.windowMs),
        };
    }

    clearExpired(now = Date.now()) {
        // Entries are inserted in expiration order.
        for (const [key, client] of this.clients) {
            if (client.resetTime.getTime() > now) {
                break;
            }

            this.clients.delete(key);
        }

        if (
            this.overflow &&
            this.overflow.resetTime.getTime() <= now
        ) {
            this.overflow = null;
        }
    }

    snapshot(client) {
        if (!client) return undefined;

        return {
            totalHits: client.totalHits,
            resetTime: new Date(client.resetTime.getTime()),
        };
    }

    async get(key) {
        this.clearExpired();

        return this.snapshot(this.clients.get(key));
    }

    async increment(key) {
        if (this.windowMs === null) {
            throw new Error("Rate-limit store is not initialized.");
        }

        const now = Date.now();

        this.clearExpired(now);

        let client = this.clients.get(key);

        if (!client) {
            if (this.clients.size < this.maxKeys) {
                client = this.createClient(now);
                this.clients.set(key, client);
            } else {
                if (!this.overflow) {
                    this.overflow = this.createClient(now);
                }

                client = this.overflow;
            }
        }

        client.totalHits = Math.min(
            client.totalHits + 1,
            Number.MAX_SAFE_INTEGER,
        );

        return this.snapshot(client);
    }

    async decrement(key) {
        this.clearExpired();

        const client = this.clients.get(key);

        if (client && client.totalHits > 0) {
            client.totalHits--;
        }
    }

    async resetKey(key) {
        this.clients.delete(key);
    }

    async resetAll() {
        this.clients.clear();
        this.overflow = null;
    }

    shutdown() {
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
        }

        this.clients.clear();
        this.overflow = null;
        this.windowMs = null;
    }
}

module.exports = {
    DEFAULT_MAX_KEYS,
    BoundedRateLimitStore,
};