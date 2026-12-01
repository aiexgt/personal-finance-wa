import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';

const COOKIE_NAME = 'wa_fin_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

// Hash configured password once at startup with a random salt for constant-time scrypt verification
const runtimeSalt = crypto.randomBytes(16).toString('hex');
const expectedPasswordHash = crypto.scryptSync(env.adminPassword, runtimeSalt, 64);

// Simple IP brute-force protection
const loginAttempts = new Map<string, { count: number; lockedUntil: number }>();
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

export function verifyCredentials(username: string, password: string): boolean {
    const userBuf = Buffer.from(username);
    const expectedUserBuf = Buffer.from(env.adminUsername);
    const userMatch =
        userBuf.length === expectedUserBuf.length &&
        crypto.timingSafeEqual(userBuf, expectedUserBuf);

    const passHash = crypto.scryptSync(password, runtimeSalt, 64);
    const passMatch = crypto.timingSafeEqual(passHash, expectedPasswordHash);

    return userMatch && passMatch;
}

export function isRateLimited(ip: string): { limited: boolean; retryAfterSec: number } {
    const rec = loginAttempts.get(ip);
    if (!rec) return { limited: false, retryAfterSec: 0 };
    const now = Date.now();
    if (rec.lockedUntil > now) {
        return { limited: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
    }
    if (rec.lockedUntil !== 0 && rec.lockedUntil <= now) {
        loginAttempts.delete(ip);
    }
    return { limited: false, retryAfterSec: 0 };
}

export function recordFailedAttempt(ip: string): void {
    const rec = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    rec.count += 1;
    if (rec.count >= MAX_ATTEMPTS) {
        rec.lockedUntil = Date.now() + LOCKOUT_MS;
    }
    loginAttempts.set(ip, rec);
}

export function clearAttempts(ip: string): void {
    loginAttempts.delete(ip);
}

function signPayload(payloadB64: string): string {
    return crypto.createHmac('sha256', env.sessionSecret).update(payloadB64).digest('base64url');
}

export function createSessionToken(username: string): string {
    const payload = JSON.stringify({ u: username, exp: Date.now() + SESSION_TTL_MS });
    const payloadB64 = Buffer.from(payload).toString('base64url');
    const sig = signPayload(payloadB64);
    return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string | undefined): { username: string } | null {
    if (!token || !token.includes('.')) return null;
    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;

    const expectedSig = signPayload(payloadB64);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return null;
    }

    try {
        const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
            u: string;
            exp: number;
        };
        if (parsed.exp < Date.now()) return null;
        return { username: parsed.u };
    } catch {
        return null;
    }
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: isHttps,
        maxAge: SESSION_TTL_MS,
        path: '/',
    });
}

export function clearSessionCookie(res: Response): void {
    res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
    const token = req.cookies?.[COOKIE_NAME] as string | undefined;
    const session = verifySessionToken(token);
    if (!session) {
        res.status(401).json({ error: 'No autorizado' });
        return;
    }
    next();
}
