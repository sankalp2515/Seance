# Design: web-experience (apps/web)

Status: describes the code as built. Where the code does not meet a requirement, the gap is stated under "Gaps" and tracked in tasks.md.

## 1. Architecture

The web app is a static site with no build step and no framework. It is served from S3 behind CloudFront. The AWS API and Cognito are called directly from the browser.

| Part | Files | Job |
|---|---|---|
| Landing page | `apps/web/index.html`, `assets/js/landing-entry.js`, `landing.js`, `hero.js`, `sample.js`, `assets/css/landing.css` | Explains the product, links into the app (`app/#/new`, `app/#/signin`). No login needed. |
| App shell | `apps/web/app/index.html` | Nav bar, `<main id="view">`, skip link, loads `assets/js/app/main.js` as an ES module. |
| App code | `assets/js/app/main.js` | Router, every view, all rendering. |
| Auth | `assets/js/app/auth.js` | Cognito over HTTPS, guest sessions, token refresh. |
| API client | `assets/js/app/api.js` | One `request()` helper, the `api` object, S3 `upload()`. |
| Config | `assets/js/app/config.js` | `CONFIG = { apiUrl, region, userPoolId, clientId }`. The committed file holds dev values; CDK overwrites it at deploy. |
| Shared chrome | `assets/js/site.js` | Theme toggle, nav border on scroll, mobile menu, brand mark, VBA/TS highlighter (`codeLines`). |
| Styles | `assets/css/tokens.css`, `base.css`, `app.css` | Design tokens, base elements, app components. |
| Prototype | `apps/web/prototype/` | Design mocks and mock JSON. Not shipped as product code. |

Rendering model: each view is an async function that writes a template string into `#view` with `innerHTML`, then attaches listeners. All dynamic values pass through `esc()` (main.js:7). There is no client-side state store. State is the URL hash, the last `GET /projects/{id}` response held in a closure, and a per-project artifact cache.

## 2. Routing

Hash router in `route()` (main.js, bottom). `hashchange` calls `route()`, which first calls `stopPolling()` so a project page never keeps polling after you leave it.

| Hash | View function | Needs session |
|---|---|---|
| `#/signin`, `#/signup`, `#/confirm` | `viewSignIn`, `viewSignUp`, `viewConfirm` | no |
| `#/projects` (default) | `viewProjects` | yes (guest started if none) |
| `#/new` | `viewNew` | yes |
| `#/sample` | `viewSample` | yes |
| `#/p/<id>[/<stage>]` | `viewProject` | yes |

`<stage>` is one of `summon`, `confess`, `resurrect`, `prove`, `contract`. An unknown stage is treated as no stage. With no stage in the hash, the page follows the run to the first stage that is waiting, running or failed, else the last done stage (`refresh()` in `viewProject`). With a stage in the hash, the page stays on it.

Every view calls `setTitle()` and `focusMain()` (moves focus to the `h1`) so a route change is announced to screen readers and the document title changes.

## 3. Auth and guest session

- `requireAuth(next)` (main.js): if signed in, continue. Otherwise it shows a "Opening a guest session…" status and calls `auth.startGuest()`. If that fails, the target hash and the error are put in `sessionStorage` and the user goes to `#/signin`. So nobody has to sign up (README promise).
- `startGuest()` (auth.js) does `POST {apiUrl}/guest` and keeps the returned access and refresh tokens. The guest flag and refresh token are saved to `localStorage` under `testament-auth`; the access token stays in memory.
- `signIn`, `signUp`, `confirm`, `resend` call Cognito `InitiateAuth` (USER_PASSWORD_AUTH), `SignUp`, `ConfirmSignUp`, `ResendConfirmationCode` directly. Cognito error codes map to plain messages in `FRIENDLY`.
- `token()` returns the in-memory token, or refreshes with `REFRESH_TOKEN_AUTH` when expired (60 s early). If refresh fails it signs out and returns `null`.
- Sign-up from a guest session signs the guest out first, then asks for the email code. After confirm, the stored password (kept in `sessionStorage` for that one step) signs the user in.
- A 401 from the API goes through `errorBox()`, which signs out and redirects to `#/signin`.
- `renderAccount()` shows a "Guest" chip plus "Create account", or the email plus "Sign out", or "Sign in".

Note: the sign-up password is held in `sessionStorage` between the sign-up and confirm screens. It is removed on confirm, but it stays in the tab if the user never confirms. See task 7.4.

## 4. API client

`request(method, path, {body, raw})` in api.js adds `authorization: Bearer <token>`, sends JSON, and throws `ApiError(status, message)`. Network failure gives status 0 with "Can't reach Testament. Check your connection and try again." Server messages come from `{error}` in the response body.

Calls: `list`, `get`, `create`, `start`, `artifact` (404 returns `null`), `confirm` (contract), `edit` (requirement edits, returns items), `lock`, `exportZip`, `github`, `remove`. `upload()` posts to the presigned S3 form with `XMLHttpRequest` for progress.

Client-side checks in `checkFile()` mirror the server and security rules: `.xlsm`, `.xls`, `.bas` only, 20 MB limit, empty files refused, with specific advice for `.xlsb` and `.xlsx`.

The GitHub token is sent once to `/projects/{id}/github`, the field is cleared after success, and it is never written to storage.

## 5. Views

The project page (`viewProject`) has a header (name, state chip, Delete with inline confirmation), a stage list (`<nav aria-label="Stages">`, current stage has `aria-current="step"`), a stage body (`aria-live="polite"`) and a collapsible Activity list from `data.events`.

Stage status comes from `stageStatus()` mapping the step records to `done | running | waiting | failed | pending`.

| Requirement view | Where it lives | What it does today |
|---|---|---|
| Summon | `viewNew` (`#/new`), `viewSample`, `stageSummon` | Upload with drag and drop and progress. The stage shows extraction progress, a coverage table (procedure, kind, lines, portable or flagged with reasons), then the contract form. |
| Confess | `stageConfess` | Requirements next to the VBA source. Hovering or focusing a requirement lights its cited lines. Edit, add, lock, unlock, delete, "Lock all and write the port". |
| Resurrect | `stageResurrect` | Repair rounds (matched / total, percent bar, lines added and removed, load errors) and the generated `port.ts` (latest round's code while running). |
| Prove | `stageProve` | Verdict, matched / N, percent bar, summary, the generated domain and seed, mismatch table with up to two suspect requirement ids, coverage note. |
| Contract | `stageContract` | Zip download and "Push to GitHub" form (token, repo name, private). |

Other views: `viewProjects` (list with state chips, guest note, empty state with both onboarding actions), auth forms.

Placement differs from the requirements: contract confirmation is rendered in the Summon stage (R2.1 and R2.2 split it differently). The pipeline waits for it in the `confirm` step, which belongs to the Summon stage in `STAGES`. The design keeps this, and requirements.md R2.1/R2.2 should be updated to match (tasks 5.4 and 8.4).

## 6. Progress and states

- Polling: `refresh()` calls `GET /projects/{id}` and re-polls every 2500 ms only while `project.state` is `queued` or `running`. It re-renders only when a signature of step statuses and messages changes, and clears the artifact cache when it does.
- Loading: `.skeleton` blocks on the projects list, project page and stage body; a status line on guest start and upload progress bar.
- Empty: projects list, and a `waitingNote()` in each stage that has not started, saying what starts it.
- Error: `errorBox()` card with `role="alert"` and a "Try again" link; form errors use `[data-form-error]` with `role="alert"`; field errors set `aria-invalid`.
- Failed steps show the step message in a `notice bad` card (Summon) or in the step line.

## 7. Theming

`tokens.css` defines light tokens on `:root` and dark tokens on `:root[data-theme="dark"]`. `theme-init.js` runs in `<head>` before paint: light by default, a saved `testament-theme` choice wins. `site.js` toggles `data-theme`, saves the choice, updates the button's `aria-label`, and fires a `themechange` event. Two `theme-color` meta tags follow the OS scheme.

The app does not read `prefers-color-scheme` for its own default. Contrast has not been measured (task 9.7).

## 8. Accessibility

Built in: skip link (`.skip`, base.css), `:focus-visible` outline in the accent colour (base.css:22), focus moved to the `h1` on navigation, labelled inputs (`label for`, or `aria-label` on range inputs), `aria-live` stage body, `role="alert"` errors, table `scope="col"`, `aria-current` on the stage, `aria-expanded` on the menu button, requirement items focusable (`tabindex="0"`) with focus linking to code lines, `.sr-only` for the file input.

Not yet done: `prefers-reduced-motion` handling for the skeleton shimmer and bars (only smooth scrolling is guarded, base.css:5); the retry link (see Gaps); an automated accessibility check.

## 9. How each requirement is met

| Req | Status | Evidence |
|---|---|---|
| R1.1 | Met in substance | `viewProjects` empty state offers "Summon a macro" and "Run the sample" (`#/sample`). `viewSample` fetches `assets/samples/Pricing.bas` and calls the same `summon()` as an upload, so it runs the real pipeline. New users are not asked to sign in first. The offered wording differs from "Try with a sample workbook" / "Upload your own". |
| R2.1 | Partly | Upload and progress: `viewNew`. Procedures and coverage: `stageSummon`. Upload lives on its own route, not inside the project. |
| R2.2 | Partly | Contract form is in `stageSummon`, not Confess. Requirements with hover-linked lines: `stageConfess`. |
| R2.3 | Partly | Generated module and repair timeline: `stageResurrect`. No form to try the port. |
| R2.4 | Partly | Mismatch list with requirement ids and the meter: `stageProve`. No "run" action and no live meter; the report appears when the step is done. Requirement ids are not links. |
| R2.5 | Partly | Export and GitHub: `stageContract`. No contract status history. |
| R3.1 | Partly | See section 6. Error "Try again" link does not reload when the hash is unchanged. |
| R3.2 | Partly | Light and dark themes, keyboard focus, labels. Contrast and reduced motion unverified. |
| R3.3 | Not met | Polling interval is 2500 ms (main.js, `refresh`), over the 2 s target, and it is polling, not streaming. |

## 10. Gaps

1. `errorBox()` renders `<a href="#/p/<id>" data-retry>`. Clicking a link to the hash you are already on does not fire `hashchange`, and nothing handles `data-retry`, so "Try again" does nothing on the page it was shown on.
2. Polling stops when the state is `waiting`, so a project left open while another tab or the pipeline changes it will not update. Acceptable, but worth a manual refresh affordance.
3. No tests exist for apps/web.
4. Hover-linking uses `mouseover`; there is no touch alternative beyond focus.
