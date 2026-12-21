# 5.7.6 migration reliability

Prepared on 2026-12-21. Includes the [index build diagnostics](model-init-errors.md)
from PR #98. Publication and tagging follow review and merge.

- A busy migration lock remains a successful skip for replicas. Deployments
  can use `--fail-on-lock` to exit 1 regardless of log level.
- Anonymous locks keep their boolean API. The migration runner owns a renewable
  lease on the same record. A fresh owner per acquisition protects a successor
  from a late release. The runner renews during long work and checks ownership
  around each `up()`. A lost lease fails the run. An in-flight `up()` can have
  side effects, so migrations still need to be idempotent.

Verified on isolated MongoDB and Redis. Eight CLI scenarios passed with warnings
muted. The full suites passed on Node 26 (1,314) and Bun (1,284), along with
Biome, both TypeScript projects and the installed package smoke test.

The final lockfile uses rate-limiter-flexible 11.9.0, Sentry 11.29.0 and
i18next 27.2.16. A clean install left no in-range updates for installed
packages. The runtime and peer ranges are unchanged.
