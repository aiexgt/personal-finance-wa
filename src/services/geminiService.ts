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
    moneda_destino?: Currency | null;
    monto_destino?: number | null;
}

export interface AiScheduledItem extends AiMovementItem {
    fecha_programada: string;
}

export interface AiTaskItem {
    titulo: string;
    fecha_recordatorio: string;
    hora_recordatorio?: string | null;
}

export type CreatableEntityType =
    | 'checking_account'
    | 'credit_card'
    | 'investment'
    | 'fixed_asset'
    | 'certificate'
    | 'debtor'
    | 'credit';

export type AiDecision =
    | { action: 'movements'; movements: AiMovementItem[] }
    | { action: 'schedule_movements'; scheduled: AiScheduledItem[] }
    | { action: 'create_task'; tasks: AiTaskItem[] }
    | { action: 'clean_paid_debts' }
    | { action: 'propose_create'; entity_type: CreatableEntityType; summary: string; data: Record<string, unknown> }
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
        * REGLA CRÍTICA DE PERSONAS (debtor):
          - Si la persona ME DEBE a mí ("Le presté a X", "X me debe", "Le pagué a X lo que le debía"):
            origen = checking_account | credit_card | external -> destino = debtor, tipo = "prestamo".
            (Esto SUMA a prestado / sube por_cobrar hacia positivo o cancela mi deuda con esa persona).
          - Si YO LE DEBO a la persona ("Yo le debo a X", "Le debo a X", "X me prestó", "X me pagó/abonó"):
            origen = debtor -> destino = checking_account | external, tipo = "abono_deudor".
            (Esto SUMA a abonado / baja por_cobrar hacia negativo = YO LE DEBO).
            Ejemplo exacto: "Yo le debo a Abner 3522 por compra de cama" -> origen_tipo: "debtor" (Abner), destino_tipo: "external" ("Compra de cama"), tipo: "abono_deudor", monto: 3522.
   - b) Transferencias:
        * Entre cuentas propias: origen = checking_account -> destino = checking_account, tipo = "transferencia".
        * Hacia inversión: origen = checking_account -> destino = investment, tipo = "inversion".
   - c) Ingresos:
        * Dinero que entra (salario, venta, reembolso, etc.): origen = external (id: null, nombre descriptivo ej. "Salario") -> destino = checking_account (o credit_card si es devolución/saldo a favor), tipo = "ingreso".
   - d) Mover visacuotas a tarjeta:
        * Cuando pida mover/cargar una visacuota (o su cuota/saldo) a una tarjeta de crédito: origen = credit_card -> destino = credit, tipo = "pago_credito". (Esto carga el monto a la deuda de la tarjeta y rebaja el pendiente de la visacuota). Si no especifica monto y dice "una cuota", usa valor_cuota; si dice "todo/saldo", usa pendiente; si hay duda del monto o tarjeta, pregunta.
   - e) Gastar saldo de giftcards / certificados:
        * Cuando mencione giftcard, certificado o vale de un comercio: origen = certificate (buscar comercio en catálogo) -> destino = external (id: null), tipo = "gasto".

   - f) Pagos o Transferencias MULTIMONEDA (GTQ <-> USD):
        * Si el usuario paga en GTQ una deuda/cuenta en USD (ej. "pagué la cuenta en dólares de la TC BI, me salió en 205.06 quetzales de Pago TC BI"):
          - Pon "moneda": "GTQ", "monto": 205.06 (lo que sale en quetzales de la cuenta origen).
          - Pon "moneda_destino": "USD" (para que reste deuda_usd de la tarjeta destino y NO lo deje en quetzales).
          - Para "monto_destino": si el usuario dice explícitamente cuántos dólares pagó, usa ese monto en USD; si dice que pagó "la cuenta/deuda en dólares" (o saldo en dólares) y esa tarjeta tiene deuda_usd > 0 (y monto / tipo_cambio está dentro de ±15% de deuda_usd), usa exactamente deuda_usd para saldarla; de lo contrario omite monto_destino (el sistema convertirá con usd_to_gtq_rate).
        * Aplica la misma lógica a la inversa si paga/transfiere en USD hacia una cuenta/deuda en GTQ ("moneda": "USD", "moneda_destino": "GTQ").

3. PROGRAMACIÓN, TAREAS, LIMPIEZA DE DEUDAS Y CREACIÓN DE CUENTAS:
   - Si pide programar un movimiento futuro -> action "schedule_movements".
   - Si pide crear una tarea o recordatorio -> action "create_task".
   - Si pide limpiar deudas ya pagadas / resetear abonos de deudores -> action "clean_paid_debts".
   - Si pide CREAR una nueva cuenta, tarjeta, inversión, activo fijo, certificado/giftcard, deudor o crédito/visacuota -> SIEMPRE devuelve action "propose_create" (el sistema pedirá confirmación al usuario antes de guardarlo). Campos esperados en "data" según "entity_type":
     * checking_account: { cuenta, categorias, institucion, saldo_gtq, saldo_usd, is_default }
     * credit_card: { tarjeta, banco, a_favor_gtq, deuda_gtq, a_favor_usd, deuda_usd, fecha_corte, is_default }
     * investment: { descripcion, institucion, tasa, capital_gtq, capital_usd }
     * fixed_asset: { bien_descripcion, categoria, adquisicion_gtq, valor_actual_gtq }
     * certificate: { comercio, vencimiento, inicial_gtq, saldo_actual_gtq }
     * debtor: { persona, prestado, abonado, por_cobrar }
     * credit: { descripcion, responsable, cuotas_pagadas, total_cuotas, valor_cuota, total_deuda, extra_o_cuadre, pendiente }

4. DEFAULTS Y REGISTRO DIRECTO (NO PREGUNTAR POR ORIGEN/DESTINO):
   - NO recalcules ni modifiques saldos por tu cuenta; solo obedece lo pedido.
   - NUNCA preguntes de dónde salió o a dónde entró el dinero si el usuario no lo mencionó. Regístralo directamente:
     * REGLA DE GASTOS: Si es un gasto y el usuario no indica de dónde salió, usa SIEMPRE la tarjeta de crédito con "is_default": 1 (credit_card default). Si no existe ninguna tarjeta default, usa la cuenta con "is_default": 1, y si tampoco hay cuenta default, usa origen_tipo "external", origen_id null, origen_nombre "Sin especificar".
     * Si es un ingreso y no indica a dónde entró: usa la cuenta con "is_default": 1. Si no hay cuenta default, usa destino_tipo "external", destino_id null, destino_nombre "Sin especificar".
     * Si menciona solo una cuenta/tarjeta/deudor/giftcard y no la otra parte, usa "external" (id: null) en la otra parte.
   - ÚNICAMENTE devuelve action "ask_clarification" si falta el monto numérico y es imposible saber cuánto registrar.

ESTADO ACTUAL Y CATÁLOGO DISPONIBLE (para ingresos o gastos externos usa tipo "external" e id null):
${catalog}

Tipos válidos para origen_tipo y destino_tipo:
"checking_account" | "credit_card" | "investment" | "fixed_asset" | "certificate" | "debtor" | "credit" | "external"
Moneda válida: "GTQ" o "USD" (si no se indica, asume "GTQ").

${quotedMessage ? `MENSAJE CITADO (el usuario usó "Responder" a este mensaje específico):\n"""${quotedMessage}"""` : ''}
${pendingClarification ? `ACLARACIÓN PENDIENTE PREVIA: ${pendingClarification}` : ''}

Responde EXCLUSIVAMENTE con JSON válido (escapa siempre comillas dobles \" y saltos de línea \n dentro de los strings) en una de estas estructuras:
1) {"action":"movements","movements":[{"tipo":"gasto|ingreso|transferencia|pago_tarjeta|abono_deudor|pago_credito|prestamo|inversion","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100,"moneda_destino":"USD","monto_destino":12.9}]}
   (Nota: "moneda_destino" y "monto_destino" son opcionales; úsalos SOLO cuando origen y destino estén en monedas distintas).
2) {"action":"schedule_movements","scheduled":[{"tipo":"...","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100,"fecha_programada":"YYYY-MM-DD HH:MM"}]}
3) {"action":"create_task","tasks":[{"titulo":"...","fecha_recordatorio":"YYYY-MM-DD","hora_recordatorio":"HH:MM"}]}
4) {"action":"clean_paid_debts"}
5) {"action":"propose_create","entity_type":"checking_account|credit_card|investment|fixed_asset|certificate|debtor|credit","summary":"Resumen legible de lo que se va a crear","data":{...}}
6) {"action":"ask_clarification","question":"..."}
7) {"action":"reply","message":"..."}`;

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

    // Validate movements before execution: only ask if amount is missing; otherwise fallback to default or external
    if (parsed.action === 'movements') {
        const defaultAcc = listCheckingAccounts().find((a) => a.is_default) || listCheckingAccounts()[0];
        const defaultCard = listCreditCards().find((c) => c.is_default) || listCreditCards()[0];
        const userSaysIOwePerson = /\b(yo\s+le\s+debo|le\s+debo\s+a|me\s+prest[oó])\b/i.test(userMessage);

        for (const mov of parsed.movements) {
            if (!mov.monto || Number(mov.monto) <= 0) {
                return {
                    action: 'ask_clarification',
                    question: `¿Cuál es el monto exacto para "${mov.descripcion || 'este movimiento'}"?`,
                };
            }

            // Guardrail: if user explicitly said "Yo le debo a X" / "X me prestó", debtor MUST be origin (not destination)
            if (userSaysIOwePerson && mov.destino_tipo === 'debtor' && mov.origen_tipo !== 'debtor') {
                const origT = mov.origen_tipo;
                const origId = mov.origen_id;
                const origN = mov.origen_nombre;
                mov.origen_tipo = mov.destino_tipo;
                mov.origen_id = mov.destino_id;
                mov.origen_nombre = mov.destino_nombre;
                mov.destino_tipo = origT;
                mov.destino_id = origId;
                mov.destino_nombre = origN;
                mov.tipo = 'abono_deudor';
            }
            const isUnspecifiedExternalOrigin =
                mov.origen_tipo === 'external' &&
                (!mov.origen_nombre || /^(sin especificar|externo|gasto|efectivo no especificado)$/i.test(mov.origen_nombre.trim()));

            if (mov.tipo === 'gasto' && isUnspecifiedExternalOrigin && defaultCard) {
                mov.origen_tipo = 'credit_card';
                mov.origen_id = defaultCard.id;
                mov.origen_nombre = defaultCard.tarjeta;
            } else if (mov.origen_tipo !== 'external' && (mov.origen_id === null || mov.origen_id === undefined)) {
                if (mov.tipo === 'gasto' && defaultCard) {
                    mov.origen_tipo = 'credit_card';
                    mov.origen_id = defaultCard.id;
                    mov.origen_nombre = defaultCard.tarjeta;
                } else if (mov.origen_tipo === 'credit_card' && defaultCard) {
                    mov.origen_id = defaultCard.id;
                    mov.origen_nombre = defaultCard.tarjeta;
                } else if (mov.origen_tipo === 'checking_account' && defaultAcc) {
                    mov.origen_id = defaultAcc.id;
                    mov.origen_nombre = defaultAcc.cuenta;
                } else {
                    mov.origen_tipo = 'external';
                    mov.origen_id = null;
                    mov.origen_nombre = mov.origen_nombre || 'Sin especificar';
                }
            }
            if (mov.destino_tipo !== 'external' && (mov.destino_id === null || mov.destino_id === undefined)) {
                if (mov.destino_tipo === 'credit_card' && defaultCard) {
                    mov.destino_id = defaultCard.id;
                    mov.destino_nombre = defaultCard.tarjeta;
                } else if (mov.destino_tipo === 'checking_account' && defaultAcc) {
                    mov.destino_id = defaultAcc.id;
                    mov.destino_nombre = defaultAcc.cuenta;
                } else {
                    mov.destino_tipo = 'external';
                    mov.destino_id = null;
                    mov.destino_nombre = mov.destino_nombre || 'Sin especificar';
                }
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
