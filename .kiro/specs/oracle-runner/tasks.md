# Implementation Plan: oracle-runner

- [x] 1. Spike: run VBA in headless LibreOffice through the script provider (spikes/lo_vba_spike.py, ~500 calls/s)
  - _Requirements: 1.1_
- [x] 2. Function batches: inject with Option VBASupport 1, call per input, outputs in order
  - _Requirements: 1.1_
- [x] 3. Sub-style batches: write mapped cells, run, read mapped cells
  - _Requirements: 1.2_
- [x] 4. Per-input VBA error harness; batch continues
  - _Requirements: 1.3_
- [x] 5. Sandbox: no network, /tmp only, 60 s cap, 2 GB; kill and name the last input
  - _Requirements: 2.1, 2.2, 2.3_
- [x] 6. Lambda container image with identical local docker run
  - _Requirements: 3.1_
- [x] 7. Cold start measured locally (3.9–4.1 s LibreOffice start) and warm-up ping
  - _Requirements: 3.2_
- [ ] 8. Record the cold start on AWS Lambda after the first deploy
  - _Requirements: 3.2_
