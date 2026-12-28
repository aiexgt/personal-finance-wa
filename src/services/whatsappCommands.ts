import { db } from '../db/database';
import { getFinancialSummary } from './summaryService';
import {
    listCheckingAccounts,
    listCreditCards,
    listInvestments,
    listFixedAssets,
    listCertificates,
    listDebtors,
    listCredits,
    listScheduledMovements,
    confirmScheduledMovement,
    cancelScheduledMovement,
    listTasks,
    updateCheckingAccount,
    updateCreditCard,
    cleanPaidDebts,
} from './financeService';
import { listKardex } from './kardexService';
import { ScheduledMovement } from '../types/finance';

function q(n: number): string {
    return `Q${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function usd(n: number): string {
    return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function tryHandleFixedCommand(text: string): string | null {
    const clean = text.trim();
    const lower = clean.toLowerCase();

    if (lower === '/ayuda' || lower === 'ayuda' || lower === '/help' || lower === 'help') {
        return [
            '📋 *Comandos Fijos (sin IA):*',
            '• `/estado` — Resumen financiero completo',
            '• `/cuentas` — Cuentas corrientes',
            '• `/tarjetas` — Tarjetas de crédito y fechas de corte',
            '• `/inversiones` — Inversiones y plazos fijos',
            '• `/activos` — Activos fijos',
            '• `/certificados` — Certificados y giftcards',
            '• `/deudores` — Deudores',
            '• `/creditos` — Créditos y visacuotas',
            '• `/kardex` — Últimos 10 movimientos',
            '• `/tareas` — Tareas y recordatorios pendientes',
            '• `/programados` — Movimientos programados',
            '• `/confirmar <id>` — Confirmar movimiento programado',
            '• `/cancelar <id>` — Cancelar movimiento programado',
            '• `/default cuenta <nombre>` — Marcar cuenta default',
            '• `/default tarjeta <nombre>` — Marcar tarjeta default',
            '• `/limpiar-deudas` — Limpiar deudas ya pagadas (resta abonado a prestado)',
            '',
            '💬 *Con IA (lenguaje natural):*',
            '• _"Gasté 150 en supermercado con BI"_',
            '• _"Pagué 80 de gasolina con tarjeta y 40 de almuerzo en efectivo"_',
            '• _"Programar pago de internet 350 para el 2026-12-05"_',
            '• _"Recordarme comprar regalo el 2026-12-10"_',
        ].join('\n');
    }

    if (lower === '/estado' || lower === 'estado' || lower === '/resumen' || lower === 'resumen') {
        const s = getFinancialSummary();
        return [
            '📊 *RESUMEN FINANCIERO*',
            `💵 Tipo de cambio: Q${s.usd_to_gtq_rate.toFixed(2)}`,
            '',
            `🏦 *Patrimonio neto:* ${q(s.patrimonio_neto_gtq)}`,
            `📈 *Activos totales:* ${q(s.activos_totales_gtq)}`,
            `📉 *Pasivos totales:* ${q(s.pasivos_totales_gtq)}`,
            `💧 *Liquidez inmediata:* ${q(s.liquidez_inmediata_gtq)}`,
            `⚖️ *Endeudamiento:* ${s.endeudamiento_pct.toFixed(2)}%`,
            `💳 *Transferir a Pago TC:* ${q(s.monto_transferir_pago_tc_gtq)} _(Deuda TC ${q(s.desglose.tarjetas_deuda_gtq)} - Deudores ${q(s.desglose.deudores_por_cobrar_gtq)} - Pago TC ${q(s.desglose.cuenta_pago_tc_gtq)})_`,
            `✨ *Saldo personalizado:* ${q(s.saldo_personalizado_gtq)}`,
            '',
            '📅 *Flujo del mes:*',
            `• Ingresos: ${q(s.flujo_mes_ingresos_gtq)}`,
            `• Gastos: ${q(s.flujo_mes_gastos_gtq)}`,
            `• Neto: ${q(s.flujo_mes_neto_gtq)}`,
        ].join('\n');
    }

    if (lower === '/cuentas' || lower === 'cuentas') {
        const rows = listCheckingAccounts();
        if (!rows.length) return '🏦 No hay cuentas corrientes registradas.';
        return [
            '🏦 *CUENTAS CORRIENTES*',
            ...rows.map(
                (r) =>
                    `• *${r.cuenta}*${r.is_default ? ' ⭐(Default)' : ''} (${r.institucion || r.categorias}): ${q(r.saldo_gtq)} | ${usd(r.saldo_usd)}`
            ),
        ].join('\n');
    }

    if (lower === '/tarjetas' || lower === 'tarjetas') {
        const rows = listCreditCards();
        if (!rows.length) return '💳 No hay tarjetas de crédito registradas.';
        return [
            '💳 *TARJETAS DE CRÉDITO*',
            ...rows.map(
                (r) =>
                    `• *${r.tarjeta}*${r.is_default ? ' ⭐(Default)' : ''} (${r.banco || '-'}) | Corte: ${r.fecha_corte ? `día ${r.fecha_corte}` : 'N/A'}\n  Deuda: ${q(r.deuda_gtq)} / ${usd(r.deuda_usd)} | A favor: ${q(r.a_favor_gtq)} / ${usd(r.a_favor_usd)}`
            ),
        ].join('\n');
    }

    if (lower === '/inversiones' || lower === 'inversiones') {
        const rows = listInvestments();
        if (!rows.length) return '📈 No hay inversiones registradas.';
        return [
            '📈 *INVERSIONES Y PLAZOS FIJOS*',
            ...rows.map(
                (r) => `• *${r.descripcion}* (${r.institucion}) — Tasa ${r.tasa}%: ${q(r.capital_gtq)} | ${usd(r.capital_usd)}`
            ),
        ].join('\n');
    }

    if (lower === '/activos' || lower === 'activos') {
        const rows = listFixedAssets();
        if (!rows.length) return '🏠 No hay activos fijos registrados.';
        return [
            '🏠 *ACTIVOS FIJOS*',
            ...rows.map((r) => `• *${r.bien_descripcion}* (${r.categoria}): Actual ${q(r.valor_actual_gtq)} (Adq. ${q(r.adquisicion_gtq)})`),
        ].join('\n');
    }

    if (lower === '/certificados' || lower === 'certificados') {
        const rows = listCertificates();
        if (!rows.length) return '🎟️ No hay certificados o giftcards registrados.';
        return [
            '🎟️ *CERTIFICADOS Y GIFTCARDS*',
            ...rows.map((r) => `• *${r.comercio}* (Vence: ${r.vencimiento || 'N/A'}): Saldo ${q(r.saldo_actual_gtq)} / Inicial ${q(r.inicial_gtq)}`),
        ].join('\n');
    }

    if (lower === '/deudores' || lower === 'deudores') {
        const rows = listDebtors();
        if (!rows.length) return '🤝 No hay deudores registrados.';
        return [
            '🤝 *PERSONAS (POR COBRAR / POR PAGAR)*',
            ...rows.map((r) => {
                const status =
                    r.por_cobrar < 0
                        ? `🔴 Le debo ${q(Math.abs(r.por_cobrar))}`
                        : `🟢 Por cobrar ${q(r.por_cobrar)}`;
                return `• *${r.persona}*: ${status} (Prestado ${q(r.prestado)} | Abonado ${q(r.abonado)})`;
            }),
        ].join('\n');
    }

    if (lower === '/creditos' || lower === 'creditos' || lower === 'créditos') {
        const rows = listCredits();
        if (!rows.length) return '📄 No hay créditos o visacuotas registrados.';
        return [
            '📄 *CRÉDITOS Y VISACUOTAS*',
            ...rows.map(
                (r) =>
                    `• *${r.descripcion}* (${r.responsable || '-'})\n  Cuotas: ${r.cuotas_pagadas}/${r.total_cuotas} (${q(r.valor_cuota)}) | Pendiente: ${q(r.pendiente)}`
            ),
        ].join('\n');
    }

    if (lower === '/kardex' || lower === 'kardex' || lower === '/movimientos' || lower === 'movimientos') {
        const { items } = listKardex(10, 0);
        if (!items.length) return '📒 No hay movimientos registrados en el Kardex.';
        return [
            '📒 *ÚLTIMOS MOVIMIENTOS (KARDEX)*',
            ...items.map(
                (m) =>
                    `#${m.id} [${m.fecha.slice(0, 16)}] *${m.categoria}* — ${m.descripcion}\n  ${m.origen_nombre} ➡️ ${m.destino_nombre}: *${m.moneda} ${m.monto.toFixed(2)}*`
            ),
        ].join('\n');
    }

    if (lower === '/tareas' || lower === 'tareas') {
        const rows = listTasks().filter((t) => t.estado !== 'completada');
        if (!rows.length) return '✅ No tienes tareas pendientes.';
        return [
            '📌 *TAREAS PENDIENTES*',
            ...rows.map((t) => `• #${t.id} *${t.titulo}* — Fecha: ${t.fecha_recordatorio}${t.hora_recordatorio ? ` ${t.hora_recordatorio}` : ''} (${t.estado})`),
        ].join('\n');
    }

    if (lower === '/programados' || lower === 'programados') {
        const rows = listScheduledMovements().filter((s) => s.estado === 'pendiente' || s.estado === 'esperando_confirmacion');
        if (!rows.length) return '⏱️ No hay movimientos programados pendientes.';
        return [
            '⏱️ *MOVIMIENTOS PROGRAMADOS*',
            ...rows.map(
                (s) =>
                    `• #${s.id} *${s.descripcion}* (${s.moneda} ${s.monto.toFixed(2)})\n  ${s.origen_nombre} ➡️ ${s.destino_nombre} | Fecha: ${s.fecha_programada} | Estado: ${s.estado}`
            ),
            '',
            'Usa `/confirmar <id>` o `/cancelar <id>`.',
        ].join('\n');
    }

    // Confirm / Cancel scheduled movements
    const confirmMatch = lower.match(/^\/?confirmar(?:\s+(\d+))?$/);
    if (confirmMatch) {
        let id = confirmMatch[1] ? Number(confirmMatch[1]) : null;
        if (!id) {
            const waiting = db
                .prepare("SELECT * FROM scheduled_movements WHERE estado = 'esperando_confirmacion' ORDER BY id ASC")
                .all() as ScheduledMovement[];
            if (waiting.length === 1) {
                id = waiting[0].id;
            } else if (waiting.length > 1) {
                return `Hay ${waiting.length} movimientos esperando confirmación. Indica el ID: \`/confirmar <id>\` (${waiting.map((w) => `#${w.id}`).join(', ')})`;
            } else {
                return 'No hay movimientos esperando confirmación.';
            }
        }
        try {
            const done = confirmScheduledMovement(id);
            return `✅ Movimiento programado #${done.id} confirmado y ejecutado: *${done.descripcion}* (${done.moneda} ${done.monto.toFixed(2)}).`;
        } catch (err) {
            return `⚠️ ${(err as Error).message}`;
        }
    }

    const cancelMatch = lower.match(/^\/?cancelar(?:\s+(\d+))?$/);
    if (cancelMatch) {
        let id = cancelMatch[1] ? Number(cancelMatch[1]) : null;
        if (!id) {
            const waiting = db
                .prepare("SELECT * FROM scheduled_movements WHERE estado = 'esperando_confirmacion' ORDER BY id ASC")
                .all() as ScheduledMovement[];
            if (waiting.length === 1) {
                id = waiting[0].id;
            } else {
                return 'Indica el ID a cancelar: `/cancelar <id>`';
            }
        }
        try {
            const canceled = cancelScheduledMovement(id);
            return `❌ Movimiento programado #${canceled.id} cancelado.`;
        } catch (err) {
            return `⚠️ ${(err as Error).message}`;
        }
    }

    // Quick reply "si" / "sí" when exactly 1 scheduled movement is awaiting confirmation
    if (lower === 'si' || lower === 'sí') {
        const waiting = db
            .prepare("SELECT * FROM scheduled_movements WHERE estado = 'esperando_confirmacion' ORDER BY id ASC")
            .all() as ScheduledMovement[];
        if (waiting.length === 1) {
            const done = confirmScheduledMovement(waiting[0].id);
            return `✅ Movimiento programado #${done.id} confirmado y ejecutado: *${done.descripcion}* (${done.moneda} ${done.monto.toFixed(2)}).`;
        }
    }

    // /default cuenta <name> or /default tarjeta <name>
    const defaultMatch = clean.match(/^\/default\s+(cuenta|tarjeta)\s+(.+)$/i);
    if (defaultMatch) {
        const kind = defaultMatch[1].toLowerCase();
        const query = defaultMatch[2].trim().toLowerCase();
        if (kind === 'cuenta') {
            const found = listCheckingAccounts().find(
                (a) => a.cuenta.toLowerCase().includes(query) || String(a.id) === query
            );
            if (!found) return `⚠️ No encontré ninguna cuenta que coincida con "${defaultMatch[2]}".`;
            updateCheckingAccount(found.id, { is_default: 1 });
            return `⭐ Cuenta por defecto actualizada a: *${found.cuenta}*`;
        } else {
            const found = listCreditCards().find(
                (c) => c.tarjeta.toLowerCase().includes(query) || String(c.id) === query
            );
            if (!found) return `⚠️ No encontré ninguna tarjeta que coincida con "${defaultMatch[2]}".`;
            updateCreditCard(found.id, { is_default: 1 });
            return `⭐ Tarjeta por defecto actualizada a: *${found.tarjeta}*`;
        }
    }

    if (
        lower === '/limpiar-deudas' ||
        lower === 'limpia deudas ya pagadas' ||
        lower === 'limpiar deudas ya pagadas'
    ) {
        const cleaned = cleanPaidDebts();
        if (!cleaned.length) {
            return '🤝 No hay deudores con abonos para limpiar.';
        }
        return [
            `🧹 *Deudas limpiadas (${cleaned.length}):*`,
            ...cleaned.map(
                (c) =>
                    `• *${c.persona}*: Prestado ${q(c.prestado_antes)} → ${q(c.prestado_nuevo)} | Abonado → Q0.00 | Por cobrar: *${q(c.por_cobrar)}*`
            ),
        ].join('\n');
    }

    return null;
}
