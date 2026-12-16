# 5.7.5 dependency refresh

Prepared 2026-12-16 after [PR #96](https://github.com/adaptivestone/framework/pull/96)
and before publication. See [release preparation](release-5.7.5.md).

## Decisions

- Keep version 5.7.5. Update the lockfile within the existing runtime and
  development ranges. Mongoose resolves to 9.13.6, rate-limiter-flexible
  to 11.8.0, both direct Sentry packages to 11.27.0, i18next to 27.2.13,
  i18next-fs-backend to 2.7.4, @types/node to 26.6.12 and lefthook to 2.3.3.
- Move the development range for oxc-parser from ^0.161.0 to ^0.163.0.
  The public optional peer range already accepts both versions.
- Update Biome and its schema to 2.6.11. The formatter compacts six type
  unions across four source files and a code sample. Keep those layout
  changes in a separate commit.
- Keep the optional email module out of the development install. Applications
  that use the mailer supply their own version.

## Verification

- Clean install from package-lock.json. Checked all 10 Biome binaries,
  19 direct parser bindings and 11 lefthook binaries in the lockfile.
  Their platform restrictions, dev flags and optional flags are preserved.
- The 13 generated files, including fixture routes, match the 0.161.0
  baseline byte for byte.
- Both npm audits reported zero known vulnerabilities. The only item left
  in npm outdated is the uninstalled optional email peer.
- Biome and both TypeScript configurations passed with code generation.
- Node 26.13.1 passed all 1,304 tests using Redis and MongoDB, with no skips.
- Bun 1.4.0 and 1.4.5 each passed 1,274 tests.
- Packaging smoke tests passed on Node 24.22.3 and 26.13.1, and on both
  Bun versions with MongoDB required. The package still contains 415 files.
  All 184 compiled JavaScript files in dist are byte-identical to the build
  from 775c902.
