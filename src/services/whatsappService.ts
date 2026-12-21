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
import { ChatTurn, CreatableEntityType, interpretWithGemini } from './geminiService';
import { executeMovement } from './kardexService';
import {
    cleanPaidDebts,
    createCertificate,
    createCheckingAccount,
    createCredit,
    createCreditCard,
    createDebtor,
    createFixedAsset,
    createInvestment,
    createScheduledMovement,
    createTask,
} from './financeService';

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

function getRecentHistory(jid: string): ChatTurn[] {
    const row = db.prepare('SELECT recent_history FROM whatsapp_context WHERE jid = ?').get(jid) as
        | { recent_history: string | null }
        | undefined;
    if (!row?.recent_history) return [];
    try {
        const parsed = JSON.parse(row.recent_history);
        return Array.isArray(parsed) ? parsed.slice(-4) : [];
    } catch {
        return [];
    }
}

function appendRecentHistory(jid: string, userText: string, assistantText: string): void {
    const current = getRecentHistory(jid);
    const next: ChatTurn[] = [
        ...current,
        { role: 'user' as const, text: userText.slice(0, 500) },
        { role: 'assistant' as const, text: assistantText.slice(0, 500) },
    ].slice(-4);
    db.prepare(`
        INSERT INTO whatsapp_context (jid, recent_history, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(jid) DO UPDATE SET recent_history = excluded.recent_history, updated_at = excluded.updated_at
    `).run(jid, JSON.stringify(next));
}

interface PendingCreateAction {
    entity_type: CreatableEntityType;
    summary: string;
    data: Record<string, unknown>;
}

function getPendingAction(jid: string): PendingCreateAction | null {
    const row = db.prepare('SELECT pending_action FROM whatsapp_context WHERE jid = ?').get(jid) as
        | { pending_action: string | null }
        | undefined;
    if (!row?.pending_action) return null;
    try {
        return JSON.parse(row.pending_action) as PendingCreateAction;
    } catch {
        return null;
    }
}

function setPendingAction(jid: string, action: PendingCreateAction | null): void {
    db.prepare(`
        INSERT INTO whatsapp_context (jid, pending_action, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(jid) DO UPDATE SET pending_action = excluded.pending_action, updated_at = excluded.updated_at
    `).run(jid, action ? JSON.stringify(action) : null);
}

function executePendingCreate(action: PendingCreateAction): string {
    const d = action.data;
    switch (action.entity_type) {
        case 'checking_account': {
            const created = createCheckingAccount(d);
            return `✅ Cuenta corriente creada: *${created.cuenta}* (Q${created.saldo_gtq.toFixed(2)} | $${created.saldo_usd.toFixed(2)})`;
        }
        case 'credit_card': {
            const created = createCreditCard(d);
            return `✅ Tarjeta creada: *${created.tarjeta}* (${created.banco || '-'})`;
        }
        case 'investment': {
            const created = createInvestment(d);
            return `✅ Inversión creada: *${created.descripcion}* (Q${created.capital_gtq.toFixed(2)} | $${created.capital_usd.toFixed(2)})`;
        }
        case 'fixed_asset': {
            const created = createFixedAsset(d);
            return `✅ Activo fijo creado: *${created.bien_descripcion}* (Q${created.valor_actual_gtq.toFixed(2)})`;
        }
        case 'certificate': {
            const created = createCertificate(d);
            return `✅ Certificado/Giftcard creado: *${created.comercio}* (Q${created.saldo_actual_gtq.toFixed(2)})`;
        }
        case 'debtor': {
            const created = createDebtor(d);
            return `✅ Deudor creado: *${created.persona}* (Por cobrar Q${created.por_cobrar.toFixed(2)})`;
        }
        case 'credit': {
            const created = createCredit(d);
            return `✅ Crédito/Visacuota creado: *${created.descripcion}* (Pendiente Q${created.pendiente.toFixed(2)})`;
        }
    }
}

async function handleIncomingText(jid: string, text: string, quotedMessage: string | null): Promise<string> {
    // 0. Pending confirmation for creating a new entity
    const pendingAction = getPendingAction(jid);
    if (pendingAction) {
        const lower = text.trim().toLowerCase();
        if (['si', 'sí', 'confirmar', '/confirmar', 'ok', 'dale', 'va'].includes(lower)) {
            const result = executePendingCreate(pendingAction);
            setPendingAction(jid, null);
            appendRecentHistory(jid, text, result);
            return result;
        }
        if (['no', 'cancelar', '/cancelar'].includes(lower)) {
            setPendingAction(jid, null);
            const msg = '❌ Creación cancelada.';
            appendRecentHistory(jid, text, msg);
            return msg;
        }
        // User sent a new unrelated message/correction: clear old pending action and continue
        setPendingAction(jid, null);
    }

    // 1. Fixed commands never go through AI
    const fixedReply = tryHandleFixedCommand(text);
    if (fixedReply !== null) {
        setPendingClarification(jid, null);
        return fixedReply;
    }

    // 2. Intermediate AI (gemini-3.5-flash-lite)
    const pending = getPendingClarification(jid);
    const recentHistory = getRecentHistory(jid);
    const decision = await interpretWithGemini({
        userMessage: text,
        pendingClarification: pending,
        quotedMessage,
        recentHistory,
    });

    if (decision.action === 'ask_clarification') {
        const combinedContext = pending
            ? `${pending} | Respuesta usuario: ${text} | Pregunta: ${decision.question}`
            : `Mensaje usuario: ${text} | Pregunta: ${decision.question}`;
        setPendingClarification(jid, combinedContext);
        const qMsg = `❓ ${decision.question}`;
        appendRecentHistory(jid, text, qMsg);
        return qMsg;
    }

    // Clear pending clarification once resolved
    setPendingClarification(jid, null);

    let replyText = '';

    if (decision.action === 'movements') {
        if (!decision.movements.length) {
            replyText = '⚠️ No se detectaron movimientos válidos.';
        } else {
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
                    moneda_destino: mov.moneda_destino || null,
                    monto_destino: mov.monto_destino || null,
                    fuente: 'whatsapp',
                });
                const destAmountLabel =
                    recorded.moneda_destino && recorded.monto_destino
                        ? `${recorded.moneda} ${recorded.monto.toFixed(2)} ➡️ ${recorded.moneda_destino} ${recorded.monto_destino.toFixed(2)}`
                        : `${recorded.moneda} ${recorded.monto.toFixed(2)}`;
                results.push(
                    `✅ *#${recorded.id}* [${recorded.categoria}] ${recorded.descripcion}\n   ${recorded.origen_nombre} ➡️ ${recorded.destino_nombre}: *${destAmountLabel}*`
                );
            }
            replyText = results.join('\n\n');
        }
    } else if (decision.action === 'schedule_movements') {
        if (!decision.scheduled.length) {
            replyText = '⚠️ No se detectaron movimientos para programar.';
        } else {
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
            replyText = results.join('\n\n');
        }
    } else if (decision.action === 'create_task') {
        if (!decision.tasks.length) {
            replyText = '⚠️ No se detectaron tareas para registrar.';
        } else {
            const results: string[] = [];
            for (const t of decision.tasks) {
                const created = createTask(t);
                results.push(
                    `📌 *Tarea #${created.id} guardada:* ${created.titulo} — Recordatorio: *${created.fecha_recordatorio}*${created.hora_recordatorio ? ` ${created.hora_recordatorio}` : ''}`
                );
            }
            replyText = results.join('\n\n');
        }
    } else if (decision.action === 'clean_paid_debts') {
        const cleaned = cleanPaidDebts();
        if (!cleaned.length) {
            replyText = '🤝 No hay deudores con abonos para limpiar.';
        } else {
            replyText = [
                `🧹 *Deudas limpiadas (${cleaned.length}):*`,
                ...cleaned.map(
                    (c) =>
                        `• *${c.persona}*: Prestado Q${c.prestado_antes.toFixed(2)} → Q${c.prestado_nuevo.toFixed(2)} | Abonado → Q0.00 | Por cobrar: *Q${c.por_cobrar.toFixed(2)}*`
                ),
            ].join('\n');
        }
    } else if (decision.action === 'propose_create') {
        setPendingAction(jid, {
            entity_type: decision.entity_type,
            summary: decision.summary,
            data: decision.data,
        });
        replyText = [
            '📝 *Confirmación requerida para crear registro:*',
            decision.summary,
            '',
            'Responde *sí* / *confirmar* para guardarlo o *no* / *cancelar* para descartarlo.',
        ].join('\n');
    } else {
        replyText = decision.message || 'Listo.';
    }

    appendRecentHistory(jid, text, replyText);
    return replyText;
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

            const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            const quotedText =
                quoted?.conversation ||
                quoted?.extendedTextMessage?.text ||
                quoted?.imageMessage?.caption ||
                null;

            console.log(`[WhatsApp] Mensaje autorizado (${remoteJid}): ${text.slice(0, 80)}`);

            try {
                const reply = await handleIncomingText(remoteJid, text, quotedText);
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
