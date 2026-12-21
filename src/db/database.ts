import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { env } from '../config/env';

const dbDir = path.dirname(env.dbPath);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(env.dbPath);

// Fast, lightweight SQLite configuration
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
    db.exec(`
        CREATE TABLE IF NOT EXISTS checking_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cuenta TEXT NOT NULL,
            categorias TEXT NOT NULL DEFAULT 'General',
            institucion TEXT NOT NULL DEFAULT '',
            saldo_gtq REAL NOT NULL DEFAULT 0,
            saldo_usd REAL NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS credit_cards (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tarjeta TEXT NOT NULL,
            banco TEXT NOT NULL DEFAULT '',
            a_favor_gtq REAL NOT NULL DEFAULT 0,
            deuda_gtq REAL NOT NULL DEFAULT 0,
            a_favor_usd REAL NOT NULL DEFAULT 0,
            deuda_usd REAL NOT NULL DEFAULT 0,
            fecha_corte INTEGER,
            is_default INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS investments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            descripcion TEXT NOT NULL,
            institucion TEXT NOT NULL DEFAULT '',
            tasa REAL NOT NULL DEFAULT 0,
            capital_gtq REAL NOT NULL DEFAULT 0,
            capital_usd REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS fixed_assets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bien_descripcion TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'General',
            adquisicion_gtq REAL NOT NULL DEFAULT 0,
            valor_actual_gtq REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS certificates_giftcards (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            comercio TEXT NOT NULL,
            vencimiento TEXT NOT NULL DEFAULT '',
            inicial_gtq REAL NOT NULL DEFAULT 0,
            saldo_actual_gtq REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS debtors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            persona TEXT NOT NULL,
            prestado REAL NOT NULL DEFAULT 0,
            abonado REAL NOT NULL DEFAULT 0,
            por_cobrar REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS credits_visacuotas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            descripcion TEXT NOT NULL,
            responsable TEXT NOT NULL DEFAULT '',
            cuotas_pagadas INTEGER NOT NULL DEFAULT 0,
            total_cuotas INTEGER NOT NULL DEFAULT 1,
            valor_cuota REAL NOT NULL DEFAULT 0,
            total_deuda REAL NOT NULL DEFAULT 0,
            extra_o_cuadre REAL NOT NULL DEFAULT 0,
            pendiente REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS kardex_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fecha TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            tipo TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'General',
            descripcion TEXT NOT NULL,
            origen_tipo TEXT NOT NULL,
            origen_id INTEGER,
            origen_nombre TEXT NOT NULL DEFAULT '',
            destino_tipo TEXT NOT NULL,
            destino_id INTEGER,
            destino_nombre TEXT NOT NULL DEFAULT '',
            moneda TEXT NOT NULL DEFAULT 'GTQ',
            monto REAL NOT NULL DEFAULT 0,
            saldo_origen_anterior REAL,
            saldo_origen_nuevo REAL,
            saldo_destino_anterior REAL,
            saldo_destino_nuevo REAL,
            fuente TEXT NOT NULL DEFAULT 'whatsapp'
        );

        CREATE INDEX IF NOT EXISTS idx_kardex_fecha ON kardex_movements(fecha);

        CREATE TABLE IF NOT EXISTS scheduled_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            descripcion TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'General',
            tipo TEXT NOT NULL,
            origen_tipo TEXT NOT NULL,
            origen_id INTEGER,
            origen_nombre TEXT NOT NULL DEFAULT '',
            destino_tipo TEXT NOT NULL,
            destino_id INTEGER,
            destino_nombre TEXT NOT NULL DEFAULT '',
            moneda TEXT NOT NULL DEFAULT 'GTQ',
            monto REAL NOT NULL DEFAULT 0,
            fecha_programada TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'pendiente',
            notified_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            titulo TEXT NOT NULL,
            fecha_recordatorio TEXT NOT NULL,
            hora_recordatorio TEXT,
            estado TEXT NOT NULL DEFAULT 'pendiente',
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS whatsapp_context (
            jid TEXT PRIMARY KEY,
            pending_clarification TEXT,
            recent_history TEXT DEFAULT '[]',
            pending_action TEXT,
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
    `);

    // Safe migration for existing databases
    const cols = db.prepare('PRAGMA table_info(whatsapp_context)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'recent_history')) {
        db.exec("ALTER TABLE whatsapp_context ADD COLUMN recent_history TEXT DEFAULT '[]'");
    }
    if (!cols.some((c) => c.name === 'pending_action')) {
        db.exec('ALTER TABLE whatsapp_context ADD COLUMN pending_action TEXT');
    }

    const kardexCols = db.prepare('PRAGMA table_info(kardex_movements)').all() as Array<{ name: string }>;
    if (!kardexCols.some((c) => c.name === 'moneda_destino')) {
        db.exec('ALTER TABLE kardex_movements ADD COLUMN moneda_destino TEXT');
    }
    if (!kardexCols.some((c) => c.name === 'monto_destino')) {
        db.exec('ALTER TABLE kardex_movements ADD COLUMN monto_destino REAL');
    }

    const defaultSettings: Array<[string, string]> = [
        ['usd_to_gtq_rate', '7.75'],
        ['cron_tasks_expr', '0 8 * * *'],
        ['cron_tasks_enabled', '1'],
        ['cron_cutoff_expr', '0 8 * * *'],
        ['cron_cutoff_enabled', '1'],
        ['cron_scheduled_expr', '*/15 * * * *'],
        ['cron_scheduled_enabled', '1'],
        ['last_cutoff_notified_date', ''],
    ];

    const insertSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
    );
    const seedSettings = db.transaction(() => {
        for (const [key, value] of defaultSettings) {
            insertSetting.run(key, value);
        }
    });
    seedSettings();
}
