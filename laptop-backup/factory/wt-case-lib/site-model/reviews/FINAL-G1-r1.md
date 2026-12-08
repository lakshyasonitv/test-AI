# FINAL G1 r1 (in progress)
Base 344a396, tip b55d50c.
- 13 new test files + exploreMap + multiTenancy: each green one at a time.
- exploreMap.test.ts unchanged vs base. skills/src/agent diff empty. Fingerprint 46765c190fe6453b.
- Migrations: exactly one new .sql (20261208120000_project_signin_credentials.sql). salesforceOAuth.ts unchanged (AC32).
- AC test refs found for all but AC32/34/36/37 by tag (34 covered by migrationSiteModel; 36 = bench+fingerprint; 37 = existing suites; 32 = diff empty). 
- Full suite, typecheck, web build, bench: pending.
