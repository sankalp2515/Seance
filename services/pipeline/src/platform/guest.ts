/**
 * Guest access: anyone can try Testament without signing up. Each guest is a real, isolated Cognito user
 * with a random password the server never reveals; the visitor only receives that user's tokens.
 *
 * Abuse controls (the model calls cost money):
 *   - at most GUEST_LIMITS.perIpPerDay guest accounts per client IP per day (the IP is stored only as an HMAC)
 *   - at most GUEST_LIMITS.perDay guest accounts per day in total
 *   - plus the per-user and global daily run caps in Platform (LIMITS.runsPerDay, LIMITS.runsPerDayGlobal)
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { LimitError } from "./projects.js";
import type { Table } from "./table.js";

export const GUEST_LIMITS = { perIpPerDay: 5, perDay: 300 };

export interface GuestSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/** The identity provider operations guests need (Cognito in production, a fake in tests). */
export interface GuestDirectory {
  createUser(email: string, password: string): Promise<void>;
  signIn(email: string, password: string): Promise<GuestSession>;
}

export class GuestIssuer {
  constructor(
    private readonly d: {
      table: Table;
      directory: GuestDirectory;
      /** HMAC key for client IPs, so raw addresses are never stored */
      salt: string;
      now?: () => Date;
    },
  ) {}

  private now() {
    return this.d.now ? this.d.now() : new Date();
  }

  async issue(sourceIp: string | undefined): Promise<GuestSession> {
    const t = this.now().getTime();
    const day = Math.floor(t / 86_400_000);
    const ttl = Math.floor(t / 1000) + 2 * 86_400;
    const ipKey = createHmac("sha256", this.d.salt).update(sourceIp || "unknown").digest("base64url").slice(0, 22);

    const total = await this.d.table.increment("GUEST", `DAY#${day}`, "count", 1, ttl);
    if (total > GUEST_LIMITS.perDay) throw new LimitError("Guest sessions are full for today. Create a free account to continue.");
    const fromIp = await this.d.table.increment("GUEST", `IP#${ipKey}#${day}`, "count", 1, ttl);
    if (fromIp > GUEST_LIMITS.perIpPerDay) throw new LimitError("You've started several guest sessions today. Create a free account to continue.");

    const email = `guest-${randomUUID()}@guest.testament.invalid`;
    // meets the pool policy (length, lowercase, digit); never leaves this function
    const password = `${randomBytes(24).toString("base64url")}a1`;
    await this.d.directory.createUser(email, password);
    return this.d.directory.signIn(email, password);
  }
}
