import { db } from '../db/database';
import { FinancialSummary } from '../types/finance';
import { getAllSettings } from './settingsService';
import {
    listCheckingAccounts,
    listCreditCards,
    listInvestments,
    listFixedAssets,
    listCertificates,
    listDebtors,
    listCredits,
} from './financeService';

function round2(n: number): number {
    return Math.round(n * 100) / 100;
}

export function getFinancialSummary(): FinancialSummary {
    const settings = getAllSettings();
    const rate = settings.usd_to_gtq_rate;

    const accounts = listCheckingAccounts();
    const cards = listCreditCards();
    const investments = listInvestments();
    const assets = listFixedAssets();
    const certs = listCertificates();
    const debtors = listDebtors();
    const credits = listCredits();

    const cuentasGtq = round2(accounts.reduce((acc, a) => acc + a.saldo_gtq + a.saldo_usd * rate, 0));
    const tarjetasAFavorGtq = round2(cards.reduce((acc, c) => acc + c.a_favor_gtq + c.a_favor_usd * rate, 0));
    const tarjetasDeudaGtq = round2(cards.reduce((acc, c) => acc + c.deuda_gtq + c.deuda_usd * rate, 0));
    const inversionesGtq = round2(investments.reduce((acc, i) => acc + i.capital_gtq + i.capital_usd * rate, 0));
    const activosFijosGtq = round2(assets.reduce((acc, a) => acc + a.valor_actual_gtq, 0));
    const certificadosGtq = round2(certs.reduce((acc, c) => acc + c.saldo_actual_gtq, 0));
    const deudoresPorCobrarGtq = round2(debtors.reduce((acc, d) => acc + (d.por_cobrar > 0 ? d.por_cobrar : 0), 0));
    const deudoresPorPagarGtq = round2(debtors.reduce((acc, d) => acc + (d.por_cobrar < 0 ? Math.abs(d.por_cobrar) : 0), 0));
    const deudoresNetoGtq = round2(deudoresPorCobrarGtq - deudoresPorPagarGtq);
    const creditosPendienteGtq = round2(credits.reduce((acc, c) => acc + c.pendiente, 0));

    const activosTotales = round2(
        cuentasGtq + tarjetasAFavorGtq + inversionesGtq + activosFijosGtq + certificadosGtq + deudoresPorCobrarGtq
    );
    const pasivosTotales = round2(tarjetasDeudaGtq + creditosPendienteGtq + deudoresPorPagarGtq);
    const patrimonioNeto = round2(activosTotales - pasivosTotales);
    const liquidezInmediata = round2(cuentasGtq + tarjetasAFavorGtq + certificadosGtq);
    const endeudamientoPct = activosTotales > 0 ? round2((pasivosTotales / activosTotales) * 100) : 0;

    // Monthly flow from Kardex (current YYYY-MM, excluding internal transfers & admin cuadres)
    const currentMonth = new Date().toISOString().slice(0, 7);
    const monthRows = db.prepare(`
        SELECT tipo, moneda, monto, origen_tipo, destino_tipo
        FROM kardex_movements
        WHERE substr(fecha, 1, 7) = ?
          AND tipo NOT IN ('cuadre_positivo', 'cuadre_negativo')
    `).all(currentMonth) as Array<{
        tipo: string;
        moneda: string;
        monto: number;
        origen_tipo: string;
        destino_tipo: string;
    }>;

    let ingresosMes = 0;
    let gastosMes = 0;

    for (const row of monthRows) {
        const valGtq = row.moneda === 'USD' ? row.monto * rate : row.monto;
        if (row.origen_tipo === 'external' && row.destino_tipo !== 'external') {
            ingresosMes += valGtq;
        } else if (row.destino_tipo === 'external' && row.origen_tipo !== 'external') {
            gastosMes += valGtq;
        }
    }

    ingresosMes = round2(ingresosMes);
    gastosMes = round2(gastosMes);
    const cuentaPagoTcGtq = round2(
        accounts
            .filter((a) => /pago\s*tc/i.test(a.cuenta) || /pago\s*tc/i.test(a.categorias))
            .reduce((acc, a) => acc + a.saldo_gtq + a.saldo_usd * rate, 0)
    );
    const montoTransferirPagoTc = round2(tarjetasDeudaGtq - deudoresNetoGtq - cuentaPagoTcGtq);
    const saldoPersonalizado = round2(
        cuentasGtq + tarjetasAFavorGtq - tarjetasDeudaGtq + certificadosGtq + deudoresPorCobrarGtq - deudoresPorPagarGtq
    );

    return {
        usd_to_gtq_rate: rate,
        patrimonio_neto_gtq: patrimonioNeto,
        activos_totales_gtq: activosTotales,
        pasivos_totales_gtq: pasivosTotales,
        liquidez_inmediata_gtq: liquidezInmediata,
        endeudamiento_pct: endeudamientoPct,
        flujo_mes_ingresos_gtq: ingresosMes,
        flujo_mes_gastos_gtq: gastosMes,
        flujo_mes_neto_gtq: round2(ingresosMes - gastosMes),
        monto_transferir_pago_tc_gtq: montoTransferirPagoTc,
        saldo_personalizado_gtq: saldoPersonalizado,
        desglose: {
            cuentas_corrientes_gtq: cuentasGtq,
            tarjetas_a_favor_gtq: tarjetasAFavorGtq,
            inversiones_gtq: inversionesGtq,
            activos_fijos_gtq: activosFijosGtq,
            certificados_gtq: certificadosGtq,
            deudores_por_cobrar_gtq: deudoresPorCobrarGtq,
            deudores_por_pagar_gtq: deudoresPorPagarGtq,
            tarjetas_deuda_gtq: tarjetasDeudaGtq,
            creditos_pendiente_gtq: creditosPendienteGtq,
            cuenta_pago_tc_gtq: cuentaPagoTcGtq,
        },
    };
}
