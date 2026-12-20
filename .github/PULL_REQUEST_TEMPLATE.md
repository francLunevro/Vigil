## Summary

Describe the change, the root cause (for bug fixes), and any security, privacy, or migration impacts.

## Verification

- [ ] `npm test` passes
- [ ] `npm run lint` passes
- [ ] `npm run build:web` succeeds
- [ ] `node scripts/verify-data-args.mjs` reports `BAD: 0`
- [ ] `npm audit --audit-level=high` passes
- [ ] Regression tests added for new behavior, permission checks, or migrations
- [ ] Verified no secrets, credentials, databases, or third-party PII are included
