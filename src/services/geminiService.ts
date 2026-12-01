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
} from './financeService';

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
    const accounts = listCheckingAccounts().map((a) => ({
        id: a.id,
        nombre: a.cuenta,
        institucion: a.institucion,
        is_default: Boolean(a.is_default),
    }));
    const cards = listCreditCards().map((c) => ({
        id: c.id,
        nombre: c.tarjeta,
        banco: c.banco,
        is_default: Boolean(c.is_default),
    }));
    const investments = listInvestments().map((i) => ({ id: i.id, nombre: i.descripcion, institucion: i.institucion }));
    const assets = listFixedAssets().map((a) => ({ id: a.id, nombre: a.bien_descripcion }));
    const certs = listCertificates().map((c) => ({ id: c.id, nombre: c.comercio }));
    const debtors = listDebtors().map((d) => ({ id: d.id, nombre: d.persona }));
    const credits = listCredits().map((c) => ({ id: c.id, nombre: c.descripcion, responsable: c.responsable }));

    return JSON.stringify({
        checking_account: accounts,
        credit_card: cards,
        investment: investments,
        fixed_asset: assets,
        certificate: certs,
        debtor: debtors,
        credit: credits,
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
1. Determinar la categoría del registro.
2. Determinar de dónde sale (origen) y dónde entra (destino) el monto del registro.
3. Si el usuario pide programar un movimiento futuro, devolver action "schedule_movements".
4. Si el usuario pide crear una tarea o recordatorio (ej. "comprar algo tal día"), devolver action "create_task".
5. Puedes registrar MÁS DE 1 movimiento a la vez si el mensaje contiene varios.
6. NO recalcules saldos ni inventes montos. Solo obedece exactamente lo pedido.
7. Si tienes CUALQUIER duda sobre qué cuenta/tarjeta/entidad usar, o falta el monto o no sabes dónde guardar algo, devuelve action "ask_clarification" con una pregunta clara y corta.
8. Si el usuario no especifica cuenta o tarjeta y existe una marcada con "is_default": true en el catálogo apropiado (ej. gasto con tarjeta -> credit_card default; gasto en efectivo/débito/ingreso -> checking_account default), úsala. Si no hay default o es ambiguo entre cuenta y tarjeta, pregunta.

CATÁLOGO DISPONIBLE (usa exactamente estos tipos e IDs; para ingresos externos o gastos externos usa tipo "external" e id null):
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
