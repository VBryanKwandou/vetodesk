import { neon } from "@neondatabase/serverless";
import { sha256Hex } from "../../src/lib/security/crypto";

export interface NeonEnv {
  NEON_DATABASE_URL?: string;
  EXCHANGE_VAULT_KEY?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: string;
  lastLoginAt: string | null;
}

export function getSql(env: NeonEnv) {
  const url = (env.NEON_DATABASE_URL || "").trim();
  if (!url) {
    throw new Error("NEON_DATABASE_URL is not configured on this Worker.");
  }
  return neon(url);
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("Authorization") || request.headers.get("authorization") || "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const tok = m[1].trim();
  return tok.length >= 16 && tok.length <= 256 ? tok : null;
}

export async function requireAuthSession(
  request: Request,
  env: NeonEnv
): Promise<{ user: AuthUser; tokenHash: string } | null> {
  const token = extractBearerToken(request);
  if (!token) return null;
  if (!env.NEON_DATABASE_URL) return null;

  const tokenHash = await sha256Hex(token);
  const sql = getSql(env);
  const rows = (await sql`
    SELECT
      u.id,
      u.username,
      u.display_name,
      u.role,
      u.last_login_at
    FROM vetodesk_sessions s
    JOIN vetodesk_users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash}
      AND s.revoked_at IS NULL
      AND s.expires_at > NOW()
    LIMIT 1
  `) as Array<{
    id: string;
    username: string;
    display_name: string;
    role: string;
    last_login_at: string | null;
  }>;

  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    user: {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
    },
    tokenHash,
  };
}

export async function recordNeonAuditEvent(
  env: NeonEnv,
  input: {
    userId: string | null;
    eventType: string;
    actor: string;
    detail: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const sql = getSql(env);
    const id = `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await sql`
      INSERT INTO vetodesk_audit_events (id, user_id, event_type, actor, detail, metadata_json)
      VALUES (
        ${id},
        ${input.userId},
        ${input.eventType},
        ${input.actor},
        ${input.detail},
        ${JSON.stringify(input.metadata ?? {})}::jsonb
      )
    `;
  } catch {
    // Audit write failures should not mask primary auth/API error status codes
  }
}
