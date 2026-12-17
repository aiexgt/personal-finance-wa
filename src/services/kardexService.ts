import { db } from '../db/database';
import { Currency, EntityType, KardexMovement } from '../types/finance';
import { getAllSettings } from './settingsService';

export interface MovementInput {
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
    fuente: 'whatsapp' | 'admin' | 'cron' | 'programado';
}

function round2(n: number): number {
    return Math.round(n * 100) / 100;
}

function applyDeltaToEntity(
    entityType: EntityType,
    entityId: number | null,
    currency: Currency,
    delta: number,
    isIncomingToTarget: boolean
): { before: number | null; after: number | null; resolvedName?: string } {
    if (entityType === 'external' || entityId === null) {
        return { before: null, after: null };
    }

    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

    switch (entityType) {
        case 'checking_account': {
            const row = db.prepare('SELECT cuenta, saldo_gtq, saldo_usd FROM checking_accounts WHERE id = ?').get(entityId) as
                | { cuenta: string; saldo_gtq: number; saldo_usd: number }
                | undefined;
            if (!row) throw new Error(`Cuenta corriente #${entityId} no encontrada`);
            const col = currency === 'USD' ? 'saldo_usd' : 'saldo_gtq';
            const before = currency === 'USD' ? row.saldo_usd : row.saldo_gtq;
            const after = round2(before + delta);
            db.prepare(`UPDATE checking_accounts SET ${col} = ?, updated_at = ? WHERE id = ?`).run(after, now, entityId);
            return { before, after, resolvedName: row.cuenta };
        }

        case 'credit_card': {
            const row = db.prepare('SELECT tarjeta, a_favor_gtq, deuda_gtq, a_favor_usd, deuda_usd FROM credit_cards WHERE id = ?').get(entityId) as
                | { tarjeta: string; a_favor_gtq: number; deuda_gtq: number; a_favor_usd: number; deuda_usd: number }
                | undefined;
            if (!row) throw new Error(`Tarjeta #${entityId} no encontrada`);

            const aFavorCol = currency === 'USD' ? 'a_favor_usd' : 'a_favor_gtq';
            const deudaCol = currency === 'USD' ? 'deuda_usd' : 'deuda_gtq';
            let aFavor = currency === 'USD' ? row.a_favor_usd : row.a_favor_gtq;
            let deuda = currency === 'USD' ? row.deuda_usd : row.deuda_gtq;

            // Net position = aFavor - deuda (positive = in favor, negative = debt)
            const before = round2(aFavor - deuda);
            const afterNet = round2(before + delta);

            if (afterNet >= 0) {
                aFavor = afterNet;
                deuda = 0;
            } else {
                aFavor = 0;
                deuda = round2(Math.abs(afterNet));
            }

            db.prepare(`UPDATE credit_cards SET ${aFavorCol} = ?, ${deudaCol} = ?, updated_at = ? WHERE id = ?`)
                .run(aFavor, deuda, now, entityId);
            return { before, after: afterNet, resolvedName: row.tarjeta };
        }

        case 'investment': {
            const row = db.prepare('SELECT descripcion, capital_gtq, capital_usd FROM investments WHERE id = ?').get(entityId) as
                | { descripcion: string; capital_gtq: number; capital_usd: number }
                | undefined;
            if (!row) throw new Error(`Inversión #${entityId} no encontrada`);
            const col = currency === 'USD' ? 'capital_usd' : 'capital_gtq';
            const before = currency === 'USD' ? row.capital_usd : row.capital_gtq;
            const after = round2(before + delta);
            db.prepare(`UPDATE investments SET ${col} = ?, updated_at = ? WHERE id = ?`).run(after, now, entityId);
            return { before, after, resolvedName: row.descripcion };
        }

        case 'fixed_asset': {
            const row = db.prepare('SELECT bien_descripcion, valor_actual_gtq FROM fixed_assets WHERE id = ?').get(entityId) as
                | { bien_descripcion: string; valor_actual_gtq: number }
                | undefined;
            if (!row) throw new Error(`Activo fijo #${entityId} no encontrado`);
            const before = row.valor_actual_gtq;
            const after = round2(before + delta);
            db.prepare('UPDATE fixed_assets SET valor_actual_gtq = ?, updated_at = ? WHERE id = ?').run(after, now, entityId);
            return { before, after, resolvedName: row.bien_descripcion };
        }

        case 'certificate': {
            const row = db.prepare('SELECT comercio, saldo_actual_gtq FROM certificates_giftcards WHERE id = ?').get(entityId) as
                | { comercio: string; saldo_actual_gtq: number }
                | undefined;
            if (!row) throw new Error(`Certificado/Giftcard #${entityId} no encontrado`);
            const before = row.saldo_actual_gtq;
            const after = round2(before + delta);
            db.prepare('UPDATE certificates_giftcards SET saldo_actual_gtq = ?, updated_at = ? WHERE id = ?').run(after, now, entityId);
            return { before, after, resolvedName: row.comercio };
        }

        case 'debtor': {
            const row = db.prepare('SELECT persona, prestado, abonado, por_cobrar FROM debtors WHERE id = ?').get(entityId) as
                | { persona: string; prestado: number; abonado: number; por_cobrar: number }
                | undefined;
            if (!row) throw new Error(`Deudor #${entityId} no encontrado`);
            const before = row.por_cobrar;
            let prestado = row.prestado;
            let abonado = row.abonado;
            if (isIncomingToTarget && delta > 0) {
                // Lending more money to debtor
                prestado = round2(prestado + delta);
            } else if (!isIncomingToTarget && delta < 0) {
                // Debtor pays back
                abonado = round2(abonado + Math.abs(delta));
            }
            const after = round2(Math.max(0, prestado - abonado));
            db.prepare('UPDATE debtors SET prestado = ?, abonado = ?, por_cobrar = ?, updated_at = ? WHERE id = ?')
                .run(prestado, abonado, after, now, entityId);
            return { before, after, resolvedName: row.persona };
        }

        case 'credit': {
            const row = db.prepare('SELECT descripcion, cuotas_pagadas, total_cuotas, pendiente FROM credits_visacuotas WHERE id = ?').get(entityId) as
                | { descripcion: string; cuotas_pagadas: number; total_cuotas: number; pendiente: number }
                | undefined;
            if (!row) throw new Error(`Crédito/Visacuota #${entityId} no encontrado`);
            const before = row.pendiente;
            let cuotasPagadas = row.cuotas_pagadas;
            let after = before;
            if (isIncomingToTarget && delta > 0) {
                // Paying down credit/visacuota
                after = round2(Math.max(0, before - delta));
                if (cuotasPagadas < row.total_cuotas) {
                    cuotasPagadas += 1;
                }
            } else {
                after = round2(Math.max(0, before - delta));
            }
            db.prepare('UPDATE credits_visacuotas SET cuotas_pagadas = ?, pendiente = ?, updated_at = ? WHERE id = ?')
                .run(cuotasPagadas, after, now, entityId);
            return { before, after, resolvedName: row.descripcion };
        }
    }
}

export function executeMovement(input: MovementInput): KardexMovement {
    const monto = round2(Math.abs(input.monto));
    if (monto <= 0) {
        throw new Error('El monto debe ser mayor a 0');
    }

    const destCurrency: Currency = input.moneda_destino || input.moneda;
    let destMonto = monto;
    if (input.monto_destino !== undefined && input.monto_destino !== null && Number(input.monto_destino) > 0) {
        destMonto = round2(Math.abs(Number(input.monto_destino)));
    } else if (destCurrency !== input.moneda) {
        const rate = getAllSettings().usd_to_gtq_rate;
        destMonto = destCurrency === 'USD' ? round2(monto / rate) : round2(monto * rate);
    }

    const isCrossCurrency = destCurrency !== input.moneda || destMonto !== monto;

    const tx = db.transaction(() => {
        const origenRes = applyDeltaToEntity(input.origen_tipo, input.origen_id, input.moneda, -monto, false);
        const destinoRes = applyDeltaToEntity(input.destino_tipo, input.destino_id, destCurrency, +destMonto, true);

        const origenNombre = origenRes.resolvedName || input.origen_nombre || 'Externo';
        const destinoNombre = destinoRes.resolvedName || input.destino_nombre || 'Externo';

        const stmt = db.prepare(`
            INSERT INTO kardex_movements (
                tipo, categoria, descripcion,
                origen_tipo, origen_id, origen_nombre,
                destino_tipo, destino_id, destino_nombre,
                moneda, monto, moneda_destino, monto_destino,
                saldo_origen_anterior, saldo_origen_nuevo,
                saldo_destino_anterior, saldo_destino_nuevo,
                fuente
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const info = stmt.run(
            input.tipo,
            input.categoria || 'General',
            input.descripcion,
            input.origen_tipo,
            input.origen_id,
            origenNombre,
            input.destino_tipo,
            input.destino_id,
            destinoNombre,
            input.moneda,
            monto,
            isCrossCurrency ? destCurrency : null,
            isCrossCurrency ? destMonto : null,
            origenRes.before,
            origenRes.after,
            destinoRes.before,
            destinoRes.after,
            input.fuente
        );

        return db.prepare('SELECT * FROM kardex_movements WHERE id = ?').get(info.lastInsertRowid) as KardexMovement;
    });

    return tx();
}

export function recordAdminCuadre(params: {
    entityType: EntityType;
    entityId: number;
    entityName: string;
    currency: Currency;
    before: number;
    after: number;
    reason?: string;
}): void {
    const delta = round2(params.after - params.before);
    if (delta === 0) return;

    const isPositive = delta > 0;
    const tipo = isPositive ? 'cuadre_positivo' : 'cuadre_negativo';
    const monto = round2(Math.abs(delta));
    const desc = params.reason || `Cuadre de cuentas (${isPositive ? '+' : '-'}${monto} ${params.currency}) en ${params.entityName}`;

    db.prepare(`
        INSERT INTO kardex_movements (
            tipo, categoria, descripcion,
            origen_tipo, origen_id, origen_nombre,
            destino_tipo, destino_id, destino_nombre,
            moneda, monto,
            saldo_origen_anterior, saldo_origen_nuevo,
            saldo_destino_anterior, saldo_destino_nuevo,
            fuente
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        tipo,
        'Cuadre de cuentas',
        desc,
        isPositive ? 'external' : params.entityType,
        isPositive ? null : params.entityId,
        isPositive ? 'Cuadre de cuentas (Admin)' : params.entityName,
        isPositive ? params.entityType : 'external',
        isPositive ? params.entityId : null,
        isPositive ? params.entityName : 'Cuadre de cuentas (Admin)',
        params.currency,
        monto,
        isPositive ? null : params.before,
        isPositive ? null : params.after,
        isPositive ? params.before : null,
        isPositive ? params.after : null,
        'admin'
    );
}

export function listKardex(limit = 100, offset = 0, search = ''): { items: KardexMovement[]; total: number } {
    const term = search.trim();
    if (term) {
        const like = `%${term}%`;
        const items = db.prepare(`
            SELECT * FROM kardex_movements
            WHERE descripcion LIKE ? OR categoria LIKE ? OR origen_nombre LIKE ? OR destino_nombre LIKE ? OR tipo LIKE ?
            ORDER BY id DESC LIMIT ? OFFSET ?
        `).all(like, like, like, like, like, limit, offset) as KardexMovement[];
        const countRow = db.prepare(`
            SELECT COUNT(*) as total FROM kardex_movements
            WHERE descripcion LIKE ? OR categoria LIKE ? OR origen_nombre LIKE ? OR destino_nombre LIKE ? OR tipo LIKE ?
        `).get(like, like, like, like, like) as { total: number };
        return { items, total: countRow.total };
    }

    const items = db.prepare('SELECT * FROM kardex_movements ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset) as KardexMovement[];
    const countRow = db.prepare('SELECT COUNT(*) as total FROM kardex_movements').get() as { total: number };
    return { items, total: countRow.total };
}

export function deleteKardexMovement(id: number): void {
    const tx = db.transaction(() => {
        const mov = db.prepare('SELECT * FROM kardex_movements WHERE id = ?').get(id) as KardexMovement | undefined;
        if (!mov) throw new Error(`Movimiento #${id} no encontrado`);

        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

        // Revert origin (money had left origin, so put it back)
        if (mov.origen_tipo !== 'external' && mov.origen_id !== null) {
            try {
                if (mov.origen_tipo === 'debtor') {
                    const d = db.prepare('SELECT prestado, abonado FROM debtors WHERE id = ?').get(mov.origen_id) as
                        | { prestado: number; abonado: number }
                        | undefined;
                    if (d) {
                        const abonado = round2(Math.max(0, d.abonado - mov.monto));
                        const porCobrar = round2(Math.max(0, d.prestado - abonado));
                        db.prepare('UPDATE debtors SET abonado = ?, por_cobrar = ?, updated_at = ? WHERE id = ?')
                            .run(abonado, porCobrar, now, mov.origen_id);
                    }
                } else {
                    applyDeltaToEntity(mov.origen_tipo, mov.origen_id, mov.moneda, +mov.monto, false);
                }
            } catch {
                // Ignore if entity no longer exists
            }
        }

        // Revert destination (money had entered destination, so remove it)
        const destCurrency: Currency = mov.moneda_destino || mov.moneda;
        const destMonto = mov.monto_destino ?? mov.monto;
        if (mov.destino_tipo !== 'external' && mov.destino_id !== null) {
            try {
                if (mov.destino_tipo === 'debtor') {
                    const d = db.prepare('SELECT prestado, abonado FROM debtors WHERE id = ?').get(mov.destino_id) as
                        | { prestado: number; abonado: number }
                        | undefined;
                    if (d) {
                        const prestado = round2(Math.max(0, d.prestado - destMonto));
                        const porCobrar = round2(Math.max(0, prestado - d.abonado));
                        db.prepare('UPDATE debtors SET prestado = ?, por_cobrar = ?, updated_at = ? WHERE id = ?')
                            .run(prestado, porCobrar, now, mov.destino_id);
                    }
                } else if (mov.destino_tipo === 'credit') {
                    const c = db.prepare('SELECT cuotas_pagadas, pendiente FROM credits_visacuotas WHERE id = ?').get(mov.destino_id) as
                        | { cuotas_pagadas: number; pendiente: number }
                        | undefined;
                    if (c) {
                        const cuotasPagadas = Math.max(0, c.cuotas_pagadas - 1);
                        const pendiente = round2(c.pendiente + destMonto);
                        db.prepare('UPDATE credits_visacuotas SET cuotas_pagadas = ?, pendiente = ?, updated_at = ? WHERE id = ?')
                            .run(cuotasPagadas, pendiente, now, mov.destino_id);
                    }
                } else {
                    applyDeltaToEntity(mov.destino_tipo, mov.destino_id, destCurrency, -destMonto, false);
                }
            } catch {
                // Ignore if entity no longer exists
            }
        }

        db.prepare('DELETE FROM kardex_movements WHERE id = ?').run(id);
    });

    tx();
}
