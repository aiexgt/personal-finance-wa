import fs from 'node:fs';
import makeWASocket, {
    DisconnectReason,
    fetchLatestBaileysVersion,
    fetchLatestWaWebVersion,
    useMultiFileAuthState,
    WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { env } from '../config/env';
import { db } from '../db/database';
import { tryHandleFixedCommand } from './whatsappCommands';
import { interpretWithGemini } from './geminiService';
import { executeMovement } from './kardexService';
import { createScheduledMovement, createTask } from './financeService';

type ConnectionState = 'disconnected' | 'connecting' | 'qr' | 'connected';

let sock: WASocket | null = null;
let connectionState: ConnectionState = 'disconnected';
let latestQrDataUrl: string | null = null;
let lastError: string | null = null;

// Track message IDs sent by the bot to prevent self-chat loops
const sentMessageIds = new Set<string>();

export function getWhatsAppStatus(): {
    state: ConnectionState;
    qrDataUrl: string | null;
    allowedNumber: string;
    lastError: string | null;
} {
    return {
        state: connectionState,
        qrDataUrl: latestQrDataUrl,
        allowedNumber: env.allowedWhatsappNumber,
        lastError,
    };
}

export async function sendWhatsAppText(text: string, replyJid?: string): Promise<boolean> {
    if (!sock || connectionState !== 'connected') {
        return false;
    }
    const targetJid = replyJid || `${env.allowedWhatsappNumber}@s.whatsapp.net`;
    const sent = await sock.sendMessage(targetJid, { text });
    if (sent?.key?.id) {
        sentMessageIds.add(sent.key.id);
        if (sentMessageIds.size > 500) {
            const first = sentMessageIds.values().next().value;
            if (first) sentMessageIds.delete(first);
        }
    }
    return true;
}

function getPendingClarification(jid: string): string | null {
    const row = db.prepare('SELECT pending_clarification FROM whatsapp_context WHERE jid = ?').get(jid) as
        | { pending_clarification: string | null }
        | undefined;
    return row?.pending_clarification || null;
}

function setPendingClarification(jid: string, value: string | null): void {
    db.prepare(`
        INSERT INTO whatsapp_context (jid, pending_clarification, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(jid) DO UPDATE SET pending_clarification = excluded.pending_clarification, updated_at = excluded.updated_at
    `).run(jid, value);
}

async function handleIncomingText(jid: string, text: string): Promise<string> {
    // 1. Fixed commands never go through AI
    const fixedReply = tryHandleFixedCommand(text);
    if (fixedReply !== null) {
        setPendingClarification(jid, null);
        return fixedReply;
    }

    // 2. Intermediate AI (gemini-3.5-flash-lite)
    const pending = getPendingClarification(jid);
    const decision = await interpretWithGemini(text, pending);

    if (decision.action === 'ask_clarification') {
        const combinedContext = pending
            ? `${pending} | Respuesta usuario: ${text} | Pregunta: ${decision.question}`
            : `Mensaje usuario: ${text} | Pregunta: ${decision.question}`;
        setPendingClarification(jid, combinedContext);
        return `❓ ${decision.question}`;
    }

    // Clear pending clarification once resolved
    setPendingClarification(jid, null);

    if (decision.action === 'movements') {
        if (!decision.movements.length) {
            return '⚠️ No se detectaron movimientos válidos.';
        }
        const results: string[] = [];
        for (const mov of decision.movements) {
            const recorded = executeMovement({
                tipo: mov.tipo,
                categoria: mov.categoria,
                descripcion: mov.descripcion,
                origen_tipo: mov.origen_tipo,
                origen_id: mov.origen_id,
                origen_nombre: mov.origen_nombre,
                destino_tipo: mov.destino_tipo,
                destino_id: mov.destino_id,
                destino_nombre: mov.destino_nombre,
                moneda: mov.moneda || 'GTQ',
                monto: mov.monto,
                fuente: 'whatsapp',
            });
            results.push(
                `✅ *#${recorded.id}* [${recorded.categoria}] ${recorded.descripcion}\n   ${recorded.origen_nombre} ➡️ ${recorded.destino_nombre}: *${recorded.moneda} ${recorded.monto.toFixed(2)}*`
            );
        }
        return results.join('\n\n');
    }

    if (decision.action === 'schedule_movements') {
        if (!decision.scheduled.length) {
            return '⚠️ No se detectaron movimientos para programar.';
        }
        const results: string[] = [];
        for (const item of decision.scheduled) {
            const created = createScheduledMovement({
                descripcion: item.descripcion,
                categoria: item.categoria,
                tipo: item.tipo,
                origen_tipo: item.origen_tipo,
                origen_id: item.origen_id,
                origen_nombre: item.origen_nombre,
                destino_tipo: item.destino_tipo,
                destino_id: item.destino_id,
                destino_nombre: item.destino_nombre,
                moneda: item.moneda || 'GTQ',
                monto: item.monto,
                fecha_programada: item.fecha_programada,
            });
            results.push(
                `⏱️ *Programado #${created.id}:* ${created.descripcion} (${created.moneda} ${created.monto.toFixed(2)}) para *${created.fecha_programada}*.\nTe pediré confirmación antes de ejecutarlo.`
            );
        }
        return results.join('\n\n');
    }

    if (decision.action === 'create_task') {
        if (!decision.tasks.length) {
            return '⚠️ No se detectaron tareas para registrar.';
        }
        const results: string[] = [];
        for (const t of decision.tasks) {
            const created = createTask(t);
            results.push(
                `📌 *Tarea #${created.id} guardada:* ${created.titulo} — Recordatorio: *${created.fecha_recordatorio}*${created.hora_recordatorio ? ` ${created.hora_recordatorio}` : ''}`
            );
        }
        return results.join('\n\n');
    }

    return decision.message || 'Listo.';
}

export async function startWhatsAppBot(): Promise<void> {
    if (!fs.existsSync(env.whatsappAuthDir)) {
        fs.mkdirSync(env.whatsappAuthDir, { recursive: true });
    }

    connectionState = 'connecting';
    lastError = null;

    const { state, saveCreds } = await useMultiFileAuthState(env.whatsappAuthDir);
    let version: [number, number, number];
    try {
        const waVer = await fetchLatestWaWebVersion({});
        version = waVer.version;
    } catch {
        const fallback = await fetchLatestBaileysVersion();
        version = fallback.version;
    }

    sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            connectionState = 'qr';
            latestQrDataUrl = await QRCode.toDataURL(qr);
            console.log('[WhatsApp] Código QR generado. Escanéalo en Config & WhatsApp del panel web.');
        }

        if (connection === 'open') {
            connectionState = 'connected';
            latestQrDataUrl = null;
            lastError = null;
            console.log(`[WhatsApp] Conectado. Escuchando exclusivamente a +${env.allowedWhatsappNumber}`);
        } else if (connection === 'close') {
            connectionState = 'disconnected';
            const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            lastError = `Conexión cerrada (código ${statusCode ?? 'desconocido'})`;
            console.log(`[WhatsApp] ${lastError}. Reconectar: ${shouldReconnect}`);
            if (shouldReconnect) {
                setTimeout(() => {
                    startWhatsAppBot().catch((err) => {
                        lastError = (err as Error).message;
                    });
                }, 4000);
            }
        }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages) {
            const msgId = msg.key.id;
            if (msgId && sentMessageIds.has(msgId)) continue;

            const remoteJid = msg.key.remoteJid || '';
            // Ignore groups, broadcasts, channels
            if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') {
                continue;
            }

            // Resolve phone number across @s.whatsapp.net and Baileys v7 @lid JIDs
            const keyAny = msg.key as unknown as {
                remoteJidAlt?: string;
                participantAlt?: string;
            };
            const candidates: string[] = [
                remoteJid,
                keyAny.remoteJidAlt || '',
                msg.key.participant || '',
                keyAny.participantAlt || '',
            ];

            if (remoteJid.endsWith('@lid') && sock?.signalRepository?.lidMapping) {
                try {
                    const pn = await sock.signalRepository.lidMapping.getPNForLID(remoteJid);
                    if (pn) candidates.push(pn);
                } catch {
                    // ignore
                }
            }

            const extractDigits = (jid: string) => jid.split('@')[0].split(':')[0].replace(/\D/g, '');
            const isAllowed = candidates.some((c) => c && extractDigits(c) === env.allowedWhatsappNumber);

            if (!isAllowed) {
                console.log(`[WhatsApp] Mensaje ignorado de JID no autorizado: ${remoteJid} (alt: ${keyAny.remoteJidAlt || 'none'})`);
                continue;
            }

            const text =
                msg.message?.conversation ||
                msg.message?.extendedTextMessage?.text ||
                msg.message?.imageMessage?.caption ||
                '';

            if (!text.trim()) continue;

            console.log(`[WhatsApp] Mensaje autorizado (${remoteJid}): ${text.slice(0, 80)}`);

            try {
                const reply = await handleIncomingText(remoteJid, text);
                await sendWhatsAppText(reply, remoteJid);
            } catch (err) {
                console.error('[WhatsApp] Error procesando mensaje:', err);
                await sendWhatsAppText(`⚠️ Ocurrió un error al procesar tu solicitud: ${(err as Error).message}`, remoteJid);
            }
        }
    });
}

export async function logoutWhatsApp(): Promise<void> {
    if (sock) {
        try {
            await sock.logout();
        } catch {
            // ignore
        }
    }
    if (fs.existsSync(env.whatsappAuthDir)) {
        fs.rmSync(env.whatsappAuthDir, { recursive: true, force: true });
    }
    latestQrDataUrl = null;
    connectionState = 'disconnected';
    await startWhatsAppBot();
}
