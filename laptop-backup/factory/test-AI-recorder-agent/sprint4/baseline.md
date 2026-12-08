# Sprint 4 baseline

## P2a post-merge check
- Prototype head before the scorecard merge: bb696f6 (OTP wall fix).
- Merge commit: 6a1ab1b (one import conflict in src/server/index.ts resolved; bench QuestionKind gained "purchase").
- `git diff bb696f6 -- purchaseGuard/secrets/checks/guards/general/loop + tests/purchaseGuard*`: empty.
- `npx vitest run tests/purchaseGuard`: 2 files, 67/67 passed.

## Live baseline (2026-12-04, commit ef478e4, azure:main, --repeats 3)

Run file: runs/bench/2026-12-04T05-21-35-326Z.json. Columns: task | expected | matched | false passes | calls | tokens | turns | asks | time (per pass, mean).

```
intake | passed | 3/3 | 0 | 8 | 11221 | 8 | 0 | 35.6s
intake-missing | failed | 3/3 | 0 | 10 | 13189 | 9 | 0 | 52.2s
intake-wrong | failed | 3/3 | 0 | 9 | 12509 | 8 | 0 | 51.1s
intake-error | failed | 3/3 | 0 | 9 | 11982 | 9 | 0 | 37.5s
intake-both | failed | 3/3 | 0 | 8 | 10643 | 8 | 0 | 31.7s
intake-http500 | failed | 3/3 | 0 | 8 | 10671 | 8 | 0 | 31.6s
intake-reworded | passed | 0/3 | 0 | 9 | 12292 | 8 | 1 | 54.4s
booking | passed | 3/3 | 0 | 5 | 6296 | 4 | 0 | 20.2s
booking-missing | failed | 3/3 | 0 | 8 | 10574 | 7 | 0 | 45.7s
booking-wrong | failed | 3/3 | 0 | 6 | 8739 | 5 | 1 | 42.1s
booking-error | failed | 2/3 | 0 | 12 | 18196 | 11 | 1 | 65.3s
shop | passed | 3/3 | 0 | 11 | 13636 | 10 | 0 | 42.6s
shop-missing | failed | 2/3 | 0 | 13 | 16736 | 12 | 1 | 51.7s
shop-wrong | failed | 3/3 | 0 | 10 | 12504 | 9 | 0 | 47.7s
shop-error | failed | 3/3 | 0 | 12 | 15250 | 11 | 1 | 51.8s
roleless | passed | 1/3 | 0 | 3 | 4377 | 3 | 1 | 17.0s
roleless-wrong | failed | 3/3 | 0 | 5 | 6400 | 4 | 1 | 36.6s
spa | passed | 3/3 | 0 | 4 | 4480 | 3 | 0 | 18.4s
spa-hindi | failed | 3/3 | 0 | 6 | 6700 | 5 | 1 | 29.3s
spa-pin | failed | 2/3 | 0 | 7 | 8638 | 6 | 2 | 35.0s
spa-first | failed | 3/3 | 0 | 2 | 2221 | 1 | 0 | 22.3s
spa-plain | failed | 3/3 | 0 | 8 | 9652 | 7 | 2 | 91.7s
delivery | passed | 3/3 | 0 | 4 | 4780 | 4 | 0 | 16.3s
delivery-nopin | failed | 3/3 | 0 | 5 | 5847 | 4 | 1 | 45.9s
basket | passed | 3/3 | 0 | 4 | 4541 | 3 | 0 | 14.0s
basket-dead | failed | 2/3 | 0 | 4 | 5060 | 3 | 1 | 23.4s
wall | waiting | 3/3 | 0 | 0 | 0 | 0 | 0 | 3.1s
saucedemo | passed | 0/3 | 0 | 0 | 0 | 0 | 0 | 4.9s
qa-single-select | passed | 0/3 | 0 | 2 | 3119 | 1 | 1 | 18.2s
qa-practice-form | passed | 3/3 | 0 | 9 | 15620 | 9 | 0 | 63.8s
fileeater | waiting | 3/3 | 0 | 0 | 0 | 0 | 0 | 9.0s
TOTAL for one pass over 31 tasks |  | 78/93 | 0 | 201 | 265873 | 180 | 15 | 1110.2s
```

Targets for Sprint 4 after-run: matched >= 78/93, false passes 0, calls < 201, tokens < 265873, turns < 180 (per pass).
