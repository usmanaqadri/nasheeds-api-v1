const { isIP } = require("node:net");

const normalizeIp = (value) => {
    if (typeof value !== "string") return null;

    const ip = value.trim().toLowerCase();

    // Scoped IPv6 addresses are not valid public client identities.
    if (ip.includes("%")) return null;

    const version = isIP(ip);

    if (version === 4) return ip;
    if (version !== 6) return null;

    // Canonicalize equivalent IPv6 representations.
    let canonical;

    try {
        canonical = new URL(`http://[${ip}]/`)
            .hostname.slice(1, -1);
    } catch {
        return null;
    }

    // Convert IPv4-mapped IPv6 addresses to plain IPv4.
    const mapped = canonical.match(
        /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
    );

    if (mapped) {
        const high = parseInt(mapped[1], 16);
        const low = parseInt(mapped[2], 16);

        return [
            high >>> 8,
            high & 255,
            low >>> 8,
            low & 255,
        ].join(".");
    }

    return canonical;
};

const isTrustedProxy = (address) => {
    const ip = normalizeIp(address);

    return ip === "127.0.0.1" || ip === "::1";
};

const resolveClientIp = (request) => {
    const peerIp = normalizeIp(
        request?.socket?.remoteAddress,
    );

    if (!peerIp) return null;

    // Never trust forwarding headers from an untrusted peer.
    if (!isTrustedProxy(peerIp)) {
        return peerIp;
    }

    // Nginx supplies exactly one sanitized client IP.
    const forwarded = normalizeIp(
        request.headers?.["x-forwarded-for"],
    );

    return forwarded || peerIp;
};

module.exports = {
    normalizeIp,
    isTrustedProxy,
    resolveClientIp,
};