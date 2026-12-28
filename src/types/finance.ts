export type Currency = 'GTQ' | 'USD';

export type EntityType =
    | 'checking_account'
    | 'credit_card'
    | 'investment'
    | 'fixed_asset'
    | 'certificate'
    | 'debtor'
    | 'credit'
    | 'external';

export interface CheckingAccount {
    id: number;
    cuenta: string;
    categorias: string;
    institucion: string;
    saldo_gtq: number;
    saldo_usd: number;
    is_default: number;
    updated_at: string;
}

export interface CreditCard {
    id: number;
    tarjeta: string;
    banco: string;
    a_favor_gtq: number;
    deuda_gtq: number;
    a_favor_usd: number;
    deuda_usd: number;
    fecha_corte: number | null;
    is_default: number;
    updated_at: string;
}

export interface Investment {
    id: number;
    descripcion: string;
    institucion: string;
    tasa: number;
    capital_gtq: number;
    capital_usd: number;
    updated_at: string;
}

export interface FixedAsset {
    id: number;
    bien_descripcion: string;
    categoria: string;
    adquisicion_gtq: number;
    valor_actual_gtq: number;
    updated_at: string;
}

export interface CertificateGiftcard {
    id: number;
    comercio: string;
    vencimiento: string;
    inicial_gtq: number;
    saldo_actual_gtq: number;
    updated_at: string;
}

export interface Debtor {
    id: number;
    persona: string;
    prestado: number;
    abonado: number;
    por_cobrar: number;
    updated_at: string;
}

export interface CreditVisacuota {
    id: number;
    descripcion: string;
    responsable: string;
    cuotas_pagadas: number;
    total_cuotas: number;
    valor_cuota: number;
    total_deuda: number;
    extra_o_cuadre: number;
    pendiente: number;
    updated_at: string;
}

export interface KardexMovement {
    id: number;
    fecha: string;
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
    saldo_origen_anterior: number | null;
    saldo_origen_nuevo: number | null;
    saldo_destino_anterior: number | null;
    saldo_destino_nuevo: number | null;
    fuente: 'whatsapp' | 'admin' | 'cron' | 'programado';
}

export interface ScheduledMovement {
    id: number;
    descripcion: string;
    categoria: string;
    tipo: string;
    origen_tipo: EntityType;
    origen_id: number | null;
    origen_nombre: string;
    destino_tipo: EntityType;
    destino_id: number | null;
    destino_nombre: string;
    moneda: Currency;
    monto: number;
    fecha_programada: string;
    estado: 'pendiente' | 'esperando_confirmacion' | 'ejecutado' | 'cancelado';
    notified_at: string | null;
    created_at: string;
}

export interface TaskReminder {
    id: number;
    titulo: string;
    fecha_recordatorio: string;
    hora_recordatorio: string | null;
    estado: 'pendiente' | 'notificada' | 'completada';
    created_at: string;
}

export interface FinancialSummary {
    usd_to_gtq_rate: number;
    patrimonio_neto_gtq: number;
    activos_totales_gtq: number;
    pasivos_totales_gtq: number;
    liquidez_inmediata_gtq: number;
    endeudamiento_pct: number;
    flujo_mes_ingresos_gtq: number;
    flujo_mes_gastos_gtq: number;
    flujo_mes_neto_gtq: number;
    monto_transferir_pago_tc_gtq: number;
    saldo_personalizado_gtq: number;
    desglose: {
        cuentas_corrientes_gtq: number;
        tarjetas_a_favor_gtq: number;
        inversiones_gtq: number;
        activos_fijos_gtq: number;
        certificados_gtq: number;
        deudores_por_cobrar_gtq: number;
        deudores_por_pagar_gtq: number;
        tarjetas_deuda_gtq: number;
        creditos_pendiente_gtq: number;
        cuenta_pago_tc_gtq: number;
    };
}
