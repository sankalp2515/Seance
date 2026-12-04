# Tasks: web-experience

Done means verified by reading the file named. Nothing here was run in a browser; "done" is a code-reading verdict.

## 1. Foundation
- [x] 1.1 Static app shell with skip link, nav, `#view` main, noscript message (R3.2) — `apps/web/app/index.html`
- [x] 1.2 Hash router with all routes and polling cleanup on navigation — `assets/js/app/main.js` (`route`, `stopPolling`)
- [x] 1.3 API client with bearer token, typed errors, network-failure message, S3 upload with progress (R3.1) — `assets/js/app/api.js`
- [x] 1.4 Runtime config separate from code, overwritten at deploy — `assets/js/app/config.js`

## 2. Auth and guest session (R1.1)
- [x] 2.1 Guest session started on demand, no sign-up needed — `auth.js` (`startGuest`), `main.js` (`requireAuth`)
- [x] 2.2 Sign in, sign up, email-code confirm, resend, with plain error messages — `auth.js` (`FRIENDLY`), `main.js` (`viewSignIn`, `viewSignUp`, `viewConfirm`)
- [x] 2.3 Token refresh and sign-out on failed refresh or 401 — `auth.js` (`token`), `main.js` (`errorBox`)
- [x] 2.4 Guest chip and "Create account" in the nav — `main.js` (`renderAccount`)

## 3. Onboarding (R1.1)
- [x] 3.1 Empty projects list offers upload and the sample — `main.js` (`viewProjects`)
- [x] 3.2 Sample goes through the same create, upload, start path as a user file — `main.js` (`viewSample`, `summon`), `assets/samples/Pricing.bas`
- [ ] 3.3 Use the wording from R1.1 ("Try with a sample workbook", "Upload your own"), or change the requirement to the current wording

## 4. Summon (R2.1)
- [x] 4.1 Upload form with drag and drop, file type and 20 MB checks, progress bar — `main.js` (`viewNew`, `checkFile`)
- [x] 4.2 Extraction progress and failure message — `main.js` (`stageSummon`)
- [x] 4.3 Procedures and coverage table with reasons for flagged procedures — `main.js` (`stageSummon`)

## 5. Confess (R2.2)
- [x] 5.1 Requirements beside VBA source; hover and keyboard focus light the cited lines — `main.js` (`stageConfess`, `lightUp`), `site.js` (`codeLines`)
- [x] 5.2 Edit, add, lock, unlock, delete, lock all; server citation errors shown inline — `main.js` (`stageConfess`, `apply`)
- [x] 5.3 Contract confirmation with editable ranges and validation — `main.js` (`stageSummon`, `rangeEditor`, `readRange`)
- [ ] 5.4 Resolve placement: confirmation is in the Summon stage, R2.2 says Confess. Update requirements.md R2.1/R2.2, or move the form
- [ ] 5.5 Touch support for line highlighting (tap a requirement), not only `mouseover` and `focusin`

## 6. Resurrect (R2.3)
- [x] 6.1 Repair timeline: matched / total, percent bar, diff counts, load errors per round — `main.js` (`stageResurrect`)
- [x] 6.2 Generated module shown with line numbers and highlighting — `main.js` (`stageResurrect`)
- [ ] 6.3 Form to try the port: inputs from the contract, runs `port.ts` in the browser or via an API, shows the output. Needs a design decision on sandboxing

## 7. Prove (R2.4) and security of the client
- [x] 7.1 Verdict, matched / N, meter, domain and seed — `main.js` (`stageProve`)
- [x] 7.2 Mismatch table with inputs, original, port and suspect requirement ids — `main.js` (`stageProve`)
- [ ] 7.3 "Run the proof" action and a live match meter while the step runs (needs a progress field from the API; today the report shows only when the step is done)
- [ ] 7.4 Mismatch rows link to the requirement (open Confess with that requirement highlighted)
- [x] 7.5 Remove the sign-up password from `sessionStorage` (`viewSignUp`, `viewConfirm`); sign in another way after confirm, or ask for the password again. Done: `viewSignUp` stores only the email; `viewConfirm` goes to `#/signin` after confirm; `viewSignIn` prefills the email from `testament-email` and clears it

## 8. Contract (R2.5)
- [x] 8.1 Zip download — `main.js` (`stageContract`, `api.exportZip`)
- [x] 8.2 GitHub push form; token cleared after use and not stored — `main.js` (`stageContract`), `api.js` (`github`)
- [ ] 8.3 Contract status history (list of past checks and results). Needs a source for the history in the API
- [ ] 8.4 Update requirements.md to match decided placements (see 5.4)

## 9. States and quality (R3)
- [x] 9.1 Loading skeletons on list, project and stage — `main.js`, `app.css` (`.skeleton`)
- [x] 9.2 Empty states in the projects list and every not-yet-started stage — `main.js` (`viewProjects`, `waitingNote`)
- [x] 9.3 Error cards and form errors with `role="alert"` and `aria-invalid` — `main.js` (`errorBox`, `fieldError`, `formError`)
- [x] 9.4 Fix "Try again": the link targets the current hash, so nothing reloads. Add a click handler that calls `route()` (R3.1). Done: delegated `[data-retry]` click handler on `view` in `main.js` (next to the `hashchange` listener) calls `route()`; `errorBox` markup unchanged
- [x] 9.5 Labelled inputs, `scope="col"` tables, focus to `h1` on navigation, skip link, `:focus-visible` outline — `main.js`, `base.css`
- [x] 9.6 Light and dark themes, set before paint, choice saved — `theme-init.js`, `site.js`, `tokens.css`
- [ ] 9.7 Measure WCAG AA contrast for text and chips in both themes (tokens.css) and record the result
- [x] 9.8 Honour `prefers-reduced-motion` for the skeleton shimmer and bar transitions (`app.css`). Done: `@media (prefers-reduced-motion: reduce)` block after `.bar i` turns off the `.skeleton` shimmer and the `.bar i` transition
- [ ] 9.9 Confirm the visually hidden file input shows a focus ring on the dropzone (`viewNew`, `.dropzone` in `app.css`)
- [x] 9.10 Progress within 2 s of each step (R3.3): the poll interval is 2500 ms in `main.js` (`refresh`). Lower it to 1500 ms or use a push channel, and keep polling while the state is `waiting`. Done: `refresh` in `viewProject` polls every 1500 ms while the state is `queued`, `running` or `waiting`
- [ ] 9.11 Automated checks: unit tests for `checkFile`, `stageStatus`, `readRange`, `esc`; an axe run over each route; a test for the retry fix
