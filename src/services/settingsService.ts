import { db } from '../db/database';

export interface AppSettings {
    usd_to_gtq_rate: number;
    cron_tasks_expr: string;
    cron_tasks_enabled: boolean;
    cron_cutoff_expr: string;
    cron_cutoff_enabled: boolean;
    cron_scheduled_expr: string;
    cron_scheduled_enabled: boolean;
    last_cutoff_notified_date: string;
}

export function getSetting(key: string, fallback = ''): string {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, value);
}

export function getAllSettings(): AppSettings {
    const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const rate = Number(map.get('usd_to_gtq_rate') || '7.75');

    return {
        usd_to_gtq_rate: Number.isFinite(rate) && rate > 0 ? rate : 7.75,
        cron_tasks_expr: map.get('cron_tasks_expr') || '0 8 * * *',
        cron_tasks_enabled: map.get('cron_tasks_enabled') === '1',
        cron_cutoff_expr: map.get('cron_cutoff_expr') || '0 8 * * *',
        cron_cutoff_enabled: map.get('cron_cutoff_enabled') === '1',
        cron_scheduled_expr: map.get('cron_scheduled_expr') || '*/15 * * * *',
        cron_scheduled_enabled: map.get('cron_scheduled_enabled') === '1',
        last_cutoff_notified_date: map.get('last_cutoff_notified_date') || '',
    };
}

export function updateSettings(partial: Partial<{
    usd_to_gtq_rate: number;
    cron_tasks_expr: string;
    cron_tasks_enabled: boolean;
    cron_cutoff_expr: string;
    cron_cutoff_enabled: boolean;
    cron_scheduled_expr: string;
    cron_scheduled_enabled: boolean;
}>): AppSettings {
    const tx = db.transaction(() => {
        if (partial.usd_to_gtq_rate !== undefined && partial.usd_to_gtq_rate > 0) {
            setSetting('usd_to_gtq_rate', String(partial.usd_to_gtq_rate));
        }
        if (partial.cron_tasks_expr !== undefined) {
            setSetting('cron_tasks_expr', partial.cron_tasks_expr.trim());
        }
        if (partial.cron_tasks_enabled !== undefined) {
            setSetting('cron_tasks_enabled', partial.cron_tasks_enabled ? '1' : '0');
        }
        if (partial.cron_cutoff_expr !== undefined) {
            setSetting('cron_cutoff_expr', partial.cron_cutoff_expr.trim());
        }
        if (partial.cron_cutoff_enabled !== undefined) {
            setSetting('cron_cutoff_enabled', partial.cron_cutoff_enabled ? '1' : '0');
        }
        if (partial.cron_scheduled_expr !== undefined) {
            setSetting('cron_scheduled_expr', partial.cron_scheduled_expr.trim());
        }
        if (partial.cron_scheduled_enabled !== undefined) {
            setSetting('cron_scheduled_enabled', partial.cron_scheduled_enabled ? '1' : '0');
        }
    });
    tx();
    return getAllSettings();
}
