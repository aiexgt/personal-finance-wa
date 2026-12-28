const state = {
    tab: 'resumen',
    kardexSearch: '',
    modalSubmit: null,
    usdRate: 7.75,
    regMode: 'gasto',
};

const TAB_TITLES = {
    resumen: 'Resumen de Cuentas',
    registrar: 'Registrar Movimiento',
    cuentas: 'Cuentas Corrientes',
    tarjetas: 'Tarjetas de Crédito',
    inversiones: 'Inversiones y Plazos Fijos',
    activos: 'Activos Fijos',
    certificados: 'Certificados y Giftcards',
    deudores: 'Deudores',
    creditos: 'Créditos y Visacuotas',
    kardex: 'Kardex de Movimientos',
    programados: 'Movimientos Programados',
    tareas: 'Tareas y Recordatorios',
    config: 'Configuración, Crons y WhatsApp',
};

function fmtQ(n) {
    return 'Q' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtUsd(n) {
    return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderMiniSummary(items) {
    return `<div class="kpi-grid compact">${items.map((item) => `
        <div class="kpi-card">
            <div class="kpi-label">${esc(item.label)}</div>
            <div class="kpi-value ${item.cls || ''}">${esc(item.value)}</div>
            ${item.sub ? `<div class="kpi-sub">${esc(item.sub)}</div>` : ''}
        </div>
    `).join('')}</div>`;
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = (type === 'success' ? '✓ ' : '⚠ ') + message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

async function api(url, options = {}) {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options,
    });
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
        showLogin();
        throw new Error('Sesión expirada');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || `Error ${res.status}`);
    }
    return data;
}

function showLogin() {
    document.getElementById('login-view').classList.remove('hidden');
    document.getElementById('app-view').classList.add('hidden');
}

async function showApp() {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    try {
        const s = await api('/api/settings');
        if (s?.usd_to_gtq_rate) state.usdRate = Number(s.usd_to_gtq_rate);
    } catch {
        // ignore
    }
    refreshWhatsAppPill();
    renderTab();
}

async function refreshWhatsAppPill() {
    try {
        const wa = await api('/api/whatsapp/status');
        const pill = document.getElementById('wa-pill');
        const labels = {
            connected: 'WhatsApp: Conectado',
            qr: 'WhatsApp: Esperando QR',
            connecting: 'WhatsApp: Conectando...',
            disconnected: 'WhatsApp: Desconectado',
        };
        pill.textContent = labels[wa.state] || wa.state;
    } catch {
        // ignore
    }
}

// Modal helpers
function openModal(title, fieldsHtml, onSubmit) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-fields').innerHTML = fieldsHtml;
    state.modalSubmit = onSubmit;
    document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
    document.getElementById('modal-backdrop').classList.add('hidden');
    state.modalSubmit = null;
}

document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-cancel').addEventListener('click', closeModal);
document.getElementById('modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.modalSubmit) return;
    const formData = new FormData(e.target);
    const payload = {};
    for (const [k, v] of formData.entries()) {
        payload[k] = v;
    }
    // Checkboxes
    e.target.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        payload[cb.name] = cb.checked ? 1 : 0;
    });
    try {
        await state.modalSubmit(payload);
        closeModal();
        showToast('Guardado correctamente');
        renderTab();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

function field(name, label, value = '', type = 'text', extra = '') {
    return `<div class="form-group">
        <label>${esc(label)}</label>
        <input name="${esc(name)}" type="${type}" value="${esc(value)}" ${extra} />
    </div>`;
}

function checkboxField(name, label, checked = false) {
    return `<label class="checkbox-row">
        <input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''} />
        <span>${esc(label)}</span>
    </label>`;
}

function applyResponsiveTables(container) {
    container.querySelectorAll('table').forEach((table) => {
        const headers = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
        if (!headers.length) return;
        table.classList.add('table-responsive');
        table.querySelectorAll('tbody tr').forEach((tr) => {
            const cells = tr.querySelectorAll('td');
            if (cells.length === 1 && cells[0].hasAttribute('colspan')) return;
            cells.forEach((td, idx) => {
                if (headers[idx] && !td.classList.contains('actions-cell')) {
                    td.setAttribute('data-label', headers[idx]);
                }
            });
        });
    });
}

// ==========================================
// TAB RENDERERS
// ==========================================
async function renderTab() {
    document.getElementById('page-title').textContent = TAB_TITLES[state.tab] || '';
    const actions = document.getElementById('topbar-actions');
    const content = document.getElementById('tab-content');
    actions.innerHTML = '';

    try {
        switch (state.tab) {
            case 'resumen':
                await renderResumen(content, actions);
                break;
            case 'registrar':
                await renderRegistrar(content, actions);
                break;
            case 'cuentas':
                await renderCuentas(content, actions);
                break;
            case 'tarjetas':
                await renderTarjetas(content, actions);
                break;
            case 'inversiones':
                await renderInversiones(content, actions);
                break;
            case 'activos':
                await renderActivos(content, actions);
                break;
            case 'certificados':
                await renderCertificados(content, actions);
                break;
            case 'deudores':
                await renderDeudores(content, actions);
                break;
            case 'creditos':
                await renderCreditos(content, actions);
                break;
            case 'kardex':
                await renderKardex(content, actions);
                break;
            case 'programados':
                await renderProgramados(content, actions);
                break;
            case 'tareas':
                await renderTareas(content, actions);
                break;
            case 'config':
                await renderConfig(content, actions);
                break;
        }
        applyResponsiveTables(content);
    } catch (err) {
        content.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
}

async function renderResumen(content, actions) {
    const s = await api('/api/summary');
    state.usdRate = s.usd_to_gtq_rate;
    actions.innerHTML = `<span class="badge badge-primary">Tipo de cambio: Q${s.usd_to_gtq_rate.toFixed(2)} / $1</span>`;
    content.innerHTML = `
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-label">Patrimonio Neto</div>
                <div class="kpi-value ${s.patrimonio_neto_gtq >= 0 ? 'text-success' : 'text-danger'}">${fmtQ(s.patrimonio_neto_gtq)}</div>
                <div class="kpi-sub">Activos menos Pasivos</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Activos Totales</div>
                <div class="kpi-value">${fmtQ(s.activos_totales_gtq)}</div>
                <div class="kpi-sub">Cuentas + Inv + Activos + Deudores</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Pasivos Totales</div>
                <div class="kpi-value text-danger">${fmtQ(s.pasivos_totales_gtq)}</div>
                <div class="kpi-sub">Tarjetas + Créditos / Visacuotas</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Liquidez Inmediata</div>
                <div class="kpi-value">${fmtQ(s.liquidez_inmediata_gtq)}</div>
                <div class="kpi-sub">Cuentas + A favor TC + Giftcards</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Endeudamiento</div>
                <div class="kpi-value">${s.endeudamiento_pct.toFixed(2)}%</div>
                <div class="kpi-sub">Pasivos / Activos</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Flujo del Mes</div>
                <div class="kpi-value ${s.flujo_mes_neto_gtq >= 0 ? 'text-success' : 'text-danger'}">${fmtQ(s.flujo_mes_neto_gtq)}</div>
                <div class="kpi-sub">Ingresos ${fmtQ(s.flujo_mes_ingresos_gtq)} | Gastos ${fmtQ(s.flujo_mes_gastos_gtq)}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Transferir a Pago TC</div>
                <div class="kpi-value ${s.monto_transferir_pago_tc_gtq > 0 ? 'text-danger' : 'text-success'}">${fmtQ(s.monto_transferir_pago_tc_gtq)}</div>
                <div class="kpi-sub">Deuda TC (${fmtQ(s.desglose.tarjetas_deuda_gtq)}) - Deudores (${fmtQ(s.desglose.deudores_por_cobrar_gtq)}) - Pago TC (${fmtQ(s.desglose.cuenta_pago_tc_gtq)})</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-label">Saldo Personalizado</div>
                <div class="kpi-value ${s.saldo_personalizado_gtq >= 0 ? 'text-success' : 'text-danger'}">${fmtQ(s.saldo_personalizado_gtq)}</div>
                <div class="kpi-sub">Cuentas - Tarjetas + Giftcards + Por Cobrar - Por Pagar</div>
            </div>
        </div>

        <div class="panel">
            <div class="panel-header"><h3>Desglose Patrimonial (en GTQ)</h3></div>
            <div class="table-wrap">
                <table>
                    <thead><tr><th>Rubro</th><th>Tipo</th><th>Monto Equivalente GTQ</th></tr></thead>
                    <tbody>
                        <tr><td>Cuentas Corrientes</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.cuentas_corrientes_gtq)}</td></tr>
                        <tr><td>Tarjetas (Saldo a favor)</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.tarjetas_a_favor_gtq)}</td></tr>
                        <tr><td>Inversiones y Plazos Fijos</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.inversiones_gtq)}</td></tr>
                        <tr><td>Activos Fijos</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.activos_fijos_gtq)}</td></tr>
                        <tr><td>Certificados y Giftcards</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.certificados_gtq)}</td></tr>
                        <tr><td>Deudores por Cobrar (Me deben)</td><td><span class="badge badge-success">Activo</span></td><td>${fmtQ(s.desglose.deudores_por_cobrar_gtq)}</td></tr>
                        <tr><td>Personas por Pagar (Les debo)</td><td><span class="badge badge-danger">Pasivo</span></td><td>${fmtQ(s.desglose.deudores_por_pagar_gtq)}</td></tr>
                        <tr><td>Tarjetas de Crédito (Deuda)</td><td><span class="badge badge-danger">Pasivo</span></td><td>${fmtQ(s.desglose.tarjetas_deuda_gtq)}</td></tr>
                        <tr><td>Créditos y Visacuotas (Pendiente)</td><td><span class="badge badge-danger">Pasivo</span></td><td>${fmtQ(s.desglose.creditos_pendiente_gtq)}</td></tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

async function renderRegistrar(content) {
    const [accounts, cards, certs, investments, credits, debtors, kardex] = await Promise.all([
        api('/api/checking-accounts'),
        api('/api/credit-cards'),
        api('/api/certificates'),
        api('/api/investments'),
        api('/api/credits'),
        api('/api/debtors'),
        api('/api/kardex?limit=5'),
    ]);

    const cardOpts = cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}" ${c.is_default ? 'selected' : ''}>💳 ${esc(c.tarjeta)} (Deuda ${fmtQ(c.deuda_gtq)})</option>`).join('');
    const accOpts = accounts.map((a) => `<option value="checking_account:${a.id}:${esc(a.cuenta)}" ${a.is_default ? 'selected' : ''}>🏦 ${esc(a.cuenta)} (${fmtQ(a.saldo_gtq)})</option>`).join('');
    const accOptsNoDefault = accounts.map((a) => `<option value="checking_account:${a.id}:${esc(a.cuenta)}">🏦 ${esc(a.cuenta)} (${fmtQ(a.saldo_gtq)})</option>`).join('');
    const certOpts = certs.map((c) => `<option value="certificate:${c.id}:${esc(c.comercio)}">🎟️ ${esc(c.comercio)} (${fmtQ(c.saldo_actual_gtq)})</option>`).join('');
    const invOpts = investments.map((i) => `<option value="investment:${i.id}:${esc(i.descripcion)}">📈 ${esc(i.descripcion)}</option>`).join('');
    const credOpts = credits.map((c) => `<option value="credit:${c.id}:${esc(c.descripcion)}">📄 ${esc(c.descripcion)} (Pend. ${fmtQ(c.pendiente)})</option>`).join('');
    const debtOpts = debtors.map((d) => `<option value="debtor:${d.id}:${esc(d.persona)}">🤝 ${esc(d.persona)} (Por cobrar ${fmtQ(d.por_cobrar)})</option>`).join('');

    const mode = state.regMode;
    let flowFields = '';

    if (mode === 'gasto') {
        flowFields = `
            <div class="form-grid-2">
                <div class="form-group">
                    <label>De dónde sale (Tarjeta / Cuenta / Giftcard)</label>
                    <select name="origen" required>
                        ${cardOpts}
                        ${accOptsNoDefault}
                        ${certOpts}
                    </select>
                </div>
                <div class="form-group">
                    <label>Comercio / Destino</label>
                    <input name="destino_externo" type="text" placeholder="Ej. Supermercado, Gasolina..." value="Externo" required />
                </div>
            </div>
        `;
    } else if (mode === 'ingreso') {
        flowFields = `
            <div class="form-grid-2">
                <div class="form-group">
                    <label>Fuente del Ingreso</label>
                    <input name="origen_externo" type="text" placeholder="Ej. Salario, Venta, Reembolso..." value="Ingreso Externo" required />
                </div>
                <div class="form-group">
                    <label>A dónde entra (Cuenta / Tarjeta)</label>
                    <select name="destino" required>
                        ${accOpts}
                        ${cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}">💳 ${esc(c.tarjeta)}</option>`).join('')}
                        ${invOpts}
                        ${certOpts}
                    </select>
                </div>
            </div>
        `;
    } else {
        flowFields = `
            <div class="form-grid-2">
                <div class="form-group">
                    <label>Origen (De dónde sale)</label>
                    <select name="origen" required>
                        ${accOpts}
                        ${cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}">💳 ${esc(c.tarjeta)}</option>`).join('')}
                        ${debtOpts}
                    </select>
                </div>
                <div class="form-group">
                    <label>Destino (A dónde entra)</label>
                    <select name="destino" required>
                        ${accOptsNoDefault}
                        ${cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}">💳 Pago TC: ${esc(c.tarjeta)}</option>`).join('')}
                        ${invOpts}
                        ${credOpts}
                        ${debtOpts}
                    </select>
                </div>
            </div>
        `;
    }

    const defaultCat = mode === 'gasto' ? 'Alimentación' : mode === 'ingreso' ? 'Salario' : 'Transferencia';

    content.innerHTML = `
        <div class="panel">
            <div class="panel-header"><h3>Registro Manual de Movimiento</h3></div>
            <div class="panel-body">
                <div class="mode-tabs">
                    <button type="button" class="mode-tab ${mode === 'gasto' ? 'active' : ''}" data-mode="gasto">💸 Gasto</button>
                    <button type="button" class="mode-tab ${mode === 'ingreso' ? 'active' : ''}" data-mode="ingreso">💰 Ingreso</button>
                    <button type="button" class="mode-tab ${mode === 'transferencia' ? 'active' : ''}" data-mode="transferencia">🔄 Transferencia</button>
                </div>

                <form id="manual-reg-form">
                    ${flowFields}
                    <div class="form-grid-2">
                        <div class="form-group">
                            <label>Categoría</label>
                            <input name="categoria" list="cat-suggestions" value="${esc(defaultCat)}" required />
                            <datalist id="cat-suggestions">
                                <option value="Alimentación"></option>
                                <option value="Transporte"></option>
                                <option value="Servicios"></option>
                                <option value="Salud"></option>
                                <option value="Entretenimiento"></option>
                                <option value="Salario"></option>
                                <option value="Ventas"></option>
                                <option value="Transferencia"></option>
                                <option value="Pago Tarjeta"></option>
                                <option value="Otros"></option>
                            </datalist>
                        </div>
                        <div class="form-group">
                            <label>Descripción</label>
                            <input name="descripcion" type="text" placeholder="Detalle del movimiento..." required />
                        </div>
                    </div>
                    <div class="form-grid-2">
                        <div class="form-group">
                            <label>Moneda</label>
                            <select name="moneda">
                                <option value="GTQ">GTQ (Quetzales)</option>
                                <option value="USD">USD (Dólares)</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Monto</label>
                            <input name="monto" type="number" step="0.01" min="0.01" placeholder="0.00" required />
                        </div>
                    </div>
                    <button type="submit" class="btn btn-primary btn-full">Registrar Movimiento en Kardex</button>
                </form>
            </div>
        </div>

        <div class="panel">
            <div class="panel-header"><h3>Últimos 5 Movimientos</h3></div>
            <div class="table-wrap">
                <table>
                    <thead><tr><th>#</th><th>Fecha</th><th>Categoría</th><th>Descripción</th><th>Flujo</th><th>Monto</th></tr></thead>
                    <tbody>${kardex.items.map((m) => `<tr>
                        <td>${m.id}</td>
                        <td>${esc(m.fecha)}</td>
                        <td>${esc(m.categoria)}</td>
                        <td>${esc(m.descripcion)}</td>
                        <td>${esc(m.origen_nombre)} ➡️ ${esc(m.destino_nombre)}</td>
                        <td><strong>${m.moneda_destino && m.monto_destino ? `${esc(m.moneda)} ${Number(m.monto).toFixed(2)} ➡️ ${esc(m.moneda_destino)} ${Number(m.monto_destino).toFixed(2)}` : `${esc(m.moneda)} ${Number(m.monto).toFixed(2)}`}</strong></td>
                    </tr>`).join('') || '<tr><td colspan="6">Sin movimientos</td></tr>'}</tbody>
                </table>
            </div>
        </div>
    `;

    content.querySelectorAll('.mode-tab').forEach((btn) => {
        btn.onclick = () => {
            state.regMode = btn.dataset.mode;
            renderTab();
        };
    });

    document.getElementById('manual-reg-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);

        let origen_tipo = 'external';
        let origen_id = null;
        let origen_nombre = 'Externo';
        let destino_tipo = 'external';
        let destino_id = null;
        let destino_nombre = 'Externo';
        let tipo = mode;

        if (mode === 'gasto') {
            const [oType, oId, ...oRest] = String(fd.get('origen')).split(':');
            origen_tipo = oType;
            origen_id = Number(oId);
            origen_nombre = oRest.join(':');
            destino_nombre = String(fd.get('destino_externo') || 'Externo').trim();
        } else if (mode === 'ingreso') {
            origen_nombre = String(fd.get('origen_externo') || 'Ingreso Externo').trim();
            const [dType, dId, ...dRest] = String(fd.get('destino')).split(':');
            destino_tipo = dType;
            destino_id = Number(dId);
            destino_nombre = dRest.join(':');
        } else {
            const [oType, oId, ...oRest] = String(fd.get('origen')).split(':');
            const [dType, dId, ...dRest] = String(fd.get('destino')).split(':');
            origen_tipo = oType;
            origen_id = Number(oId);
            origen_nombre = oRest.join(':');
            destino_tipo = dType;
            destino_id = Number(dId);
            destino_nombre = dRest.join(':');

            if (origen_tipo === destino_tipo && origen_id === destino_id) {
                showToast('El origen y destino no pueden ser iguales', 'error');
                return;
            }
            if (destino_tipo === 'credit_card') tipo = 'pago_tarjeta';
            else if (destino_tipo === 'investment') tipo = 'inversion';
            else if (destino_tipo === 'credit') tipo = 'pago_credito';
            else if (destino_tipo === 'debtor') tipo = 'prestamo';
            else if (origen_tipo === 'debtor') tipo = 'abono_deudor';
            else tipo = 'transferencia';
        }

        try {
            await api('/api/kardex', {
                method: 'POST',
                body: JSON.stringify({
                    tipo,
                    categoria: String(fd.get('categoria') || 'General').trim(),
                    descripcion: String(fd.get('descripcion') || '').trim(),
                    origen_tipo,
                    origen_id,
                    origen_nombre,
                    destino_tipo,
                    destino_id,
                    destino_nombre,
                    moneda: fd.get('moneda'),
                    monto: Number(fd.get('monto')),
                }),
            });
            showToast('Guardado correctamente');
            renderTab();
        } catch (err) {
            showToast(err.message, 'error');
        }
    };
}

async function renderCuentas(content, actions) {
    const rows = await api('/api/checking-accounts');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nueva Cuenta</button>`;
    document.getElementById('add-btn').onclick = () => openCuentaModal();

    const totGtq = rows.reduce((a, r) => a + Number(r.saldo_gtq || 0), 0);
    const totUsd = rows.reduce((a, r) => a + Number(r.saldo_usd || 0), 0);
    const eqGtq = totGtq + totUsd * state.usdRate;

    content.innerHTML = renderMiniSummary([
        { label: 'Total Cuentas', value: rows.length },
        { label: 'Saldo Total GTQ', value: fmtQ(totGtq) },
        { label: 'Saldo Total USD', value: fmtUsd(totUsd) },
        { label: 'Equivalente Total GTQ', value: fmtQ(eqGtq), cls: 'text-success', sub: `TC Q${state.usdRate.toFixed(2)}` },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Cuenta</th><th>Categorías</th><th>Institución</th><th>Saldo GTQ</th><th>Saldo USD</th><th>Default</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.cuenta)}</strong></td>
            <td>${esc(r.categorias)}</td>
            <td>${esc(r.institucion)}</td>
            <td>${fmtQ(r.saldo_gtq)}</td>
            <td>${fmtUsd(r.saldo_usd)}</td>
            <td>${r.is_default ? '<span class="badge badge-primary">Default</span>' : '-'}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="7">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openCuentaModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar esta cuenta?')) return;
            await api(`/api/checking-accounts/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openCuentaModal(item = null) {
    const html = [
        field('cuenta', 'Cuenta', item?.cuenta || '', 'text', 'required'),
        field('categorias', 'Categorías', item?.categorias || 'Monetaria'),
        field('institucion', 'Institución', item?.institucion || ''),
        field('saldo_gtq', 'Saldo GTQ', item?.saldo_gtq ?? 0, 'number', 'step="0.01"'),
        field('saldo_usd', 'Saldo USD', item?.saldo_usd ?? 0, 'number', 'step="0.01"'),
        checkboxField('is_default', 'Usar como cuenta por defecto', Boolean(item?.is_default)),
    ].join('');
    openModal(item ? 'Editar Cuenta Corriente' : 'Nueva Cuenta Corriente', html, async (data) => {
        if (item) {
            await api(`/api/checking-accounts/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        } else {
            await api('/api/checking-accounts', { method: 'POST', body: JSON.stringify(data) });
        }
    });
}

async function renderTarjetas(content, actions) {
    const rows = await api('/api/credit-cards');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nueva Tarjeta</button>`;
    document.getElementById('add-btn').onclick = () => openTarjetaModal();

    const deudaGtq = rows.reduce((a, r) => a + Number(r.deuda_gtq || 0), 0);
    const deudaUsd = rows.reduce((a, r) => a + Number(r.deuda_usd || 0), 0);
    const favorGtq = rows.reduce((a, r) => a + Number(r.a_favor_gtq || 0), 0);
    const favorUsd = rows.reduce((a, r) => a + Number(r.a_favor_usd || 0), 0);

    content.innerHTML = renderMiniSummary([
        { label: 'Total Tarjetas', value: rows.length },
        { label: 'Deuda Total GTQ', value: fmtQ(deudaGtq), cls: deudaGtq > 0 ? 'text-danger' : '' },
        { label: 'Deuda Total USD', value: fmtUsd(deudaUsd), cls: deudaUsd > 0 ? 'text-danger' : '' },
        { label: 'A Favor Total', value: fmtQ(favorGtq + favorUsd * state.usdRate), cls: 'text-success', sub: `${fmtQ(favorGtq)} | ${fmtUsd(favorUsd)}` },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Tarjeta</th><th>Banco</th><th>A Favor GTQ</th><th>Deuda GTQ</th><th>A Favor USD</th><th>Deuda USD</th><th>Día Corte</th><th>Default</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.tarjeta)}</strong></td>
            <td>${esc(r.banco)}</td>
            <td>${fmtQ(r.a_favor_gtq)}</td>
            <td class="text-danger">${fmtQ(r.deuda_gtq)}</td>
            <td>${fmtUsd(r.a_favor_usd)}</td>
            <td class="text-danger">${fmtUsd(r.deuda_usd)}</td>
            <td>${r.fecha_corte ? `Día ${r.fecha_corte}` : '-'}</td>
            <td>${r.is_default ? '<span class="badge badge-primary">Default</span>' : '-'}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="9">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openTarjetaModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar esta tarjeta?')) return;
            await api(`/api/credit-cards/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openTarjetaModal(item = null) {
    const html = [
        field('tarjeta', 'Tarjeta', item?.tarjeta || '', 'text', 'required'),
        field('banco', 'Banco', item?.banco || ''),
        field('a_favor_gtq', 'A favor GTQ', item?.a_favor_gtq ?? 0, 'number', 'step="0.01"'),
        field('deuda_gtq', 'Deuda GTQ', item?.deuda_gtq ?? 0, 'number', 'step="0.01"'),
        field('a_favor_usd', 'A favor USD', item?.a_favor_usd ?? 0, 'number', 'step="0.01"'),
        field('deuda_usd', 'Deuda USD', item?.deuda_usd ?? 0, 'number', 'step="0.01"'),
        field('fecha_corte', 'Día de Corte (1-31)', item?.fecha_corte ?? '', 'number', 'min="1" max="31"'),
        checkboxField('is_default', 'Usar como tarjeta por defecto', Boolean(item?.is_default)),
    ].join('');
    openModal(item ? 'Editar Tarjeta' : 'Nueva Tarjeta', html, async (data) => {
        if (item) {
            await api(`/api/credit-cards/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        } else {
            await api('/api/credit-cards', { method: 'POST', body: JSON.stringify(data) });
        }
    });
}

async function renderInversiones(content, actions) {
    const rows = await api('/api/investments');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nueva Inversión</button>`;
    document.getElementById('add-btn').onclick = () => openInversionModal();

    const capGtq = rows.reduce((a, r) => a + Number(r.capital_gtq || 0), 0);
    const capUsd = rows.reduce((a, r) => a + Number(r.capital_usd || 0), 0);
    const avgTasa = rows.length ? rows.reduce((a, r) => a + Number(r.tasa || 0), 0) / rows.length : 0;

    content.innerHTML = renderMiniSummary([
        { label: 'Inversiones', value: rows.length },
        { label: 'Capital GTQ', value: fmtQ(capGtq) },
        { label: 'Capital USD', value: fmtUsd(capUsd) },
        { label: 'Equivalente Total GTQ', value: fmtQ(capGtq + capUsd * state.usdRate), cls: 'text-success', sub: `Tasa prom. ${avgTasa.toFixed(2)}%` },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Descripción</th><th>Institución</th><th>Tasa %</th><th>Capital GTQ</th><th>Capital USD</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.descripcion)}</strong></td>
            <td>${esc(r.institucion)}</td>
            <td>${Number(r.tasa).toFixed(2)}%</td>
            <td>${fmtQ(r.capital_gtq)}</td>
            <td>${fmtUsd(r.capital_usd)}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="6">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openInversionModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar esta inversión?')) return;
            await api(`/api/investments/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openInversionModal(item = null) {
    const html = [
        field('descripcion', 'Descripción', item?.descripcion || '', 'text', 'required'),
        field('institucion', 'Institución', item?.institucion || ''),
        field('tasa', 'Tasa (%)', item?.tasa ?? 0, 'number', 'step="0.01"'),
        field('capital_gtq', 'Capital GTQ', item?.capital_gtq ?? 0, 'number', 'step="0.01"'),
        field('capital_usd', 'Capital USD', item?.capital_usd ?? 0, 'number', 'step="0.01"'),
    ].join('');
    openModal(item ? 'Editar Inversión' : 'Nueva Inversión', html, async (data) => {
        if (item) await api(`/api/investments/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/investments', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderActivos(content, actions) {
    const rows = await api('/api/fixed-assets');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nuevo Activo</button>`;
    document.getElementById('add-btn').onclick = () => openActivoModal();

    const totAdq = rows.reduce((a, r) => a + Number(r.adquisicion_gtq || 0), 0);
    const totVal = rows.reduce((a, r) => a + Number(r.valor_actual_gtq || 0), 0);
    const diff = totVal - totAdq;

    content.innerHTML = renderMiniSummary([
        { label: 'Total Bienes', value: rows.length },
        { label: 'Adquisición Total', value: fmtQ(totAdq) },
        { label: 'Valor Actual Total', value: fmtQ(totVal), cls: 'text-success' },
        { label: 'Variación', value: fmtQ(diff), cls: diff >= 0 ? 'text-success' : 'text-danger' },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Bien / Descripción</th><th>Categoría</th><th>Adquisición GTQ</th><th>Valor Actual GTQ</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.bien_descripcion)}</strong></td>
            <td>${esc(r.categoria)}</td>
            <td>${fmtQ(r.adquisicion_gtq)}</td>
            <td>${fmtQ(r.valor_actual_gtq)}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="5">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openActivoModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar este activo?')) return;
            await api(`/api/fixed-assets/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openActivoModal(item = null) {
    const html = [
        field('bien_descripcion', 'Bien / Descripción', item?.bien_descripcion || '', 'text', 'required'),
        field('categoria', 'Categoría', item?.categoria || 'General'),
        field('adquisicion_gtq', 'Adquisición GTQ', item?.adquisicion_gtq ?? 0, 'number', 'step="0.01"'),
        field('valor_actual_gtq', 'Valor Actual GTQ', item?.valor_actual_gtq ?? 0, 'number', 'step="0.01"'),
    ].join('');
    openModal(item ? 'Editar Activo Fijo' : 'Nuevo Activo Fijo', html, async (data) => {
        if (item) await api(`/api/fixed-assets/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/fixed-assets', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderCertificados(content, actions) {
    const rows = await api('/api/certificates');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nuevo Certificado</button>`;
    document.getElementById('add-btn').onclick = () => openCertificadoModal();

    const totIni = rows.reduce((a, r) => a + Number(r.inicial_gtq || 0), 0);
    const totSal = rows.reduce((a, r) => a + Number(r.saldo_actual_gtq || 0), 0);

    content.innerHTML = renderMiniSummary([
        { label: 'Total Certificados', value: rows.length },
        { label: 'Monto Inicial', value: fmtQ(totIni) },
        { label: 'Saldo Disponible', value: fmtQ(totSal), cls: 'text-success' },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Comercio</th><th>Vencimiento</th><th>Inicial GTQ</th><th>Saldo Actual GTQ</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.comercio)}</strong></td>
            <td>${esc(r.vencimiento || '-')}</td>
            <td>${fmtQ(r.inicial_gtq)}</td>
            <td>${fmtQ(r.saldo_actual_gtq)}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="5">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openCertificadoModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar este certificado?')) return;
            await api(`/api/certificates/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openCertificadoModal(item = null) {
    const html = [
        field('comercio', 'Comercio', item?.comercio || '', 'text', 'required'),
        field('vencimiento', 'Vencimiento', item?.vencimiento || '', 'date'),
        field('inicial_gtq', 'Inicial GTQ', item?.inicial_gtq ?? 0, 'number', 'step="0.01"'),
        field('saldo_actual_gtq', 'Saldo Actual GTQ', item?.saldo_actual_gtq ?? 0, 'number', 'step="0.01"'),
    ].join('');
    openModal(item ? 'Editar Certificado' : 'Nuevo Certificado', html, async (data) => {
        if (item) await api(`/api/certificates/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/certificates', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderDeudores(content, actions) {
    const rows = await api('/api/debtors');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nuevo Deudor</button>`;
    document.getElementById('add-btn').onclick = () => openDeudorModal();

    const totCob = rows.reduce((a, r) => a + (Number(r.por_cobrar) > 0 ? Number(r.por_cobrar) : 0), 0);
    const totPag = rows.reduce((a, r) => a + (Number(r.por_cobrar) < 0 ? Math.abs(Number(r.por_cobrar)) : 0), 0);
    const neto = totCob - totPag;

    content.innerHTML = renderMiniSummary([
        { label: 'Personas', value: rows.length },
        { label: 'Por Cobrar (Me deben)', value: fmtQ(totCob), cls: 'text-success' },
        { label: 'Por Pagar (Les debo)', value: fmtQ(totPag), cls: totPag > 0 ? 'text-danger' : '' },
        { label: 'Saldo Neto', value: fmtQ(neto), cls: neto >= 0 ? 'text-success' : 'text-danger' },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Persona</th><th>Prestado</th><th>Abonado</th><th>Balance (Me debe / Le debo)</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => {
            const bal = Number(r.por_cobrar || 0);
            const badge = bal < 0
                ? `<span class="badge badge-danger">Le debo ${fmtQ(Math.abs(bal))}</span>`
                : `<span class="badge badge-success">Me debe ${fmtQ(bal)}</span>`;
            return `<tr>
            <td><strong>${esc(r.persona)}</strong></td>
            <td>${fmtQ(r.prestado)}</td>
            <td>${fmtQ(r.abonado)}</td>
            <td>${badge}</td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`;
        }).join('') || '<tr><td colspan="5">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openDeudorModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar este deudor?')) return;
            await api(`/api/debtors/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openDeudorModal(item = null) {
    const html = [
        field('persona', 'Persona', item?.persona || '', 'text', 'required'),
        field('prestado', 'Prestado (GTQ)', item?.prestado ?? 0, 'number', 'step="0.01"'),
        field('abonado', 'Abonado (GTQ)', item?.abonado ?? 0, 'number', 'step="0.01"'),
        field('por_cobrar', 'Saldo Neto GTQ (+ me debe, - le debo)', item?.por_cobrar ?? 0, 'number', 'step="0.01"'),
    ].join('');
    openModal(item ? 'Editar Deudor' : 'Nuevo Deudor', html, async (data) => {
        if (item) await api(`/api/debtors/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/debtors', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderCreditos(content, actions) {
    const rows = await api('/api/credits');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nuevo Crédito</button>`;
    document.getElementById('add-btn').onclick = () => openCreditoModal();

    const totDeuda = rows.reduce((a, r) => a + Number(r.total_deuda || 0), 0);
    const totCuota = rows.reduce((a, r) => a + (Number(r.pendiente) > 0 ? Number(r.valor_cuota || 0) : 0), 0);
    const totPen = rows.reduce((a, r) => a + Number(r.pendiente || 0), 0);

    content.innerHTML = renderMiniSummary([
        { label: 'Créditos / Visacuotas', value: rows.length },
        { label: 'Deuda Original', value: fmtQ(totDeuda) },
        { label: 'Cuotas Activas / Mes', value: fmtQ(totCuota) },
        { label: 'Total Pendiente', value: fmtQ(totPen), cls: totPen > 0 ? 'text-danger' : '' },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Descripción</th><th>Responsable</th><th>Cuotas</th><th>Valor Cuota</th><th>Total Deuda</th><th>Extra/Cuadre</th><th>Pendiente</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td><strong>${esc(r.descripcion)}</strong></td>
            <td>${esc(r.responsable)}</td>
            <td>${r.cuotas_pagadas} / ${r.total_cuotas}</td>
            <td>${fmtQ(r.valor_cuota)}</td>
            <td>${fmtQ(r.total_deuda)}</td>
            <td>${fmtQ(r.extra_o_cuadre)}</td>
            <td class="text-danger"><strong>${fmtQ(r.pendiente)}</strong></td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="8">Sin registros</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openCreditoModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar este crédito?')) return;
            await api(`/api/credits/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openCreditoModal(item = null) {
    const html = [
        field('descripcion', 'Descripción', item?.descripcion || '', 'text', 'required'),
        field('responsable', 'Responsable', item?.responsable || ''),
        field('cuotas_pagadas', 'Cuotas Pagadas', item?.cuotas_pagadas ?? 0, 'number', 'step="1"'),
        field('total_cuotas', 'Total Cuotas', item?.total_cuotas ?? 1, 'number', 'step="1" min="1"'),
        field('valor_cuota', 'Valor Cuota (GTQ)', item?.valor_cuota ?? 0, 'number', 'step="0.01"'),
        field('total_deuda', 'Total Deuda (GTQ)', item?.total_deuda ?? 0, 'number', 'step="0.01"'),
        field('extra_o_cuadre', 'Extra o Cuadre (GTQ)', item?.extra_o_cuadre ?? 0, 'number', 'step="0.01"'),
        field('pendiente', 'Pendiente (GTQ)', item?.pendiente ?? 0, 'number', 'step="0.01"'),
    ].join('');
    openModal(item ? 'Editar Crédito / Visacuota' : 'Nuevo Crédito / Visacuota', html, async (data) => {
        if (item) await api(`/api/credits/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/credits', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderKardex(content, actions) {
    const data = await api(`/api/kardex?limit=150&search=${encodeURIComponent(state.kardexSearch)}`);
    actions.innerHTML = `
        <input id="kardex-search" type="search" placeholder="Buscar en kardex..." value="${esc(state.kardexSearch)}" style="padding:8px 12px;border:1px solid var(--border);border-radius:8px;" />
        <button class="btn btn-primary" id="add-mov-btn">+ Registrar Movimiento</button>
    `;

    document.getElementById('kardex-search').onchange = (e) => {
        state.kardexSearch = e.target.value;
        renderTab();
    };
    document.getElementById('add-mov-btn').onclick = openManualMovementModal;

    const cuadres = data.items.filter((m) => m.tipo.includes('cuadre')).length;
    const totMovsGtq = data.items.reduce((a, m) => a + (m.moneda === 'USD' ? Number(m.monto) * state.usdRate : Number(m.monto)), 0);

    content.innerHTML = renderMiniSummary([
        { label: 'Total en Kardex', value: data.total },
        { label: 'Mostrados', value: data.items.length },
        { label: 'Cuadres (en vista)', value: cuadres },
        { label: 'Volumen (en vista)', value: fmtQ(totMovsGtq) },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Fecha</th><th>Tipo</th><th>Categoría</th><th>Descripción</th><th>Origen (Sale)</th><th>Destino (Entra)</th><th>Monto</th><th>Fuente</th><th>Acciones</th></tr></thead>
        <tbody>${data.items.map((m) => `<tr>
            <td>${m.id}</td>
            <td>${esc(m.fecha)}</td>
            <td><span class="badge ${m.tipo.includes('cuadre_negativo') ? 'badge-danger' : m.tipo.includes('cuadre_positivo') ? 'badge-success' : ''}">${esc(m.tipo)}</span></td>
            <td>${esc(m.categoria)}</td>
            <td>${esc(m.descripcion)}</td>
            <td>${esc(m.origen_nombre)}${m.saldo_origen_nuevo !== null ? ` <small>(${m.saldo_origen_anterior} → ${m.saldo_origen_nuevo})</small>` : ''}</td>
            <td>${esc(m.destino_nombre)}${m.saldo_destino_nuevo !== null ? ` <small>(${m.saldo_destino_anterior} → ${m.saldo_destino_nuevo})</small>` : ''}</td>
            <td><strong>${m.moneda_destino && m.monto_destino ? `${esc(m.moneda)} ${Number(m.monto).toFixed(2)} ➡️ ${esc(m.moneda_destino)} ${Number(m.monto_destino).toFixed(2)}` : `${esc(m.moneda)} ${Number(m.monto).toFixed(2)}`}</strong></td>
            <td><span class="badge">${esc(m.fuente)}</span></td>
            <td class="actions-cell">
                <button class="btn btn-danger btn-sm" data-del="${m.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="10">Sin movimientos</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            if (!confirm('¿Eliminar este movimiento del Kardex? Se revertirá su efecto en los saldos.')) return;
            await api(`/api/kardex/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

async function openManualMovementModal() {
    const [accounts, cards] = await Promise.all([api('/api/checking-accounts'), api('/api/credit-cards')]);
    const optionsHtml = [
        '<option value="external:0:Externo">Externo (Ingreso / Gasto)</option>',
        ...accounts.map((a) => `<option value="checking_account:${a.id}:${esc(a.cuenta)}">Cuenta: ${esc(a.cuenta)}</option>`),
        ...cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}">Tarjeta: ${esc(c.tarjeta)}</option>`),
    ].join('');

    const html = `
        <div class="form-group"><label>Tipo</label>
            <select name="tipo">
                <option value="gasto">Gasto</option>
                <option value="ingreso">Ingreso</option>
                <option value="transferencia">Transferencia</option>
                <option value="pago_tarjeta">Pago Tarjeta</option>
            </select>
        </div>
        ${field('categoria', 'Categoría', 'General', 'text', 'required')}
        ${field('descripcion', 'Descripción', '', 'text', 'required')}
        <div class="form-group"><label>Origen (de dónde sale)</label><select name="origen">${optionsHtml}</select></div>
        <div class="form-group"><label>Destino (dónde entra)</label><select name="destino">${optionsHtml}</select></div>
        <div class="form-group"><label>Moneda</label><select name="moneda"><option value="GTQ">GTQ</option><option value="USD">USD</option></select></div>
        ${field('monto', 'Monto', '0', 'number', 'step="0.01" min="0.01" required')}
    `;

    openModal('Registrar Movimiento en Kardex', html, async (data) => {
        const [oType, oId, ...oRest] = data.origen.split(':');
        const [dType, dId, ...dRest] = data.destino.split(':');
        await api('/api/kardex', {
            method: 'POST',
            body: JSON.stringify({
                tipo: data.tipo,
                categoria: data.categoria,
                descripcion: data.descripcion,
                origen_tipo: oType,
                origen_id: oType === 'external' ? null : Number(oId),
                origen_nombre: oRest.join(':'),
                destino_tipo: dType,
                destino_id: dType === 'external' ? null : Number(dId),
                destino_nombre: dRest.join(':'),
                moneda: data.moneda,
                monto: Number(data.monto),
            }),
        });
    });
}

async function renderProgramados(content, actions) {
    const rows = await api('/api/scheduled-movements');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Programar Movimiento</button>`;
    document.getElementById('add-btn').onclick = openScheduledModal;

    const pendientes = rows.filter((r) => r.estado === 'pendiente').length;
    const esperando = rows.filter((r) => r.estado === 'esperando_confirmacion').length;
    const ejecutados = rows.filter((r) => r.estado === 'ejecutado').length;
    const montoPen = rows
        .filter((r) => r.estado === 'pendiente' || r.estado === 'esperando_confirmacion')
        .reduce((a, r) => a + (r.moneda === 'USD' ? Number(r.monto) * state.usdRate : Number(r.monto)), 0);

    content.innerHTML = renderMiniSummary([
        { label: 'Pendientes', value: pendientes },
        { label: 'Esperando Confirmación', value: esperando, cls: esperando > 0 ? 'text-danger' : '' },
        { label: 'Ejecutados', value: ejecutados, cls: 'text-success' },
        { label: 'Monto por Ejecutar', value: fmtQ(montoPen) },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Fecha Programada</th><th>Descripción</th><th>Flujo</th><th>Monto</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td>${r.id}</td>
            <td>${esc(r.fecha_programada)}</td>
            <td><strong>${esc(r.descripcion)}</strong><br><small>${esc(r.categoria)}</small></td>
            <td>${esc(r.origen_nombre)} ➡️ ${esc(r.destino_nombre)}</td>
            <td><strong>${esc(r.moneda)} ${Number(r.monto).toFixed(2)}</strong></td>
            <td><span class="badge ${r.estado === 'ejecutado' ? 'badge-success' : r.estado === 'esperando_confirmacion' ? 'badge-warning' : ''}">${esc(r.estado)}</span></td>
            <td class="actions-cell">
                ${(r.estado === 'pendiente' || r.estado === 'esperando_confirmacion') ? `<button class="btn btn-success btn-sm" data-confirm="${r.id}">Confirmar</button>` : ''}
                ${(r.estado === 'pendiente' || r.estado === 'esperando_confirmacion') ? `<button class="btn btn-ghost btn-sm" data-cancel="${r.id}">Cancelar</button>` : ''}
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="7">Sin movimientos programados</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-confirm]').forEach((b) => {
        b.onclick = async () => {
            await api(`/api/scheduled-movements/${b.dataset.confirm}/confirm`, { method: 'POST' });
            showToast('Movimiento confirmado y ejecutado');
            renderTab();
        };
    });
    content.querySelectorAll('[data-cancel]').forEach((b) => {
        b.onclick = async () => {
            await api(`/api/scheduled-movements/${b.dataset.cancel}/cancel`, { method: 'POST' });
            showToast('Movimiento cancelado');
            renderTab();
        };
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            await api(`/api/scheduled-movements/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

async function openScheduledModal() {
    const [accounts, cards] = await Promise.all([api('/api/checking-accounts'), api('/api/credit-cards')]);
    const optionsHtml = [
        '<option value="external:0:Externo">Externo</option>',
        ...accounts.map((a) => `<option value="checking_account:${a.id}:${esc(a.cuenta)}">Cuenta: ${esc(a.cuenta)}</option>`),
        ...cards.map((c) => `<option value="credit_card:${c.id}:${esc(c.tarjeta)}">Tarjeta: ${esc(c.tarjeta)}</option>`),
    ].join('');

    const today = new Date().toISOString().slice(0, 10) + ' 09:00';
    const html = `
        ${field('descripcion', 'Descripción', '', 'text', 'required')}
        ${field('categoria', 'Categoría', 'Servicios')}
        <div class="form-group"><label>Tipo</label><select name="tipo"><option value="gasto">Gasto</option><option value="ingreso">Ingreso</option><option value="pago_tarjeta">Pago Tarjeta</option></select></div>
        <div class="form-group"><label>Origen</label><select name="origen">${optionsHtml}</select></div>
        <div class="form-group"><label>Destino</label><select name="destino">${optionsHtml}</select></div>
        <div class="form-group"><label>Moneda</label><select name="moneda"><option value="GTQ">GTQ</option><option value="USD">USD</option></select></div>
        ${field('monto', 'Monto', '0', 'number', 'step="0.01" min="0.01" required')}
        ${field('fecha_programada', 'Fecha y Hora (YYYY-MM-DD HH:MM)', today, 'text', 'required')}
    `;

    openModal('Programar Movimiento', html, async (data) => {
        const [oType, oId, ...oRest] = data.origen.split(':');
        const [dType, dId, ...dRest] = data.destino.split(':');
        await api('/api/scheduled-movements', {
            method: 'POST',
            body: JSON.stringify({
                descripcion: data.descripcion,
                categoria: data.categoria,
                tipo: data.tipo,
                origen_tipo: oType,
                origen_id: oType === 'external' ? null : Number(oId),
                origen_nombre: oRest.join(':'),
                destino_tipo: dType,
                destino_id: dType === 'external' ? null : Number(dId),
                destino_nombre: dRest.join(':'),
                moneda: data.moneda,
                monto: Number(data.monto),
                fecha_programada: data.fecha_programada,
            }),
        });
    });
}

async function renderTareas(content, actions) {
    const rows = await api('/api/tasks');
    actions.innerHTML = `<button class="btn btn-primary" id="add-btn">+ Nueva Tarea</button>`;
    document.getElementById('add-btn').onclick = () => openTareaModal();

    const pend = rows.filter((r) => r.estado === 'pendiente').length;
    const notif = rows.filter((r) => r.estado === 'notificada').length;
    const comp = rows.filter((r) => r.estado === 'completada').length;

    content.innerHTML = renderMiniSummary([
        { label: 'Total Tareas', value: rows.length },
        { label: 'Pendientes', value: pend },
        { label: 'Notificadas', value: notif },
        { label: 'Completadas', value: comp, cls: 'text-success' },
    ]) + `<div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Tarea</th><th>Fecha Recordatorio</th><th>Hora</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
            <td>${r.id}</td>
            <td><strong>${esc(r.titulo)}</strong></td>
            <td>${esc(r.fecha_recordatorio)}</td>
            <td>${esc(r.hora_recordatorio || '-')}</td>
            <td><span class="badge ${r.estado === 'completada' ? 'badge-success' : r.estado === 'notificada' ? 'badge-warning' : ''}">${esc(r.estado)}</span></td>
            <td class="actions-cell">
                <button class="btn btn-ghost btn-sm" data-edit="${r.id}">Editar</button>
                <button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>
            </td>
        </tr>`).join('') || '<tr><td colspan="6">Sin tareas</td></tr>'}</tbody>
    </table></div></div>`;

    content.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => openTareaModal(rows.find((r) => r.id === Number(b.dataset.edit)));
    });
    content.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
            await api(`/api/tasks/${b.dataset.del}`, { method: 'DELETE' });
            showToast('Eliminado correctamente');
            renderTab();
        };
    });
}

function openTareaModal(item = null) {
    const today = new Date().toISOString().slice(0, 10);
    const html = [
        field('titulo', 'Tarea / Recordatorio', item?.titulo || '', 'text', 'required'),
        field('fecha_recordatorio', 'Fecha Recordatorio', item?.fecha_recordatorio || today, 'date', 'required'),
        field('hora_recordatorio', 'Hora (opcional)', item?.hora_recordatorio || '', 'time'),
        item ? `<div class="form-group"><label>Estado</label><select name="estado">
            <option value="pendiente" ${item.estado === 'pendiente' ? 'selected' : ''}>pendiente</option>
            <option value="notificada" ${item.estado === 'notificada' ? 'selected' : ''}>notificada</option>
            <option value="completada" ${item.estado === 'completada' ? 'selected' : ''}>completada</option>
        </select></div>` : '',
    ].join('');
    openModal(item ? 'Editar Tarea' : 'Nueva Tarea', html, async (data) => {
        if (item) await api(`/api/tasks/${item.id}`, { method: 'PUT', body: JSON.stringify(data) });
        else await api('/api/tasks', { method: 'POST', body: JSON.stringify(data) });
    });
}

async function renderConfig(content) {
    const [settings, wa] = await Promise.all([api('/api/settings'), api('/api/whatsapp/status')]);

    content.innerHTML = `
        <div class="panel">
            <div class="panel-header"><h3>Tipo de Cambio y Crons Administrables</h3></div>
            <div class="panel-body">
                <form id="settings-form">
                    <div class="form-group">
                        <label>Valor del Dólar (1 USD en GTQ)</label>
                        <input name="usd_to_gtq_rate" type="number" step="0.01" value="${esc(settings.usd_to_gtq_rate)}" required />
                    </div>
                    <hr style="border:none;border-top:1px solid var(--border);margin:20px 0;" />
                    <div class="form-group">
                        <label>Cron Recordatorios de Tareas (ej. 0 8 * * *)</label>
                        <input name="cron_tasks_expr" type="text" value="${esc(settings.cron_tasks_expr)}" required />
                        ${checkboxField('cron_tasks_enabled', 'Habilitar cron de tareas', settings.cron_tasks_enabled)}
                    </div>
                    <div class="form-group">
                        <label>Cron Alerta Fecha de Corte Tarjetas (ej. 0 8 * * *)</label>
                        <input name="cron_cutoff_expr" type="text" value="${esc(settings.cron_cutoff_expr)}" required />
                        ${checkboxField('cron_cutoff_enabled', 'Habilitar cron de fecha de corte', settings.cron_cutoff_enabled)}
                    </div>
                    <div class="form-group">
                        <label>Cron Movimientos Programados (ej. */15 * * * *)</label>
                        <input name="cron_scheduled_expr" type="text" value="${esc(settings.cron_scheduled_expr)}" required />
                        ${checkboxField('cron_scheduled_enabled', 'Habilitar cron de movimientos programados', settings.cron_scheduled_enabled)}
                    </div>
                    <button type="submit" class="btn btn-primary">Guardar Configuración</button>
                </form>
            </div>
        </div>

        <div class="panel">
            <div class="panel-header">
                <h3>Conexión WhatsApp (+${esc(wa.allowedNumber)})</h3>
                <button class="btn btn-ghost btn-sm" id="refresh-wa-btn">Actualizar Estado</button>
            </div>
            <div class="panel-body">
                <p>Estado actual: <span class="badge ${wa.state === 'connected' ? 'badge-success' : 'badge-warning'}">${esc(wa.state)}</span></p>
                ${wa.lastError ? `<p class="text-danger"><small>${esc(wa.lastError)}</small></p>` : ''}
                ${wa.qrDataUrl ? `<div class="qr-box"><p>Escanea este QR con WhatsApp:</p><img src="${wa.qrDataUrl}" alt="WhatsApp QR" /></div>` : ''}
                <div style="margin-top:16px;">
                    <button class="btn btn-danger btn-sm" id="wa-logout-btn">Reiniciar / Cerrar Sesión WhatsApp</button>
                </div>
            </div>
        </div>
    `;

    document.getElementById('settings-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = {
            usd_to_gtq_rate: Number(fd.get('usd_to_gtq_rate')),
            cron_tasks_expr: fd.get('cron_tasks_expr'),
            cron_tasks_enabled: e.target.querySelector('[name="cron_tasks_enabled"]').checked,
            cron_cutoff_expr: fd.get('cron_cutoff_expr'),
            cron_cutoff_enabled: e.target.querySelector('[name="cron_cutoff_enabled"]').checked,
            cron_scheduled_expr: fd.get('cron_scheduled_expr'),
            cron_scheduled_enabled: e.target.querySelector('[name="cron_scheduled_enabled"]').checked,
        };
        try {
            const saved = await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
            if (saved?.usd_to_gtq_rate) state.usdRate = Number(saved.usd_to_gtq_rate);
            showToast('Guardado correctamente');
        } catch (err) {
            showToast(err.message, 'error');
        }
    };

    document.getElementById('refresh-wa-btn').onclick = () => {
        refreshWhatsAppPill();
        renderTab();
    };
    document.getElementById('wa-logout-btn').onclick = async () => {
        if (!confirm('¿Cerrar sesión de WhatsApp y generar nuevo QR?')) return;
        await api('/api/whatsapp/logout', { method: 'POST' });
        showToast('Sesión reiniciada, generando QR...');
        setTimeout(() => renderTab(), 1500);
    };
}

// Mobile Drawer & Navigation
const sidebarEl = document.querySelector('.sidebar');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const menuToggleBtn = document.getElementById('menu-toggle');
const menuCloseBtn = document.getElementById('menu-close');

function closeMobileMenu() {
    sidebarEl?.classList.remove('open');
    sidebarBackdrop?.classList.add('hidden');
}

menuToggleBtn?.addEventListener('click', () => {
    sidebarEl?.classList.toggle('open');
    sidebarBackdrop?.classList.toggle('hidden');
});

menuCloseBtn?.addEventListener('click', closeMobileMenu);
sidebarBackdrop?.addEventListener('click', closeMobileMenu);

// Navigation & Auth wiring
document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.tab = btn.dataset.tab;
        closeMobileMenu();
        renderTab();
    });
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('login-error');
    errBox.classList.add('hidden');
    const username = document.getElementById('login-username').value;
    const password = document.getElementById('login-password').value;
    try {
        await api('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
        });
        showApp();
    } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
    }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    showLogin();
});

// Boot
(async function init() {
    try {
        await api('/api/auth/me');
        showApp();
    } catch {
        showLogin();
    }
})();
