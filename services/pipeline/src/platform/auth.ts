/**
 * Authentication boundary (platform R1.1). Route handlers call `requireUser` first; the user id is
 * the Cognito `sub`, and every Platform method takes it, so nothing can be read without it.
 * Production verifier: Cognito access tokens (aws-jwt-verify), configured in lambda.ts.
 */
export interface Identity {
  userId: string;
  email?: string;
}

export interface Verifier {
  verify(token: string): Promise<{ sub: string; email?: string; username?: string }>;
}

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Sign in to continue.") {
    super(message);
  }
}

export async function requireUser(authorization: string | null | undefined, verifier: Verifier): Promise<Identity> {
  const m = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!m) throw new UnauthorizedError();
  try {
    const claims = await verifier.verify(m[1]!.trim());
    if (!claims.sub) throw new Error("no sub");
    return { userId: claims.sub, ...(claims.email ? { email: claims.email } : {}) };
  } catch {
    throw new UnauthorizedError("Your session has expired. Sign in again.");
  }
}

/** Test verifier: tokens of the form "test:<sub>". */
export const testVerifier: Verifier = {
  async verify(token) {
    if (!token.startsWith("test:")) throw new Error("bad token");
    return { sub: token.slice(5) };
  },
};
