import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { ModerationRepository } from './moderationRepository.ts';

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MIN_PASSWORD_LENGTH = 10;

// Ephemeral in-memory signing key fallback if ADMIN_SESSION_SECRET is not provided in env
const runtimeSigningSecret =
  process.env.ADMIN_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface AuthenticatedAdminRequest extends Request {
  adminActor?: string;
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface AdminSessionPayload {
  actor: string;
  iat: number;
  exp: number;
  jti: string;
}

export class AdminModerationAuth {
  private readonly repo: ModerationRepository;
  private readonly revokedTokens = new Set<string>();

  constructor(repo: ModerationRepository) {
    this.repo = repo;
  }

  private getEnvPasscode(): string {
    return (process.env.ADMIN_MODERATION_PASSWORD || '').trim();
  }

  public getAuthMode(): {
    configuredViaEnv: boolean;
    setupRequired: boolean;
  } {
    const envPasscode = this.getEnvPasscode();
    if (envPasscode.length > 0) {
      return { configuredViaEnv: true, setupRequired: false };
    }
    const stored = this.repo.getAdminCredential();
    return {
      configuredViaEnv: false,
      setupRequired: !stored,
    };
  }

  /**
   * One-time atomic first-run admin setup when ADMIN_MODERATION_PASSWORD env var is unset.
   * Locks permanently once claimed or whenever ADMIN_MODERATION_PASSWORD is configured.
   */
  public claimInitialPassword(password: string): { ok: boolean; error?: string } {
    if (this.getEnvPasscode().length > 0) {
      return {
        ok: false,
        error: 'Password admin sudah dikonfigurasi melalui environment server.',
      };
    }
    if (typeof password !== 'string' || password.trim().length < MIN_PASSWORD_LENGTH) {
      return {
        ok: false,
        error: `Password admin minimal ${MIN_PASSWORD_LENGTH} karakter.`,
      };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasswordScrypt(password, salt);
    const saved = this.repo.saveInitialAdminCredential(hash, salt);
    if (!saved) {
      return {
        ok: false,
        error: 'Akun admin sudah pernah diklaim sebelumnya.',
      };
    }
    return { ok: true };
  }

  public verifyPassword(password: string): boolean {
    if (typeof password !== 'string' || !password) return false;

    // Environment passcode always overrides claimed fallback hash
    const envPasscode = this.getEnvPasscode();
    if (envPasscode.length > 0) {
      return safeEqualStrings(password, envPasscode);
    }

    const stored = this.repo.getAdminCredential();
    if (!stored) return false;
    const candidateHash = hashPasswordScrypt(password, stored.salt);
    return safeEqualStrings(candidateHash, stored.password_hash);
  }

  public issueToken(actor = 'admin'): { token: string; expiresAt: number } {
    const now = Date.now();
    const payload: AdminSessionPayload = {
      actor,
      iat: now,
      exp: now + SESSION_TTL_MS,
      jti: crypto.randomBytes(12).toString('hex'),
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', runtimeSigningSecret)
      .update(encodedPayload)
      .digest('base64url');
    return {
      token: `${encodedPayload}.${sig}`,
      expiresAt: payload.exp,
    };
  }

  public verifyToken(token: string): AdminSessionPayload | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', runtimeSigningSecret)
      .update(encodedPayload)
      .digest('base64url');

    if (!safeEqualStrings(providedSig, expectedSig)) {
      return null;
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encodedPayload, 'base64url').toString('utf8')
      ) as AdminSessionPayload;
      if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
        return null;
      }
      if (this.revokedTokens.has(payload.jti)) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  public revokeToken(token: string): void {
    const payload = this.verifyToken(token);
    if (payload) {
      this.revokedTokens.add(payload.jti);
    }
  }

  public requireAdminMiddleware = (
    req: AuthenticatedAdminRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const authHeader = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match) {
      res.status(401).json({
        ok: false,
        code: 'ADMIN_AUTH_REQUIRED',
        message: 'Autentikasi admin diperlukan untuk mengakses fitur moderasi.',
      });
      return;
    }

    const session = this.verifyToken(match[1].trim());
    if (!session) {
      res.status(401).json({
        ok: false,
        code: 'ADMIN_SESSION_INVALID',
        message: 'Sesi admin tidak valid atau telah kedaluwarsa. Silakan login kembali.',
      });
      return;
    }

    req.adminActor = session.actor;
    next();
  };
}
