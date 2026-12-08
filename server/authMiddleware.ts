import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";

export type UserRole = "admin" | "auditor";

export interface SessionUser {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
}

export interface AuthenticatedRequest extends Request {
  user?: SessionUser;
  token?: string;
}

export const PBKDF2_ITERATIONS = 100_000;
export const LEGACY_PBKDF2_ITERATIONS = 1000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const activeSessions = new Map<string, SessionUser>();

export function generateSalt(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function hashPassword(
  password: string,
  salt: string,
  iterations: number = PBKDF2_ITERATIONS
): string {
  return crypto.pbkdf2Sync(password, salt, iterations, 64, "sha512").toString("hex");
}

function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  try {
    const aBuf = Buffer.from(aHex, "hex");
    const bBuf = Buffer.from(bHex, "hex");
    if (aBuf.length === 0 || aBuf.length !== bBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(aBuf, bBuf);
  } catch {
    return false;
  }
}

export function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string,
  storedIterations?: number
): { valid: boolean; needsRehash: boolean } {
  if (!password || !salt || !expectedHash) {
    return { valid: false, needsRehash: false };
  }

  const targetIterations = storedIterations || PBKDF2_ITERATIONS;
  const modernCandidate = hashPassword(password, salt, targetIterations);
  if (timingSafeHexEquals(modernCandidate, expectedHash)) {
    return { valid: true, needsRehash: targetIterations < PBKDF2_ITERATIONS };
  }

  // Fallback check against legacy 1,000-iteration hashes so existing accounts login seamlessly and upgrade
  if (!storedIterations || storedIterations !== LEGACY_PBKDF2_ITERATIONS) {
    const legacyCandidate = hashPassword(password, salt, LEGACY_PBKDF2_ITERATIONS);
    if (timingSafeHexEquals(legacyCandidate, expectedHash)) {
      return { valid: true, needsRehash: true };
    }
  }

  return { valid: false, needsRehash: false };
}

export function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [token, session] of activeSessions.entries()) {
    if (session.expiresAt <= now) {
      activeSessions.delete(token);
    }
  }
}

export function createSession(user: {
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
}): string {
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  activeSessions.set(token, {
    userId: user.userId,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS
  });
  return token;
}

export function getSession(token: string): SessionUser | null {
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

export function deleteSession(token: string): void {
  if (token) {
    activeSessions.delete(token);
  }
}

export function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "No autorizado. Sesión no iniciada." });
  }

  const token = authHeader.slice(7).trim();
  const session = getSession(token);
  if (!session) {
    return res.status(401).json({ error: "Sesión expirada o inválida." });
  }

  req.user = session;
  req.token = token;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: "No autorizado. Sesión requerida." });
  }
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Acceso denegado. Se requiere rol Administrador." });
  }
  next();
}
