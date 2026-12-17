# HOLOCUBE host tests

## Prerequisites

Use Node 22 or newer for the JavaScript tests, and a host C++17 compiler and zlib for the C++ tests. Build or obtain cJSON for the host architecture. For example, run `gcc -c cJSON.c -o cJSON.o` in a local checkout of the cJSON source. Supply the folder containing `cJSON.h` and the resulting host object.

```powershell
node --test tests/*.test.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File tests/run-host-checks.ps1 -CJsonInclude '<cJSON directory>' -CJsonObject '<host cJSON.o>'
node tests/simulator-smoke.cjs
```

The simulator smoke test runs a temporary server bound to `127.0.0.1` and a headless Edge process with a fresh profile. Pass a browser executable path as its first argument to use a different browser. On a restricted host where Chromium cannot start its child sandbox, the opt-in `HOLOCUBE_TEST_NO_BROWSER_SANDBOX=1` is for the isolated local simulator test only. Actual viewport width is printed. Temporary build and browser files live under the ignored `.pio/host-tests` directory.

The C++ suite links the production reader, library, multipart parser and playback against test stubs. It covers exact reads, short read recovery, MJPEG/catalog/playlist round trips, storage allocation and disk errors, fragmented uploads, JSON depth, frame pacing, dropped frames, failed index allocation, decode suppression and LCD state changes. Driver scheduling, real prefetch concurrency, physical LittleFS atomicity and panel behavior require hardware.

The JavaScript tests cover MJPEG fixtures, preview cancellation, late response isolation, fetch and XHR error handling, the Studio upload budget, and Simulator parity for AP idle and FPS presets. The C++ tests exercise the firmware AP state machine and preserve legacy NVS records.

Thermal regression checks use synthetic raw samples at 84.9, 85 and 85.1 °C, verify sensor failures and stale data, and inject the diagnostic reason into the shutdown integration test. The browser smoke checks the simulated limit on the Dashboard. The simulator's configuration is generated from the N4R2 firmware policy with `python tools/sync_thermal_simulator.py`. The physical `thermal trip` test requires the separate diagnostic binary and a cool board.
