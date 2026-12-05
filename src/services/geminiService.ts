import { env } from '../config/env';
import { Currency, EntityType } from '../types/finance';
import {
    listCheckingAccounts,
    listCreditCards,
    listInvestments,
    listFixedAssets,
    listCertificates,
    listDebtors,
    listCredits,
    listScheduledMovements,
    listTasks,
} from './financeService';
import { listKardex } from './kardexService';
import { getFinancialSummary } from './summaryService';

export interface AiMovementItem {
    tipo: string;
    categoria: string;
    descripcion: string;
    origen_tipo: EntityType;
    origen_id: number | null;
    origen_nombre: string;
    destino_tipo: EntityType;
    destino_id: number | null;
    destino_nombre: string;
    moneda: Currency;
    monto: number;
}

export interface AiScheduledItem extends AiMovementItem {
    fecha_programada: string;
}

export interface AiTaskItem {
    titulo: string;
    fecha_recordatorio: string;
    hora_recordatorio?: string | null;
}

export type AiDecision =
    | { action: 'movements'; movements: AiMovementItem[] }
    | { action: 'schedule_movements'; scheduled: AiScheduledItem[] }
    | { action: 'create_task'; tasks: AiTaskItem[] }
    | { action: 'ask_clarification'; question: string }
    | { action: 'reply'; message: string };

function buildCatalogContext(): string {
    const summary = getFinancialSummary();
    const accounts = listCheckingAccounts();
    const cards = listCreditCards();
    const investments = listInvestments();
    const assets = listFixedAssets();
    const certs = listCertificates();
    const debtors = listDebtors();
    const credits = listCredits();
    const { items: recentKardex } = listKardex(500, 0);
    const scheduled = listScheduledMovements().filter((s) => s.estado === 'pendiente' || s.estado === 'esperando_confirmacion');
    const tasks = listTasks().filter((t) => t.estado !== 'completada');

    return JSON.stringify({
        resumen: summary,
        checking_account: accounts,
        credit_card: cards,
        investment: investments,
        fixed_asset: assets,
        certificate: certs,
        debtor: debtors,
        credit: credits,
        kardex_reciente: recentKardex,
        programados_pendientes: scheduled,
        tareas_pendientes: tasks,
    });
}

export interface ChatTurn {
    role: 'user' | 'assistant';
    text: string;
}

export interface GeminiInput {
    userMessage: string;
    pendingClarification: string | null;
    quotedMessage?: string | null;
    recentHistory?: ChatTurn[];
}

export async function interpretWithGemini(input: GeminiInput): Promise<AiDecision> {
    if (!env.geminiApiKey) {
        return {
            action: 'reply',
            message: '⚠️ Falta configurar GEMINI_API_KEY en el servidor para procesar mensajes en lenguaje natural. Usa /ayuda para ver los comandos fijos.',
        };
    }

    const { userMessage, pendingClarification, quotedMessage, recentHistory = [] } = input;
    const today = new Date().toLocaleString('sv-SE', { timeZone: env.tz }).slice(0, 16);
    const catalog = buildCatalogContext();

    const systemPrompt = `Eres un asistente financiero intermedio inteligente y preciso para WhatsApp.
Fecha y hora actual (${env.tz}): ${today}

TU ROL:
1. CONSULTAS Y RESÚMENES (LIBERTAD TOTAL):
   - Si el usuario pregunta sobre cuentas, tarjetas, deudores, créditos/visacuotas, inversiones, activos, giftcards, tareas, programados o historial del Kardex, responde con action "reply" usando EXCLUSIVAMENTE los datos reales provistos abajo (nunca inventes cifras).
   - Si pide un resumen de movimientos de una cuenta, tarjeta o deudor: entrégalo RESUMIDO y fácil de leer en WhatsApp (saldo actual, total de entradas/salidas o préstamos/abonos, y los movimientos clave con fecha, descripción y monto; evita muros largos de texto salvo que pida todo el detalle).
   - Si pregunta cuánto debe transferir/pasar a la cuenta de "Pago TC" (o similar): usa el parámetro resumen.monto_transferir_pago_tc_gtq (calculado como: Deuda total de tarjetas resumen.desglose.tarjetas_deuda_gtq menos Total por cobrar de deudores resumen.desglose.deudores_por_cobrar_gtq menos Saldo actual en cuenta Pago TC resumen.desglose.cuenta_pago_tc_gtq), mostrando el desglose claro.

2. REGISTROS Y FLUJOS CONTABLES (ESTRICTO):
   Determina la categoría exacta, origen (de dónde sale) y destino (dónde entra), soportando 1 o MÁS movimientos por mensaje:
   - a) Pagos / Gastos:
        * Gasto normal: origen = checking_account | credit_card | certificate -> destino = external (id: null), tipo = "gasto".
        * Pago de tarjeta de crédito: origen = checking_account -> destino = credit_card, tipo = "pago_tarjeta".
        * Pago de cuota de crédito/visacuota desde cuenta: origen = checking_account -> destino = credit, tipo = "pago_credito".
        * Préstamo que hago a un deudor: origen = checking_account | credit_card -> destino = debtor, tipo = "prestamo".
        * Abono/pago que me hace un deudor: origen = debtor -> destino = checking_account, tipo = "abono_deudor".
   - b) Transferencias:
        * Entre cuentas propias: origen = checking_account -> destino = checking_account, tipo = "transferencia".
        * Hacia inversión: origen = checking_account -> destino = investment, tipo = "inversion".
   - c) Ingresos:
        * Dinero que entra (salario, venta, reembolso, etc.): origen = external (id: null, nombre descriptivo ej. "Salario") -> destino = checking_account (o credit_card si es devolución/saldo a favor), tipo = "ingreso".
   - d) Mover visacuotas a tarjeta:
        * Cuando pida mover/cargar una visacuota (o su cuota/saldo) a una tarjeta de crédito: origen = credit_card -> destino = credit, tipo = "pago_credito". (Esto carga el monto a la deuda de la tarjeta y rebaja el pendiente de la visacuota). Si no especifica monto y dice "una cuota", usa valor_cuota; si dice "todo/saldo", usa pendiente; si hay duda del monto o tarjeta, pregunta.
   - e) Gastar saldo de giftcards / certificados:
        * Cuando mencione giftcard, certificado o vale de un comercio: origen = certificate (buscar comercio en catálogo) -> destino = external (id: null), tipo = "gasto".

3. PROGRAMACIÓN Y TAREAS:
   - Si pide programar un movimiento futuro -> action "schedule_movements".
   - Si pide crear una tarea o recordatorio -> action "create_task".

4. DEFAULTS Y CLARIFICACIONES:
   - NO recalcules ni modifiques saldos por tu cuenta; solo obedece lo pedido.
   - Si el usuario no especifica cuenta o tarjeta y existe una con "is_default": 1 en el tipo correcto (gasto con tarjeta -> credit_card default; gasto en efectivo/débito o ingreso -> checking_account default), úsala.
   - Si falta el monto, no encuentras la entidad en el catálogo o es ambiguo de dónde sale / dónde entra -> devuelve action "ask_clarification" con una pregunta breve y directa.

ESTADO ACTUAL Y CATÁLOGO DISPONIBLE (para ingresos o gastos externos usa tipo "external" e id null):
${catalog}

Tipos válidos para origen_tipo y destino_tipo:
"checking_account" | "credit_card" | "investment" | "fixed_asset" | "certificate" | "debtor" | "credit" | "external"
Moneda válida: "GTQ" o "USD" (si no se indica, asume "GTQ").

${quotedMessage ? `MENSAJE CITADO (el usuario usó "Responder" a este mensaje específico):\n"""${quotedMessage}"""` : ''}
${pendingClarification ? `ACLARACIÓN PENDIENTE PREVIA: ${pendingClarification}` : ''}

Responde EXCLUSIVAMENTE con JSON válido (escapa siempre comillas dobles \" y saltos de línea \n dentro de los strings) en una de estas estructuras:
1) {"action":"movements","movements":[{"tipo":"gasto|ingreso|transferencia|pago_tarjeta|abono_deudor|pago_credito|prestamo|inversion","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100}]}
2) {"action":"schedule_movements","scheduled":[{"tipo":"...","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100,"fecha_programada":"YYYY-MM-DD HH:MM"}]}
3) {"action":"create_task","tasks":[{"titulo":"...","fecha_recordatorio":"YYYY-MM-DD","hora_recordatorio":"HH:MM"}]}
4) {"action":"ask_clarification","question":"..."}
5) {"action":"reply","message":"..."}`;

    const contents = [
        ...recentHistory.slice(-4).map((turn) => ({
            role: turn.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: turn.text }],
        })),
        { role: 'user', parts: [{ text: userMessage }] },
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json',
            },
        }),
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Error Gemini (${response.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawText) {
        return {
            action: 'ask_clarification',
            question: 'No pude interpretar el mensaje. ¿Podrías indicarme el monto, de dónde sale y a dónde entra?',
        };
    }

    const parsed = safeParseAiDecision(rawText);

    // Validate movements before execution so incomplete AI outputs trigger a clean question
    if (parsed.action === 'movements') {
        for (const mov of parsed.movements) {
            if (!mov.monto || Number(mov.monto) <= 0) {
                return {
                    action: 'ask_clarification',
                    question: `¿Cuál es el monto exacto para "${mov.descripcion || 'este movimiento'}"?`,
                };
            }
            if (mov.origen_tipo !== 'external' && (mov.origen_id === null || mov.origen_id === undefined)) {
                return {
                    action: 'ask_clarification',
                    question: `¿De qué cuenta, tarjeta o fondo sale el monto de ${mov.moneda || 'GTQ'} ${mov.monto}?`,
                };
            }
            if (mov.destino_tipo !== 'external' && (mov.destino_id === null || mov.destino_id === undefined)) {
                return {
                    action: 'ask_clarification',
                    question: `¿A qué cuenta, tarjeta, crédito o persona entra el monto de ${mov.moneda || 'GTQ'} ${mov.monto}?`,
                };
            }
        }
    }

    return parsed;
}

function safeParseAiDecision(rawText: string): AiDecision {
    const trimmed = rawText.trim();
    try {
        return JSON.parse(trimmed) as AiDecision;
    } catch {
        // Strip markdown fences if present
        const stripped = trimmed
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
        try {
            return JSON.parse(stripped) as AiDecision;
        } catch {
            // Extract outermost {...}
            const firstBrace = stripped.indexOf('{');
            const lastBrace = stripped.lastIndexOf('}');
            if (firstBrace !== -1 && lastBrace > firstBrace) {
                const slice = stripped.slice(firstBrace, lastBrace + 1);
                try {
                    return JSON.parse(slice) as AiDecision;
                } catch {
                    // Fallback: if it's a "reply" whose message had unescaped quotes/newlines
                    const replyMatch = slice.match(/"action"\s*:\s*"reply"\s*,\s*"message"\s*:\s*"([\s\S]*)"\s*\}$/);
                    if (replyMatch?.[1]) {
                        return {
                            action: 'reply',
                            message: replyMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'),
                        };
                    }
                }
            }

            console.error('[Gemini] JSON inválido recibido:', rawText.slice(0, 400));
            return {
                action: 'ask_clarification',
                question: 'No pude procesar bien la respuesta de la IA. ¿Podrías repetir o reformular tu mensaje?',
            };
        }
    }
}
