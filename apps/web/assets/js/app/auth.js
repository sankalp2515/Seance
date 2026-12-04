// Cognito sign-up / sign-in over plain HTTPS (USER_PASSWORD_AUTH, TLS). No client library.
// The refresh token is kept in localStorage so a session survives a reload; access tokens stay in memory.
import { CONFIG } from "./config.js";

const ENDPOINT = `https://cognito-idp.${CONFIG.region}.amazonaws.com/`;
const KEY = "testament-auth";

export class AuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const FRIENDLY = {
  NotAuthorizedException: "That email and password don't match.",
  UserNotFoundException: "That email and password don't match.",
  UserNotConfirmedException: "Confirm your email first. We sent you a code.",
  UsernameExistsException: "An account with this email already exists. Sign in instead.",
  CodeMismatchException: "That code isn't right. Check the email and try again.",
  ExpiredCodeException: "That code has expired. Send a new one.",
  InvalidPasswordException: "Use at least 10 characters, including a lowercase letter and a digit.",
  LimitExceededException: "Too many attempts. Wait a minute and try again.",
  TooManyRequestsException: "Too many attempts. Wait a minute and try again.",
};

async function call(target, body) {
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${target}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError("Network", "Can't reach the sign-in service. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(data.__type || "Error").split("#").pop();
    throw new AuthError(code, FRIENDLY[code] || data.message || "Sign-in failed.");
  }
  return data;
}

let session = null; // { access, expires, refresh, email }

function load() {
  if (session) return session;
  try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s && s.refresh) session = { ...s, access: null, expires: 0 }; } catch { /* none */ }
  return session;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ refresh: session.refresh, email: session.email, guest: !!session.guest })); } catch { /* private mode */ }
}

export function currentEmail() { return load()?.email ?? null; }
export function isGuest() { return !!load()?.guest; }

/** A fresh, isolated guest account from the API (no sign-up). Rate limited per visitor. */
export async function startGuest() {
  let res;
  try { res = await fetch(`${CONFIG.apiUrl}/guest`, { method: "POST" }); }
  catch { throw new AuthError("Network", "Can't reach Testament. Check your connection and try again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError("Guest", data.error || "Guest sessions aren't available right now. Create a free account instead.");
  session = { access: data.accessToken, expires: Date.now() + (data.expiresIn - 60) * 1000, refresh: data.refreshToken, email: null, guest: true };
  save();
}
export function isSignedIn() { return !!load(); }

export async function signIn(email, password) {
  const r = await call("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: CONFIG.clientId, AuthParameters: { USERNAME: email, PASSWORD: password } });
  const a = r.AuthenticationResult;
  if (!a) throw new AuthError("Challenge", "This account needs a step we don't support yet.");
  session = { access: a.AccessToken, expires: Date.now() + (a.ExpiresIn - 60) * 1000, refresh: a.RefreshToken, email, guest: false };
  save();
}

export async function signUp(email, password) {
  await call("SignUp", { ClientId: CONFIG.clientId, Username: email, Password: password, UserAttributes: [{ Name: "email", Value: email }] });
}
export async function confirm(email, code) {
  await call("ConfirmSignUp", { ClientId: CONFIG.clientId, Username: email, ConfirmationCode: code.trim() });
}
export async function resend(email) {
  await call("ResendConfirmationCode", { ClientId: CONFIG.clientId, Username: email });
}

export function signOut() {
  session = null;
  try { localStorage.removeItem(KEY); } catch { /* none */ }
}

/** A valid access token, refreshed when needed; null when signed out or the session expired. */
export async function token() {
  const s = load();
  if (!s) return null;
  if (s.access && Date.now() < s.expires) return s.access;
  try {
    const r = await call("InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: CONFIG.clientId, AuthParameters: { REFRESH_TOKEN: s.refresh } });
    const a = r.AuthenticationResult;
    session = { ...s, access: a.AccessToken, expires: Date.now() + (a.ExpiresIn - 60) * 1000 };
    return session.access;
  } catch {
    signOut();
    return null;
  }
}
