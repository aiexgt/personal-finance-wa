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

export async function interpretWithGemini(
    userMessage: string,
    pendingClarification: string | null
): Promise<AiDecision> {
    if (!env.geminiApiKey) {
        return {
            action: 'reply',
            message: '⚠️ Falta configurar GEMINI_API_KEY en el servidor para procesar mensajes en lenguaje natural. Usa /ayuda para ver los comandos fijos.',
        };
    }

    const today = new Date().toLocaleString('sv-SE', { timeZone: env.tz }).slice(0, 16);
    const catalog = buildCatalogContext();

    const systemPrompt = `Eres un asistente financiero intermedio estricto.
Fecha y hora actual (${env.tz}): ${today}

TU ÚNICO ROL:
1. CONSULTAS Y ANÁLISIS (LIBERTAD TOTAL): Si el usuario hace cualquier pregunta o pide un reporte/resumen (ej. sobre el Kardex, qué le debe una persona con todo el detalle histórico, gastos por categoría, movimientos entre fechas, saldos, tarjetas, fechas de corte, créditos, etc.), tienes TOTAL LIBERTAD para buscar, filtrar, agrupar, sumar y cruzar toda la información del catálogo y de kardex_reciente (los últimos 500 movimientos), y responder con action "reply" entregando un resumen completo, claro y bien formateado para WhatsApp con todos los detalles encontrados (fechas, descripciones, montos, abonos y saldo pendiente). Usa EXCLUSIVAMENTE los datos reales provistos abajo (nunca inventes cifras ni registros).
2. REGISTROS (ESTRICTO): Si el usuario pide registrar un movimiento: determinar la categoría del registro y de dónde sale (origen) y dónde entra (destino) el monto.
3. Si el usuario pide programar un movimiento futuro, devolver action "schedule_movements".
4. Si el usuario pide crear una tarea o recordatorio (ej. "comprar algo tal día"), devolver action "create_task".
5. Puedes registrar MÁS DE 1 movimiento a la vez si el mensaje contiene varios.
6. NO recalcules ni modifiques saldos en la base de datos por tu cuenta; solo obedece exactamente lo pedido.
7. Si el usuario quiere registrar un movimiento y tienes CUALQUIER duda sobre qué cuenta/tarjeta/entidad usar, o falta el monto o no sabes dónde guardar algo, devuelve action "ask_clarification" con una pregunta clara y corta.
8. Si el usuario no especifica cuenta o tarjeta al registrar y existe una marcada con "is_default": 1 en el catálogo apropiado (ej. gasto con tarjeta -> credit_card default; gasto en efectivo/débito/ingreso -> checking_account default), úsala. Si no hay default o es ambiguo entre cuenta y tarjeta, pregunta.

ESTADO ACTUAL Y CATÁLOGO DISPONIBLE (usa exactamente estos tipos e IDs; para ingresos externos o gastos externos usa tipo "external" e id null):
${catalog}

Tipos válidos para origen_tipo y destino_tipo:
- "checking_account"
- "credit_card"
- "investment"
- "fixed_asset"
- "certificate"
- "debtor"
- "credit"
- "external"

Moneda válida: "GTQ" o "USD" (si no se indica, asume "GTQ").

${pendingClarification ? `CONTEXTO PREVIO (pregunta que hiciste antes y el usuario está respondiendo): ${pendingClarification}` : ''}

Responde EXCLUSIVAMENTE con un JSON válido que siga una de estas estructuras exactas:
1) {"action":"movements","movements":[{"tipo":"gasto|ingreso|transferencia|pago_tarjeta|abono_deudor|pago_credito|inversion","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100}]}
2) {"action":"schedule_movements","scheduled":[{"tipo":"...","categoria":"...","descripcion":"...","origen_tipo":"...","origen_id":1,"origen_nombre":"...","destino_tipo":"...","destino_id":null,"destino_nombre":"...","moneda":"GTQ","monto":100,"fecha_programada":"YYYY-MM-DD HH:MM"}]}
3) {"action":"create_task","tasks":[{"titulo":"...","fecha_recordatorio":"YYYY-MM-DD","hora_recordatorio":"HH:MM"}]}
4) {"action":"ask_clarification","question":"..."}
5) {"action":"reply","message":"..."}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userMessage }] }],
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

    const parsed = JSON.parse(rawText) as AiDecision;
    return parsed;
}
