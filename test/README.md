# Backend tests

Use Node 24 with the existing local dependencies. Run `npm test` from the
backend root. No application environment file, credentials, database,
browser or listening server is needed.

Place CommonJS `*.test.js` files beside modules under controllers, models,
routes, services or utils, or under test. Use `node:test` and
`node:assert/strict`. Keep helpers under test/support without a test suffix.
Do not use bare `node --test` or run individual files directly. Those commands
bypass the isolation launcher.

The launcher sorts the allowlisted files and invokes each as a separate
Node program. Importing node:test runs the registered tests automatically.
This avoids Node scanning the repository root, which the child cannot read.
Failures and timeouts make npm exit nonzero. The per-test timeout is five
seconds and the child watchdog is twenty seconds. A normal test must exit
without forced shutdown.

Each file starts with a fresh module cache, a minimal test environment,
UTC and a disposable home/temp directory. Node permissions limit file access,
writes and child processes. The preload blocks ordinary network, DNS,
listener and Mongoose access. This is a regression guard for trusted tests,
not a security sandbox for arbitrary code. Never import server.js, database
startup, migrations or seed scripts. Do not use real credentials or services.

Use support/fixtures.js for synthetic users, IDs, JSON handler calls and
test-scoped environment overrides. Use t.mock.method for model and service
methods. For modules that initialize a client on import, install the boundary
double before requiring the consumer. Assert complete filters and check
denied operations have no side effects. Use injected clocks or t.mock.timers,
deferred promises and t.after for resources. Keep mutable state local to each
test and do not run shared-module mocks concurrently within a file.

The current harness exercises controllers in process and blocks all listeners.
It does not verify real database semantics, HTTP transports, Socket.IO
handshakes, cloud storage or PDF rendering.
