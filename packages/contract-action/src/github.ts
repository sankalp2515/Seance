/** Minimal GitHub REST calls for the action (no SDK): find the PR, upsert one sticky comment. */
import { readFileSync } from "node:fs";
import { COMMENT_MARKER } from "./report.js";

type Fetch = typeof fetch;

export function prFromEvent(env: NodeJS.ProcessEnv = process.env): { owner: string; repo: string; number: number } | null {
  const path = env.GITHUB_EVENT_PATH;
  const full = env.GITHUB_REPOSITORY;
  if (!path || !full) return null;
  const event = JSON.parse(readFileSync(path, "utf8")) as { pull_request?: { number: number } };
  if (!event.pull_request) return null;
  const [owner, repo] = full.split("/") as [string, string];
  return { owner, repo, number: event.pull_request.number };
}

export async function upsertComment(
  pr: { owner: string; repo: string; number: number },
  body: string,
  token: string,
  f: Fetch = fetch,
  api = process.env.GITHUB_API_URL ?? "https://api.github.com",
): Promise<"created" | "updated"> {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "testament-contract" };
  const base = `${api}/repos/${pr.owner}/${pr.repo}`;
  const list = await f(`${base}/issues/${pr.number}/comments?per_page=100`, { headers });
  if (!list.ok) throw new Error(`GitHub: listing comments failed (${list.status})`);
  const existing = ((await list.json()) as { id: number; body?: string }[]).find((c) => c.body?.includes(COMMENT_MARKER));
  const res = existing
    ? await f(`${base}/issues/comments/${existing.id}`, { method: "PATCH", headers, body: JSON.stringify({ body }) })
    : await f(`${base}/issues/${pr.number}/comments`, { method: "POST", headers, body: JSON.stringify({ body }) });
  if (!res.ok) throw new Error(`GitHub: writing the comment failed (${res.status})`);
  return existing ? "updated" : "created";
}
