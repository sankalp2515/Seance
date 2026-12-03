# Requirements: oracle-runner (services/runner)
Covers E5. Runs the original VBA to record golden traces. Spike: spikes/lo_vba_spike.py (500 calls/s).

## R1 Run a batch
1. WHEN given a workbook, the extracted VBA source, an entry procedure and a batch of inputs THE SYSTEM SHALL inject the source as Basic modules with `Option VBASupport 1`, call the procedure per input via the document script provider, and return outputs in order.
2. For Sub-style macros that read/write cells THE SYSTEM SHALL write inputs to the mapped cells, run the Sub, and read the mapped output cells.
3. IF a single call raises a VBA error THEN THE SYSTEM SHALL record the error text for that input and continue.

## R2 Sandbox
1. THE SYSTEM SHALL run with no network access, /tmp as the only writable path, a 60 s wall-clock cap and 2 GB memory per batch.
2. WHEN the cap is hit THE SYSTEM SHALL kill soffice and return a timeout result naming the last input.
3. Acceptance: a macro with an infinite loop is terminated at the cap; a macro calling a URL fails without network.

## R3 Deployment
1. THE SYSTEM SHALL package as a Lambda container image (LibreOffice base image, HOME=/tmp) with an identical local Docker run for development.
2. Cold start SHALL be measured and recorded in the build log; provide a warm-up ping.
