import cron, { ScheduledTask } from 'node-cron';
import { env } from '../config/env';
import { db } from '../db/database';
import { getAllSettings, setSetting } from './settingsService';
import { listCreditCards } from './financeService';
import { sendWhatsAppText } from './whatsappService';
import { ScheduledMovement, TaskReminder } from '../types/finance';

let activeJobs: ScheduledTask[] = [];

function getLocalDateParts(): { date: string; time: string; day: number } {
    const nowStr = new Date().toLocaleString('sv-SE', { timeZone: env.tz }); // "YYYY-MM-DD HH:MM:SS"
    const date = nowStr.slice(0, 10);
    const time = nowStr.slice(11, 16);
    const day = Number(date.slice(8, 10));
    return { date, time, day };
}

export async function runCutoffCheck(): Promise<void> {
    const settings = getAllSettings();
    const { date, day } = getLocalDateParts();
    if (settings.last_cutoff_notified_date === date) return;

    const cards = listCreditCards().filter((c) => c.fecha_corte === day);
    if (!cards.length) return;

    const lines = [
        `🔔 *ALERTA DE FECHA DE CORTE (${date})*`,
        ...cards.map(
            (c) =>
                `• *${c.tarjeta}* (${c.banco || '-'}): Hoy es día de corte (${c.fecha_corte}). Deuda actual: Q${c.deuda_gtq.toFixed(2)} | $${c.deuda_usd.toFixed(2)}`
        ),
    ];

    const sent = await sendWhatsAppText(lines.join('\n'));
    if (sent) {
        setSetting('last_cutoff_notified_date', date);
    }
}

export async function runTasksCheck(): Promise<void> {
    const { date, time } = getLocalDateParts();
    const pendingTasks = db
        .prepare("SELECT * FROM tasks WHERE estado = 'pendiente' AND fecha_recordatorio <= ?")
        .all(date) as TaskReminder[];

    for (const task of pendingTasks) {
        if (task.fecha_recordatorio === date && task.hora_recordatorio && task.hora_recordatorio > time) {
            continue;
        }
        const msg = `📌 *RECORDATORIO DE TAREA #${task.id}*\n${task.titulo}\n📅 Programada para: ${task.fecha_recordatorio}${task.hora_recordatorio ? ` ${task.hora_recordatorio}` : ''}`;
        const sent = await sendWhatsAppText(msg);
        if (sent) {
            db.prepare("UPDATE tasks SET estado = 'notificada' WHERE id = ?").run(task.id);
        }
    }
}

export async function runScheduledMovementsCheck(): Promise<void> {
    const { date, time } = getLocalDateParts();
    const nowComparable = `${date} ${time}`;

    const due = db
        .prepare("SELECT * FROM scheduled_movements WHERE estado = 'pendiente' AND fecha_programada <= ?")
        .all(nowComparable) as ScheduledMovement[];

    for (const mov of due) {
        const msg = [
            `⏱️ *CONFIRMACIÓN DE MOVIMIENTO PROGRAMADO #${mov.id}*`,
            `📝 ${mov.descripcion} (${mov.categoria})`,
            `💸 ${mov.origen_nombre} ➡️ ${mov.destino_nombre}: *${mov.moneda} ${mov.monto.toFixed(2)}*`,
            '',
            `Responde \`/confirmar ${mov.id}\` (o \`si\` si es el único) para ejecutarlo, o \`/cancelar ${mov.id}\` para cancelarlo.`,
        ].join('\n');

        const sent = await sendWhatsAppText(msg);
        if (sent) {
            db.prepare("UPDATE scheduled_movements SET estado = 'esperando_confirmacion', notified_at = datetime('now', 'localtime') WHERE id = ?")
                .run(mov.id);
        }
    }
}

export function reloadCrons(): void {
    for (const job of activeJobs) {
        job.stop();
    }
    activeJobs = [];

    const settings = getAllSettings();

    if (settings.cron_cutoff_enabled && cron.validate(settings.cron_cutoff_expr)) {
        activeJobs.push(
            cron.schedule(settings.cron_cutoff_expr, () => {
                runCutoffCheck().catch((e) => console.error('[Cron Cutoff]', e));
            }, { timezone: env.tz })
        );
    }

    if (settings.cron_tasks_enabled && cron.validate(settings.cron_tasks_expr)) {
        activeJobs.push(
            cron.schedule(settings.cron_tasks_expr, () => {
                runTasksCheck().catch((e) => console.error('[Cron Tasks]', e));
            }, { timezone: env.tz })
        );
    }

    if (settings.cron_scheduled_enabled && cron.validate(settings.cron_scheduled_expr)) {
        activeJobs.push(
            cron.schedule(settings.cron_scheduled_expr, () => {
                runScheduledMovementsCheck().catch((e) => console.error('[Cron Scheduled]', e));
            }, { timezone: env.tz })
        );
    }

    console.log(`[Cron] ${activeJobs.length} tareas programadas activas (TZ: ${env.tz})`);
}
