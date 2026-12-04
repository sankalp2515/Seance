// The Testament HTTP API (services/pipeline/src/platform/api.ts). Every call carries the Cognito access token.
import { CONFIG } from "./config.js";
import { token } from "./auth.js";

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(method, path, { body, raw = false } = {}) {
  let t;
  try { t = await token(); }
  catch { throw new ApiError(0, "Can't reach the sign-in service. Check your connection and try again."); }
  if (!t) throw new ApiError(401, "Sign in to continue.");
  let res;
  try {
    res = await fetch(CONFIG.apiUrl + path, {
      method,
      headers: { authorization: `Bearer ${t}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, "Can't reach Testament. Check your connection and try again.");
  }
  if (raw && res.ok) return res;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `Something went wrong (${res.status}).`);
  return data;
}

export const api = {
  me: () => request("GET", "/me").then((d) => d.usage),
  list: () => request("GET", "/projects").then((d) => d.projects),
  get: (id, since) => request("GET", `/projects/${id}${since ? `?since=${encodeURIComponent(since)}` : ""}`),
  create: (filename, size, name) => request("POST", "/projects", { body: { filename, size, ...(name ? { name } : {}) } }),
  start: (id) => request("POST", `/projects/${id}/start`),
  artifact: async (id, name) => {
    try { return await request("GET", `/projects/${id}/artifacts/${name}`); }
    catch (e) { if (e.status === 404) return null; throw e; }
  },
  confirm: (id, contract, cells) => request("POST", `/projects/${id}/contract`, { body: { contract, ...(cells ? { cells } : {}) } }),
  edit: (id, edit) => request("PATCH", `/projects/${id}/requirements`, { body: edit }).then((d) => d.items),
  lock: (id) => request("POST", `/projects/${id}/lock`),
  exportZip: (id) => request("GET", `/projects/${id}/export.zip`, { raw: true }).then((r) => r.blob()),
  github: (id, tokenValue, name, isPrivate) => request("POST", `/projects/${id}/github`, { body: { token: tokenValue, name, private: isPrivate } }),
  remove: (id) => request("DELETE", `/projects/${id}`),
};

/** Upload to the presigned S3 POST with progress (fetch has no upload progress). */
export function upload(target, file, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(target.fields)) form.append(k, v);
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", target.url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, "The upload was refused. Try again, or pick another file.")));
    xhr.onerror = () => reject(new ApiError(0, "The upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}
