# Interactive Pi benchmark

Opt-in, not a test or a performance gate. Run from the repository root on a quiet Linux machine with Python 3, the repository's Node version and `npm ci` dependencies. Extract the matching [official Pi release](https://github.com/earendil-works/pi/releases) for your platform, checking its archive against the release's `SHA256SUMS`. Keep the executable alongside its bundled assets.

```sh
PI_BINARY=/path/to/extracted/pi
python3 pi/bench/bench.py --binary "$PI_BINARY" > baseline.jsonl
python3 pi/bench/summary.py baseline.jsonl
```

Add `--split` to `bench.py` to include both single-decoration comparisons. Add `--smoke` to **both** commands to check the harness instead of collecting comparable timings (one round, four keys, two resizes). Capture stderr separately if saving runtime versions. Don't append runs to the same file.

The harness probes `node_modules/.bin/pi` and the supplied binary in separate untimed extension hosts. It checks Node vs Bun, the compiled process's executable path and matching Pi versions. It does not authenticate the release. Each measured launch uses a fresh temporary home, working directory and Pi settings under `.amp/in/orb-backup`, fullscreen dark mode, offline mode and a fake loopback provider. It replays a completed session, never submits the draft or runs the recorded commands. Context files, skills and prompt templates are off throughout; normal Pi built-ins stay enabled.

- `raw`: stock Pi, no package.
- `features`: all repository extensions except the prompt and transcript decorations.
- `full`: whole repository package.
- `prompt` and `transcript` (`--split`): features plus just `project-path` / `ui-prompt` or `tool-preview` / `ui-transcript`, respectively.

Six rounds alternate runtime order and rotate mode order, reversing it for the last three rounds. Each combination opens a short conversation and one with 120 recorded bash calls/results (72 processes total, 120 with `--split`). Open measures from before PTY fork to the synchronized output frame containing the replay's final reply at 100×30. After 320 ms, type 25 characters, then alternate widths 48 and 100 six times. Measure from write or resize to the end of synchronized output showing the draft; pause 40 ms after keys and 70 ms after resizes. These are PTY output times, not display paint or model latency.

## Baseline: `fd48754`

From `fd48754.jsonl` (Pi 1.10.0). Each row pools 150 key and 72 resize samples; p50 is the median, p95 the nearest rank. Open and first key each summarize six launches. Compare like runtimes and session sizes on the same host; machine load and caches affect results.

| Runtime | Tools | Mode | Open median (min–max) ms | Key p50/p95 ms | Resize p50/p95 ms | First key median ms |
|---|---:|---|---:|---:|---:|---:|
| node | 0 | raw | 626.29 (609.89–658.72) | 1.30/2.41 | 2.78/4.76 | 7.13 |
| node | 0 | features | 757.36 (721.43–816.60) | 1.38/2.77 | 2.95/4.62 | 5.93 |
| node | 0 | full | 761.27 (753.63–831.65) | 1.44/2.71 | 3.14/5.42 | 6.21 |
| node | 120 | raw | 668.15 (612.58–711.47) | 2.08/3.96 | 5.96/8.54 | 6.95 |
| node | 120 | features | 776.01 (743.16–905.94) | 1.93/3.10 | 6.16/10.37 | 6.79 |
| node | 120 | full | 785.01 (760.65–814.98) | 2.69/5.82 | 3.91/6.23 | 7.68 |
| binary | 0 | raw | 634.74 (598.29–716.92) | 1.45/5.94 | 2.78/9.81 | 6.07 |
| binary | 0 | features | 757.33 (730.58–801.71) | 1.58/3.27 | 2.79/3.99 | 6.00 |
| binary | 0 | full | 764.96 (729.13–802.09) | 1.70/4.21 | 2.84/3.90 | 7.67 |
| binary | 120 | raw | 658.04 (632.70–696.41) | 1.94/6.63 | 4.40/10.89 | 8.78 |
| binary | 120 | features | 795.18 (748.37–868.08) | 2.15/6.11 | 4.59/7.06 | 14.50 |
| binary | 120 | full | 822.54 (790.71–845.62) | 2.86/5.35 | 3.95/6.01 | 8.00 |

## After separating UI Prompt and UI Transcript

Both runs used the same orb and Pi 1.10.0 on Node.js 26.15.1 and the official Linux x64 binary compiled with Bun 1.4.4. Raw Pi also varied between runs, so the before-and-after differences do not isolate the cost of the refactor. In the baseline, `features` still includes the editor decorations built into Side and Subagents.

| Runtime | Tools | Mode | Open median (min–max) ms | Key p50/p95 ms | Resize p50/p95 ms | First key median ms |
|---|---:|---|---:|---:|---:|---:|
| node | 0 | raw | 664.29 (598.05–781.53) | 1.53/5.73 | 2.85/4.97 | 6.48 |
| node | 0 | features | 783.24 (739.97–879.64) | 1.58/2.67 | 2.93/4.99 | 7.32 |
| node | 0 | full | 809.24 (734.39–960.02) | 1.67/3.95 | 3.16/5.69 | 6.95 |
| node | 120 | raw | 699.18 (630.89–748.11) | 2.21/4.04 | 6.95/10.97 | 7.21 |
| node | 120 | features | 816.41 (780.26–843.77) | 2.33/6.44 | 7.57/11.11 | 7.40 |
| node | 120 | full | 853.92 (802.45–954.62) | 2.65/5.19 | 4.11/5.95 | 7.99 |
| binary | 0 | raw | 650.01 (585.77–701.91) | 1.51/6.89 | 2.98/10.22 | 6.72 |
| binary | 0 | features | 775.59 (743.81–847.42) | 1.55/4.20 | 2.86/5.13 | 5.95 |
| binary | 0 | full | 807.06 (762.06–839.23) | 1.82/4.32 | 3.17/4.80 | 7.99 |
| binary | 120 | raw | 685.99 (616.03–737.63) | 2.09/7.40 | 4.43/7.07 | 11.04 |
| binary | 120 | features | 834.74 (769.04–941.42) | 2.27/6.51 | 4.91/7.55 | 8.53 |
| binary | 120 | full | 837.25 (773.05–988.06) | 3.06/6.61 | 4.46/6.03 | 8.82 |
