# Fish Cannon

`npm run dev` runs the game. `npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range.

## Capture model

Fish have no health. Every hit is one roll:

    p_capture = (RTP × rtpBias × norm) / (P_hit × multiplier), at most 1

- `P_hit` is the share of shots fired that hit any fish, measured by the simulator for each bet step.
- `norm` makes `rtpBias` average 1 across the fish that shots actually hit, so the total comes out at RTP.
- Both measurements live in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

The simulator runs the same rules code as the game (`src/core.ts`). Its reference player uses auto-fire with target lock.

"RTP per shot fired" values each simulated hit at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x150.

## RTP check

This section is written by `npm run sim`.

<!-- sim:start -->
Target 0.95 ±1% (0.9405 to 0.9595). 640,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9503** | 0.0003 | 0.9539 | 99.6% | 7.7 | 0.954 ± 0.006 | PASS |
| 2 | 9 | **0.9494** | 0.0004 | 0.9551 | 99.4% | 7.9 | 0.947 ± 0.006 | PASS |
| 5 | 10 | **0.9487** | 0.0004 | 0.9576 | 99.1% | 8.1 | 0.966 ± 0.006 | PASS |
| 10 | 11 | **0.9499** | 0.0007 | 0.9622 | 98.7% | 8.3 | 0.957 ± 0.006 | PASS |
| 20 | 12 | **0.9513** | 0.0008 | 0.9700 | 98.1% | 8.4 | 0.954 ± 0.006 | PASS |

Capture rate per hit:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 34.26% | 19.75% | 9.74% | 4.57% | 1.82% | 0.60% |
| 2 | 34.25% | 19.91% | 9.88% | 4.68% | 1.81% | 0.51% |
| 5 | 34.70% | 20.15% | 9.74% | 4.82% | 1.87% | 0.60% |
| 10 | 34.68% | 20.25% | 9.66% | 4.75% | 1.88% | 0.58% |
| 20 | 35.08% | 20.31% | 9.89% | 4.75% | 1.83% | 0.59% |

Mean shots to capture (misses included):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.9 | 5.1 | 10.3 | 22.0 | 55.2 | 167.8 |
| 2 | 2.9 | 5.1 | 10.2 | 21.5 | 55.7 | 199.0 |
| 5 | 2.9 | 5.0 | 10.4 | 21.0 | 54.1 | 169.1 |
| 10 | 2.9 | 5.0 | 10.5 | 21.3 | 53.8 | 174.6 |
| 20 | 2.9 | 5.0 | 10.3 | 21.5 | 55.6 | 172.7 |

RTP per shot fired for other ways of playing (information only, not part of the check):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| auto-fire, no lock | 0.939 | 0.935 | 0.929 | 0.922 | 0.922 |
| aiming by hand | 0.950 | 0.949 | 0.950 | 0.949 | 0.951 |
| lock, minnows only | 0.951 | 0.951 | 0.951 | 0.951 | 0.954 |
| lock, biggest fish only | 0.935 | 0.938 | 0.940 | 0.941 | 0.944 |
<!-- sim:end -->
