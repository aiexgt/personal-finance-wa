import { db } from '../db/database';
import {
    CheckingAccount,
    CreditCard,
    Investment,
    FixedAsset,
    CertificateGiftcard,
    Debtor,
    CreditVisacuota,
    ScheduledMovement,
    TaskReminder,
} from '../types/finance';
import { executeMovement, recordAdminCuadre } from './kardexService';

function nowStr(): string {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function num(v: unknown, fallback = 0): number {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : fallback;
}

// ==========================================
// 1. CHECKING ACCOUNTS (Cuentas Corrientes)
// ==========================================
export function listCheckingAccounts(): CheckingAccount[] {
    return db.prepare('SELECT * FROM checking_accounts ORDER BY is_default DESC, id ASC').all() as CheckingAccount[];
}

export function getDefaultCheckingAccount(): CheckingAccount | undefined {
    return (db.prepare('SELECT * FROM checking_accounts WHERE is_default = 1 LIMIT 1').get() ||
        db.prepare('SELECT * FROM checking_accounts ORDER BY id ASC LIMIT 1').get()) as CheckingAccount | undefined;
}

export function createCheckingAccount(data: Partial<CheckingAccount>): CheckingAccount {
    const tx = db.transaction(() => {
        if (data.is_default) {
            db.prepare('UPDATE checking_accounts SET is_default = 0').run();
        }
        const info = db.prepare(`
            INSERT INTO checking_accounts (cuenta, categorias, institucion, saldo_gtq, saldo_usd, is_default, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            (data.cuenta || 'Nueva Cuenta').trim(),
            (data.categorias || 'General').trim(),
            (data.institucion || '').trim(),
            num(data.saldo_gtq),
            num(data.saldo_usd),
            data.is_default ? 1 : 0,
            nowStr()
        );
        const created = db.prepare('SELECT * FROM checking_accounts WHERE id = ?').get(info.lastInsertRowid) as CheckingAccount;
        if (created.saldo_gtq !== 0) {
            recordAdminCuadre({
                entityType: 'checking_account',
                entityId: created.id,
                entityName: created.cuenta,
                currency: 'GTQ',
                before: 0,
                after: created.saldo_gtq,
                reason: `Saldo inicial / Cuadre de cuentas en ${created.cuenta}`,
            });
        }
        if (created.saldo_usd !== 0) {
            recordAdminCuadre({
                entityType: 'checking_account',
                entityId: created.id,
                entityName: created.cuenta,
                currency: 'USD',
                before: 0,
                after: created.saldo_usd,
                reason: `Saldo inicial USD / Cuadre de cuentas en ${created.cuenta}`,
            });
        }
        return created;
    });
    return tx();
}

export function updateCheckingAccount(id: number, data: Partial<CheckingAccount>): CheckingAccount {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM checking_accounts WHERE id = ?').get(id) as CheckingAccount | undefined;
        if (!existing) throw new Error('Cuenta no encontrada');

        if (data.is_default) {
            db.prepare('UPDATE checking_accounts SET is_default = 0').run();
        }

        const nextCuenta = data.cuenta !== undefined ? data.cuenta.trim() : existing.cuenta;
        const nextCat = data.categorias !== undefined ? data.categorias.trim() : existing.categorias;
        const nextInst = data.institucion !== undefined ? data.institucion.trim() : existing.institucion;
        const nextGtq = data.saldo_gtq !== undefined ? num(data.saldo_gtq) : existing.saldo_gtq;
        const nextUsd = data.saldo_usd !== undefined ? num(data.saldo_usd) : existing.saldo_usd;
        const nextDef = data.is_default !== undefined ? (data.is_default ? 1 : 0) : existing.is_default;

        db.prepare(`
            UPDATE checking_accounts
            SET cuenta = ?, categorias = ?, institucion = ?, saldo_gtq = ?, saldo_usd = ?, is_default = ?, updated_at = ?
            WHERE id = ?
        `).run(nextCuenta, nextCat, nextInst, nextGtq, nextUsd, nextDef, nowStr(), id);

        if (nextGtq !== existing.saldo_gtq) {
            recordAdminCuadre({
                entityType: 'checking_account',
                entityId: id,
                entityName: nextCuenta,
                currency: 'GTQ',
                before: existing.saldo_gtq,
                after: nextGtq,
            });
        }
        if (nextUsd !== existing.saldo_usd) {
            recordAdminCuadre({
                entityType: 'checking_account',
                entityId: id,
                entityName: nextCuenta,
                currency: 'USD',
                before: existing.saldo_usd,
                after: nextUsd,
            });
        }

        return db.prepare('SELECT * FROM checking_accounts WHERE id = ?').get(id) as CheckingAccount;
    });
    return tx();
}

export function deleteCheckingAccount(id: number): void {
    db.prepare('DELETE FROM checking_accounts WHERE id = ?').run(id);
}

// ==========================================
// 2. CREDIT CARDS (Tarjetas de Crédito)
// ==========================================
export function listCreditCards(): CreditCard[] {
    return db.prepare('SELECT * FROM credit_cards ORDER BY is_default DESC, id ASC').all() as CreditCard[];
}

export function getDefaultCreditCard(): CreditCard | undefined {
    return (db.prepare('SELECT * FROM credit_cards WHERE is_default = 1 LIMIT 1').get() ||
        db.prepare('SELECT * FROM credit_cards ORDER BY id ASC LIMIT 1').get()) as CreditCard | undefined;
}

export function createCreditCard(data: Partial<CreditCard>): CreditCard {
    const tx = db.transaction(() => {
        if (data.is_default) {
            db.prepare('UPDATE credit_cards SET is_default = 0').run();
        }
        const corte = data.fecha_corte !== undefined && data.fecha_corte !== null && String(data.fecha_corte) !== ''
            ? Math.min(31, Math.max(1, Math.trunc(Number(data.fecha_corte))))
            : null;
        const info = db.prepare(`
            INSERT INTO credit_cards (tarjeta, banco, a_favor_gtq, deuda_gtq, a_favor_usd, deuda_usd, fecha_corte, is_default, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            (data.tarjeta || 'Nueva Tarjeta').trim(),
            (data.banco || '').trim(),
            num(data.a_favor_gtq),
            num(data.deuda_gtq),
            num(data.a_favor_usd),
            num(data.deuda_usd),
            corte,
            data.is_default ? 1 : 0,
            nowStr()
        );
        const created = db.prepare('SELECT * FROM credit_cards WHERE id = ?').get(info.lastInsertRowid) as CreditCard;
        const netGtq = num(created.a_favor_gtq - created.deuda_gtq);
        if (netGtq !== 0) {
            recordAdminCuadre({
                entityType: 'credit_card',
                entityId: created.id,
                entityName: created.tarjeta,
                currency: 'GTQ',
                before: 0,
                after: netGtq,
                reason: `Saldo inicial / Cuadre de cuentas en tarjeta ${created.tarjeta}`,
            });
        }
        const netUsd = num(created.a_favor_usd - created.deuda_usd);
        if (netUsd !== 0) {
            recordAdminCuadre({
                entityType: 'credit_card',
                entityId: created.id,
                entityName: created.tarjeta,
                currency: 'USD',
                before: 0,
                after: netUsd,
                reason: `Saldo inicial USD / Cuadre de cuentas en tarjeta ${created.tarjeta}`,
            });
        }
        return created;
    });
    return tx();
}

export function updateCreditCard(id: number, data: Partial<CreditCard>): CreditCard {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM credit_cards WHERE id = ?').get(id) as CreditCard | undefined;
        if (!existing) throw new Error('Tarjeta no encontrada');

        if (data.is_default) {
            db.prepare('UPDATE credit_cards SET is_default = 0').run();
        }

        const nextTarjeta = data.tarjeta !== undefined ? data.tarjeta.trim() : existing.tarjeta;
        const nextBanco = data.banco !== undefined ? data.banco.trim() : existing.banco;
        const nextAFavorGtq = data.a_favor_gtq !== undefined ? num(data.a_favor_gtq) : existing.a_favor_gtq;
        const nextDeudaGtq = data.deuda_gtq !== undefined ? num(data.deuda_gtq) : existing.deuda_gtq;
        const nextAFavorUsd = data.a_favor_usd !== undefined ? num(data.a_favor_usd) : existing.a_favor_usd;
        const nextDeudaUsd = data.deuda_usd !== undefined ? num(data.deuda_usd) : existing.deuda_usd;
        const nextCorte = data.fecha_corte !== undefined
            ? (data.fecha_corte === null || String(data.fecha_corte) === '' ? null : Math.min(31, Math.max(1, Math.trunc(Number(data.fecha_corte)))))
            : existing.fecha_corte;
        const nextDef = data.is_default !== undefined ? (data.is_default ? 1 : 0) : existing.is_default;

        db.prepare(`
            UPDATE credit_cards
            SET tarjeta = ?, banco = ?, a_favor_gtq = ?, deuda_gtq = ?, a_favor_usd = ?, deuda_usd = ?, fecha_corte = ?, is_default = ?, updated_at = ?
            WHERE id = ?
        `).run(nextTarjeta, nextBanco, nextAFavorGtq, nextDeudaGtq, nextAFavorUsd, nextDeudaUsd, nextCorte, nextDef, nowStr(), id);

        const prevNetGtq = num(existing.a_favor_gtq - existing.deuda_gtq);
        const nextNetGtq = num(nextAFavorGtq - nextDeudaGtq);
        if (prevNetGtq !== nextNetGtq) {
            recordAdminCuadre({
                entityType: 'credit_card',
                entityId: id,
                entityName: nextTarjeta,
                currency: 'GTQ',
                before: prevNetGtq,
                after: nextNetGtq,
            });
        }

        const prevNetUsd = num(existing.a_favor_usd - existing.deuda_usd);
        const nextNetUsd = num(nextAFavorUsd - nextDeudaUsd);
        if (prevNetUsd !== nextNetUsd) {
            recordAdminCuadre({
                entityType: 'credit_card',
                entityId: id,
                entityName: nextTarjeta,
                currency: 'USD',
                before: prevNetUsd,
                after: nextNetUsd,
            });
        }

        return db.prepare('SELECT * FROM credit_cards WHERE id = ?').get(id) as CreditCard;
    });
    return tx();
}

export function deleteCreditCard(id: number): void {
    db.prepare('DELETE FROM credit_cards WHERE id = ?').run(id);
}

// ==========================================
// 3. INVESTMENTS (Inversiones y Plazos Fijos)
// ==========================================
export function listInvestments(): Investment[] {
    return db.prepare('SELECT * FROM investments ORDER BY id ASC').all() as Investment[];
}

export function createInvestment(data: Partial<Investment>): Investment {
    const tx = db.transaction(() => {
        const info = db.prepare(`
            INSERT INTO investments (descripcion, institucion, tasa, capital_gtq, capital_usd, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            (data.descripcion || 'Nueva Inversión').trim(),
            (data.institucion || '').trim(),
            num(data.tasa),
            num(data.capital_gtq),
            num(data.capital_usd),
            nowStr()
        );
        const created = db.prepare('SELECT * FROM investments WHERE id = ?').get(info.lastInsertRowid) as Investment;
        if (created.capital_gtq !== 0) {
            recordAdminCuadre({
                entityType: 'investment',
                entityId: created.id,
                entityName: created.descripcion,
                currency: 'GTQ',
                before: 0,
                after: created.capital_gtq,
            });
        }
        if (created.capital_usd !== 0) {
            recordAdminCuadre({
                entityType: 'investment',
                entityId: created.id,
                entityName: created.descripcion,
                currency: 'USD',
                before: 0,
                after: created.capital_usd,
            });
        }
        return created;
    });
    return tx();
}

export function updateInvestment(id: number, data: Partial<Investment>): Investment {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM investments WHERE id = ?').get(id) as Investment | undefined;
        if (!existing) throw new Error('Inversión no encontrada');

        const nextDesc = data.descripcion !== undefined ? data.descripcion.trim() : existing.descripcion;
        const nextInst = data.institucion !== undefined ? data.institucion.trim() : existing.institucion;
        const nextTasa = data.tasa !== undefined ? num(data.tasa) : existing.tasa;
        const nextGtq = data.capital_gtq !== undefined ? num(data.capital_gtq) : existing.capital_gtq;
        const nextUsd = data.capital_usd !== undefined ? num(data.capital_usd) : existing.capital_usd;

        db.prepare(`
            UPDATE investments SET descripcion = ?, institucion = ?, tasa = ?, capital_gtq = ?, capital_usd = ?, updated_at = ?
            WHERE id = ?
        `).run(nextDesc, nextInst, nextTasa, nextGtq, nextUsd, nowStr(), id);

        if (nextGtq !== existing.capital_gtq) {
            recordAdminCuadre({
                entityType: 'investment',
                entityId: id,
                entityName: nextDesc,
                currency: 'GTQ',
                before: existing.capital_gtq,
                after: nextGtq,
            });
        }
        if (nextUsd !== existing.capital_usd) {
            recordAdminCuadre({
                entityType: 'investment',
                entityId: id,
                entityName: nextDesc,
                currency: 'USD',
                before: existing.capital_usd,
                after: nextUsd,
            });
        }
        return db.prepare('SELECT * FROM investments WHERE id = ?').get(id) as Investment;
    });
    return tx();
}

export function deleteInvestment(id: number): void {
    db.prepare('DELETE FROM investments WHERE id = ?').run(id);
}

// ==========================================
// 4. FIXED ASSETS (Activos Fijos)
// ==========================================
export function listFixedAssets(): FixedAsset[] {
    return db.prepare('SELECT * FROM fixed_assets ORDER BY id ASC').all() as FixedAsset[];
}

export function createFixedAsset(data: Partial<FixedAsset>): FixedAsset {
    const tx = db.transaction(() => {
        const info = db.prepare(`
            INSERT INTO fixed_assets (bien_descripcion, categoria, adquisicion_gtq, valor_actual_gtq, updated_at)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            (data.bien_descripcion || 'Nuevo Activo').trim(),
            (data.categoria || 'General').trim(),
            num(data.adquisicion_gtq),
            num(data.valor_actual_gtq),
            nowStr()
        );
        const created = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(info.lastInsertRowid) as FixedAsset;
        if (created.valor_actual_gtq !== 0) {
            recordAdminCuadre({
                entityType: 'fixed_asset',
                entityId: created.id,
                entityName: created.bien_descripcion,
                currency: 'GTQ',
                before: 0,
                after: created.valor_actual_gtq,
            });
        }
        return created;
    });
    return tx();
}

export function updateFixedAsset(id: number, data: Partial<FixedAsset>): FixedAsset {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(id) as FixedAsset | undefined;
        if (!existing) throw new Error('Activo fijo no encontrado');

        const nextDesc = data.bien_descripcion !== undefined ? data.bien_descripcion.trim() : existing.bien_descripcion;
        const nextCat = data.categoria !== undefined ? data.categoria.trim() : existing.categoria;
        const nextAdq = data.adquisicion_gtq !== undefined ? num(data.adquisicion_gtq) : existing.adquisicion_gtq;
        const nextVal = data.valor_actual_gtq !== undefined ? num(data.valor_actual_gtq) : existing.valor_actual_gtq;

        db.prepare(`
            UPDATE fixed_assets SET bien_descripcion = ?, categoria = ?, adquisicion_gtq = ?, valor_actual_gtq = ?, updated_at = ?
            WHERE id = ?
        `).run(nextDesc, nextCat, nextAdq, nextVal, nowStr(), id);

        if (nextVal !== existing.valor_actual_gtq) {
            recordAdminCuadre({
                entityType: 'fixed_asset',
                entityId: id,
                entityName: nextDesc,
                currency: 'GTQ',
                before: existing.valor_actual_gtq,
                after: nextVal,
            });
        }
        return db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(id) as FixedAsset;
    });
    return tx();
}

export function deleteFixedAsset(id: number): void {
    db.prepare('DELETE FROM fixed_assets WHERE id = ?').run(id);
}

// ==========================================
// 5. CERTIFICATES & GIFTCARDS
// ==========================================
export function listCertificates(): CertificateGiftcard[] {
    return db.prepare('SELECT * FROM certificates_giftcards ORDER BY id ASC').all() as CertificateGiftcard[];
}

export function createCertificate(data: Partial<CertificateGiftcard>): CertificateGiftcard {
    const tx = db.transaction(() => {
        const inicial = num(data.inicial_gtq);
        const saldo = data.saldo_actual_gtq !== undefined ? num(data.saldo_actual_gtq) : inicial;
        const info = db.prepare(`
            INSERT INTO certificates_giftcards (comercio, vencimiento, inicial_gtq, saldo_actual_gtq, updated_at)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            (data.comercio || 'Comercio').trim(),
            (data.vencimiento || '').trim(),
            inicial,
            saldo,
            nowStr()
        );
        const created = db.prepare('SELECT * FROM certificates_giftcards WHERE id = ?').get(info.lastInsertRowid) as CertificateGiftcard;
        if (created.saldo_actual_gtq !== 0) {
            recordAdminCuadre({
                entityType: 'certificate',
                entityId: created.id,
                entityName: created.comercio,
                currency: 'GTQ',
                before: 0,
                after: created.saldo_actual_gtq,
            });
        }
        return created;
    });
    return tx();
}

export function updateCertificate(id: number, data: Partial<CertificateGiftcard>): CertificateGiftcard {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM certificates_giftcards WHERE id = ?').get(id) as CertificateGiftcard | undefined;
        if (!existing) throw new Error('Certificado no encontrado');

        const nextCom = data.comercio !== undefined ? data.comercio.trim() : existing.comercio;
        const nextVen = data.vencimiento !== undefined ? data.vencimiento.trim() : existing.vencimiento;
        const nextIni = data.inicial_gtq !== undefined ? num(data.inicial_gtq) : existing.inicial_gtq;
        const nextSal = data.saldo_actual_gtq !== undefined ? num(data.saldo_actual_gtq) : existing.saldo_actual_gtq;

        db.prepare(`
            UPDATE certificates_giftcards SET comercio = ?, vencimiento = ?, inicial_gtq = ?, saldo_actual_gtq = ?, updated_at = ?
            WHERE id = ?
        `).run(nextCom, nextVen, nextIni, nextSal, nowStr(), id);

        if (nextSal !== existing.saldo_actual_gtq) {
            recordAdminCuadre({
                entityType: 'certificate',
                entityId: id,
                entityName: nextCom,
                currency: 'GTQ',
                before: existing.saldo_actual_gtq,
                after: nextSal,
            });
        }
        return db.prepare('SELECT * FROM certificates_giftcards WHERE id = ?').get(id) as CertificateGiftcard;
    });
    return tx();
}

export function deleteCertificate(id: number): void {
    db.prepare('DELETE FROM certificates_giftcards WHERE id = ?').run(id);
}

// ==========================================
// 6. DEBTORS (Deudores)
// ==========================================
export function listDebtors(): Debtor[] {
    return db.prepare('SELECT * FROM debtors ORDER BY id ASC').all() as Debtor[];
}

export function createDebtor(data: Partial<Debtor>): Debtor {
    const tx = db.transaction(() => {
        const prestado = num(data.prestado);
        const abonado = num(data.abonado);
        const porCobrar = data.por_cobrar !== undefined ? num(data.por_cobrar) : num(Math.max(0, prestado - abonado));
        const info = db.prepare(`
            INSERT INTO debtors (persona, prestado, abonado, por_cobrar, updated_at)
            VALUES (?, ?, ?, ?, ?)
        `).run((data.persona || 'Persona').trim(), prestado, abonado, porCobrar, nowStr());
        const created = db.prepare('SELECT * FROM debtors WHERE id = ?').get(info.lastInsertRowid) as Debtor;
        if (created.por_cobrar !== 0) {
            recordAdminCuadre({
                entityType: 'debtor',
                entityId: created.id,
                entityName: created.persona,
                currency: 'GTQ',
                before: 0,
                after: created.por_cobrar,
            });
        }
        return created;
    });
    return tx();
}

export function updateDebtor(id: number, data: Partial<Debtor>): Debtor {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM debtors WHERE id = ?').get(id) as Debtor | undefined;
        if (!existing) throw new Error('Deudor no encontrado');

        const nextPer = data.persona !== undefined ? data.persona.trim() : existing.persona;
        const nextPre = data.prestado !== undefined ? num(data.prestado) : existing.prestado;
        const nextAbo = data.abonado !== undefined ? num(data.abonado) : existing.abonado;
        const nextPor = data.por_cobrar !== undefined
            ? num(data.por_cobrar)
            : num(Math.max(0, nextPre - nextAbo));

        db.prepare(`
            UPDATE debtors SET persona = ?, prestado = ?, abonado = ?, por_cobrar = ?, updated_at = ?
            WHERE id = ?
        `).run(nextPer, nextPre, nextAbo, nextPor, nowStr(), id);

        if (nextPor !== existing.por_cobrar) {
            recordAdminCuadre({
                entityType: 'debtor',
                entityId: id,
                entityName: nextPer,
                currency: 'GTQ',
                before: existing.por_cobrar,
                after: nextPor,
            });
        }
        return db.prepare('SELECT * FROM debtors WHERE id = ?').get(id) as Debtor;
    });
    return tx();
}

export function deleteDebtor(id: number): void {
    db.prepare('DELETE FROM debtors WHERE id = ?').run(id);
}

export function cleanPaidDebts(): Array<{ persona: string; prestado_antes: number; abonado_antes: number; prestado_nuevo: number; por_cobrar: number }> {
    const tx = db.transaction(() => {
        const rows = db.prepare('SELECT * FROM debtors WHERE abonado > 0').all() as Debtor[];
        const updated: Array<{ persona: string; prestado_antes: number; abonado_antes: number; prestado_nuevo: number; por_cobrar: number }> = [];
        const stmt = db.prepare('UPDATE debtors SET prestado = ?, abonado = 0, updated_at = ? WHERE id = ?');
        const now = nowStr();

        for (const row of rows) {
            const nuevoPrestado = num(Math.max(0, row.prestado - row.abonado));
            stmt.run(nuevoPrestado, now, row.id);
            updated.push({
                persona: row.persona,
                prestado_antes: row.prestado,
                abonado_antes: row.abonado,
                prestado_nuevo: nuevoPrestado,
                por_cobrar: row.por_cobrar,
            });
        }
        return updated;
    });
    return tx();
}

// ==========================================
// 7. CREDITS & VISACUOTAS
// ==========================================
export function listCredits(): CreditVisacuota[] {
    return db.prepare('SELECT * FROM credits_visacuotas ORDER BY id ASC').all() as CreditVisacuota[];
}

export function createCredit(data: Partial<CreditVisacuota>): CreditVisacuota {
    const tx = db.transaction(() => {
        const cuotasPagadas = Math.trunc(num(data.cuotas_pagadas));
        const totalCuotas = Math.max(1, Math.trunc(num(data.total_cuotas, 1)));
        const valorCuota = num(data.valor_cuota);
        const totalDeuda = data.total_deuda !== undefined ? num(data.total_deuda) : num(totalCuotas * valorCuota);
        const extra = num(data.extra_o_cuadre);
        const pendiente = data.pendiente !== undefined
            ? num(data.pendiente)
            : num(Math.max(0, totalDeuda - cuotasPagadas * valorCuota + extra));

        const info = db.prepare(`
            INSERT INTO credits_visacuotas (
                descripcion, responsable, cuotas_pagadas, total_cuotas, valor_cuota, total_deuda, extra_o_cuadre, pendiente, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            (data.descripcion || 'Nuevo Crédito').trim(),
            (data.responsable || '').trim(),
            cuotasPagadas,
            totalCuotas,
            valorCuota,
            totalDeuda,
            extra,
            pendiente,
            nowStr()
        );
        const created = db.prepare('SELECT * FROM credits_visacuotas WHERE id = ?').get(info.lastInsertRowid) as CreditVisacuota;
        if (created.pendiente !== 0) {
            recordAdminCuadre({
                entityType: 'credit',
                entityId: created.id,
                entityName: created.descripcion,
                currency: 'GTQ',
                before: 0,
                after: -created.pendiente,
            });
        }
        return created;
    });
    return tx();
}

export function updateCredit(id: number, data: Partial<CreditVisacuota>): CreditVisacuota {
    const tx = db.transaction(() => {
        const existing = db.prepare('SELECT * FROM credits_visacuotas WHERE id = ?').get(id) as CreditVisacuota | undefined;
        if (!existing) throw new Error('Crédito no encontrado');

        const nextDesc = data.descripcion !== undefined ? data.descripcion.trim() : existing.descripcion;
        const nextResp = data.responsable !== undefined ? data.responsable.trim() : existing.responsable;
        const nextPag = data.cuotas_pagadas !== undefined ? Math.trunc(num(data.cuotas_pagadas)) : existing.cuotas_pagadas;
        const nextTotC = data.total_cuotas !== undefined ? Math.max(1, Math.trunc(num(data.total_cuotas))) : existing.total_cuotas;
        const nextValC = data.valor_cuota !== undefined ? num(data.valor_cuota) : existing.valor_cuota;
        const nextTotD = data.total_deuda !== undefined ? num(data.total_deuda) : existing.total_deuda;
        const nextExt = data.extra_o_cuadre !== undefined ? num(data.extra_o_cuadre) : existing.extra_o_cuadre;
        const nextPen = data.pendiente !== undefined ? num(data.pendiente) : existing.pendiente;

        db.prepare(`
            UPDATE credits_visacuotas
            SET descripcion = ?, responsable = ?, cuotas_pagadas = ?, total_cuotas = ?, valor_cuota = ?,
                total_deuda = ?, extra_o_cuadre = ?, pendiente = ?, updated_at = ?
            WHERE id = ?
        `).run(nextDesc, nextResp, nextPag, nextTotC, nextValC, nextTotD, nextExt, nextPen, nowStr(), id);

        if (nextPen !== existing.pendiente) {
            recordAdminCuadre({
                entityType: 'credit',
                entityId: id,
                entityName: nextDesc,
                currency: 'GTQ',
                before: -existing.pendiente,
                after: -nextPen,
            });
        }
        return db.prepare('SELECT * FROM credits_visacuotas WHERE id = ?').get(id) as CreditVisacuota;
    });
    return tx();
}

export function deleteCredit(id: number): void {
    db.prepare('DELETE FROM credits_visacuotas WHERE id = ?').run(id);
}

// ==========================================
// 8. SCHEDULED MOVEMENTS
// ==========================================
export function listScheduledMovements(): ScheduledMovement[] {
    return db.prepare('SELECT * FROM scheduled_movements ORDER BY id DESC').all() as ScheduledMovement[];
}

export function createScheduledMovement(data: Omit<ScheduledMovement, 'id' | 'estado' | 'notified_at' | 'created_at'>): ScheduledMovement {
    const info = db.prepare(`
        INSERT INTO scheduled_movements (
            descripcion, categoria, tipo, origen_tipo, origen_id, origen_nombre,
            destino_tipo, destino_id, destino_nombre, moneda, monto, fecha_programada
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        data.descripcion,
        data.categoria || 'General',
        data.tipo,
        data.origen_tipo,
        data.origen_id,
        data.origen_nombre,
        data.destino_tipo,
        data.destino_id,
        data.destino_nombre,
        data.moneda || 'GTQ',
        num(data.monto),
        data.fecha_programada
    );
    return db.prepare('SELECT * FROM scheduled_movements WHERE id = ?').get(info.lastInsertRowid) as ScheduledMovement;
}

export function confirmScheduledMovement(id: number): ScheduledMovement {
    const tx = db.transaction(() => {
        const sched = db.prepare('SELECT * FROM scheduled_movements WHERE id = ?').get(id) as ScheduledMovement | undefined;
        if (!sched) throw new Error(`Movimiento programado #${id} no encontrado`);
        if (sched.estado === 'ejecutado') throw new Error(`Movimiento programado #${id} ya fue ejecutado`);
        if (sched.estado === 'cancelado') throw new Error(`Movimiento programado #${id} está cancelado`);

        executeMovement({
            tipo: sched.tipo,
            categoria: sched.categoria,
            descripcion: `[Programado #${sched.id}] ${sched.descripcion}`,
            origen_tipo: sched.origen_tipo,
            origen_id: sched.origen_id,
            origen_nombre: sched.origen_nombre,
            destino_tipo: sched.destino_tipo,
            destino_id: sched.destino_id,
            destino_nombre: sched.destino_nombre,
            moneda: sched.moneda,
            monto: sched.monto,
            fuente: 'programado',
        });

        db.prepare("UPDATE scheduled_movements SET estado = 'ejecutado' WHERE id = ?").run(id);
        return db.prepare('SELECT * FROM scheduled_movements WHERE id = ?').get(id) as ScheduledMovement;
    });
    return tx();
}

export function cancelScheduledMovement(id: number): ScheduledMovement {
    const sched = db.prepare('SELECT * FROM scheduled_movements WHERE id = ?').get(id) as ScheduledMovement | undefined;
    if (!sched) throw new Error(`Movimiento programado #${id} no encontrado`);
    db.prepare("UPDATE scheduled_movements SET estado = 'cancelado' WHERE id = ?").run(id);
    return db.prepare('SELECT * FROM scheduled_movements WHERE id = ?').get(id) as ScheduledMovement;
}

export function deleteScheduledMovement(id: number): void {
    db.prepare('DELETE FROM scheduled_movements WHERE id = ?').run(id);
}

// ==========================================
// 9. TASKS / REMINDERS (Tareas pendientes)
// ==========================================
export function listTasks(): TaskReminder[] {
    return db.prepare('SELECT * FROM tasks ORDER BY fecha_recordatorio ASC, id DESC').all() as TaskReminder[];
}

export function createTask(data: { titulo: string; fecha_recordatorio: string; hora_recordatorio?: string | null }): TaskReminder {
    const info = db.prepare(`
        INSERT INTO tasks (titulo, fecha_recordatorio, hora_recordatorio)
        VALUES (?, ?, ?)
    `).run(data.titulo.trim(), data.fecha_recordatorio.trim(), data.hora_recordatorio || null);
    return db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid) as TaskReminder;
}

export function updateTask(id: number, data: Partial<TaskReminder>): TaskReminder {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskReminder | undefined;
    if (!existing) throw new Error('Tarea no encontrada');
    db.prepare(`
        UPDATE tasks SET titulo = ?, fecha_recordatorio = ?, hora_recordatorio = ?, estado = ?
        WHERE id = ?
    `).run(
        data.titulo !== undefined ? data.titulo.trim() : existing.titulo,
        data.fecha_recordatorio !== undefined ? data.fecha_recordatorio.trim() : existing.fecha_recordatorio,
        data.hora_recordatorio !== undefined ? data.hora_recordatorio : existing.hora_recordatorio,
        data.estado !== undefined ? data.estado : existing.estado,
        id
    );
    return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskReminder;
}

export function deleteTask(id: number): void {
    db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
}
