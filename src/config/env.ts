import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Load .env file if present (Node 20.12+ / 24 built-in)
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
}

function normalizePhoneNumber(raw: string): string {
    return raw.replace(/\D/g, '');
}

const fallbackSecret = crypto.randomBytes(32).toString('hex');

export const env = {
    port: Number(process.env.PORT || 3000),
    nodeEnv: process.env.NODE_ENV || 'development',
    tz: process.env.TZ || 'America/Guatemala',
    adminUsername: process.env.ADMIN_USERNAME || 'admin',
    adminPassword: process.env.ADMIN_PASSWORD || 'Admin2026!Strong',
    sessionSecret: process.env.SESSION_SECRET || fallbackSecret,
    allowedWhatsappNumber: normalizePhoneNumber(process.env.ALLOWED_WHATSAPP_NUMBER || '50250434540'),
    whatsappAuthDir: path.resolve(process.cwd(), process.env.WHATSAPP_AUTH_DIR || './data/whatsapp-auth'),
    dbPath: path.resolve(process.cwd(), process.env.DB_PATH || './data/finance.db'),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
} as const;
