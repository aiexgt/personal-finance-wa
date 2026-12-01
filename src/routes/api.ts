import { Router, Request, Response } from 'express';
import cron from 'node-cron';
import {
    clearAttempts,
    clearSessionCookie,
    createSessionToken,
    isRateLimited,
    recordFailedAttempt,
    requireAuth,
    setSessionCookie,
    verifyCredentials,
    verifySessionToken,
} from '../middleware/auth';
import { getFinancialSummary } from '../services/summaryService';
import {
    cancelScheduledMovement,
    confirmScheduledMovement,
    createCertificate,
    createCheckingAccount,
    createCredit,
    createCreditCard,
    createDebtor,
    createFixedAsset,
    createInvestment,
    createScheduledMovement,
    createTask,
    deleteCertificate,
    deleteCheckingAccount,
    deleteCredit,
    deleteCreditCard,
    deleteDebtor,
    deleteFixedAsset,
    deleteInvestment,
    deleteScheduledMovement,
    deleteTask,
    listCertificates,
    listCheckingAccounts,
    listCreditCards,
    listCredits,
    listDebtors,
    listFixedAssets,
    listInvestments,
    listScheduledMovements,
    listTasks,
    updateCertificate,
    updateCheckingAccount,
    updateCredit,
    updateCreditCard,
    updateDebtor,
    updateFixedAsset,
    updateInvestment,
    updateTask,
} from '../services/financeService';
import { executeMovement, listKardex, deleteKardexMovement } from '../services/kardexService';
import { getAllSettings, updateSettings } from '../services/settingsService';
import { reloadCrons } from '../services/cronService';
import { getWhatsAppStatus, logoutWhatsApp } from '../services/whatsappService';

export const apiRouter = Router();

// ==========================================
// AUTH ROUTES
// ==========================================
apiRouter.post('/auth/login', (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const limit = isRateLimited(ip);
    if (limit.limited) {
        res.status(429).json({
            error: `Demasiados intentos fallidos. Intenta de nuevo en ${limit.retryAfterSec} segundos.`,
        });
        return;
    }

    const { username, password } = (req.body || {}) as { username?: string; password?: string };
    if (!username || !password) {
        res.status(400).json({ error: 'Usuario y contraseña requeridos' });
        return;
    }

    if (!verifyCredentials(username, password)) {
        recordFailedAttempt(ip);
        res.status(401).json({ error: 'Credenciales inválidas' });
        return;
    }

    clearAttempts(ip);
    const token = createSessionToken(username);
    setSessionCookie(req, res, token);
    res.json({ ok: true, username });
});

apiRouter.post('/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
});

apiRouter.get('/auth/me', (req: Request, res: Response) => {
    const session = verifySessionToken(req.cookies?.wa_fin_session);
    if (!session) {
        res.status(401).json({ authenticated: false });
        return;
    }
    res.json({ authenticated: true, username: session.username });
});

// Protect all routes below
apiRouter.use(requireAuth);

// Helper for CRUD route wrapping
function handle(fn: (req: Request, res: Response) => unknown) {
    return (req: Request, res: Response) => {
        try {
            const result = fn(req, res);
            if (!res.headersSent) {
                res.json(result);
            }
        } catch (err) {
            res.status(400).json({ error: (err as Error).message });
        }
    };
}

// ==========================================
// SUMMARY
// ==========================================
apiRouter.get('/summary', handle(() => getFinancialSummary()));

// ==========================================
// CHECKING ACCOUNTS
// ==========================================
apiRouter.get('/checking-accounts', handle(() => listCheckingAccounts()));
apiRouter.post('/checking-accounts', handle((req) => createCheckingAccount(req.body)));
apiRouter.put('/checking-accounts/:id', handle((req) => updateCheckingAccount(Number(req.params.id), req.body)));
apiRouter.delete('/checking-accounts/:id', handle((req) => { deleteCheckingAccount(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// CREDIT CARDS
// ==========================================
apiRouter.get('/credit-cards', handle(() => listCreditCards()));
apiRouter.post('/credit-cards', handle((req) => createCreditCard(req.body)));
apiRouter.put('/credit-cards/:id', handle((req) => updateCreditCard(Number(req.params.id), req.body)));
apiRouter.delete('/credit-cards/:id', handle((req) => { deleteCreditCard(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// INVESTMENTS
// ==========================================
apiRouter.get('/investments', handle(() => listInvestments()));
apiRouter.post('/investments', handle((req) => createInvestment(req.body)));
apiRouter.put('/investments/:id', handle((req) => updateInvestment(Number(req.params.id), req.body)));
apiRouter.delete('/investments/:id', handle((req) => { deleteInvestment(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// FIXED ASSETS
// ==========================================
apiRouter.get('/fixed-assets', handle(() => listFixedAssets()));
apiRouter.post('/fixed-assets', handle((req) => createFixedAsset(req.body)));
apiRouter.put('/fixed-assets/:id', handle((req) => updateFixedAsset(Number(req.params.id), req.body)));
apiRouter.delete('/fixed-assets/:id', handle((req) => { deleteFixedAsset(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// CERTIFICATES & GIFTCARDS
// ==========================================
apiRouter.get('/certificates', handle(() => listCertificates()));
apiRouter.post('/certificates', handle((req) => createCertificate(req.body)));
apiRouter.put('/certificates/:id', handle((req) => updateCertificate(Number(req.params.id), req.body)));
apiRouter.delete('/certificates/:id', handle((req) => { deleteCertificate(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// DEBTORS
// ==========================================
apiRouter.get('/debtors', handle(() => listDebtors()));
apiRouter.post('/debtors', handle((req) => createDebtor(req.body)));
apiRouter.put('/debtors/:id', handle((req) => updateDebtor(Number(req.params.id), req.body)));
apiRouter.delete('/debtors/:id', handle((req) => { deleteDebtor(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// CREDITS & VISACUOTAS
// ==========================================
apiRouter.get('/credits', handle(() => listCredits()));
apiRouter.post('/credits', handle((req) => createCredit(req.body)));
apiRouter.put('/credits/:id', handle((req) => updateCredit(Number(req.params.id), req.body)));
apiRouter.delete('/credits/:id', handle((req) => { deleteCredit(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// KARDEX MOVEMENTS
// ==========================================
apiRouter.get('/kardex', handle((req) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const search = String(req.query.search || '');
    return listKardex(limit, offset, search);
}));

apiRouter.post('/kardex', handle((req) => {
    return executeMovement({
        ...req.body,
        fuente: 'admin',
    });
}));

apiRouter.delete('/kardex/:id', handle((req) => {
    deleteKardexMovement(Number(req.params.id));
    return { ok: true };
}));

// ==========================================
// SCHEDULED MOVEMENTS
// ==========================================
apiRouter.get('/scheduled-movements', handle(() => listScheduledMovements()));
apiRouter.post('/scheduled-movements', handle((req) => createScheduledMovement(req.body)));
apiRouter.post('/scheduled-movements/:id/confirm', handle((req) => confirmScheduledMovement(Number(req.params.id))));
apiRouter.post('/scheduled-movements/:id/cancel', handle((req) => cancelScheduledMovement(Number(req.params.id))));
apiRouter.delete('/scheduled-movements/:id', handle((req) => { deleteScheduledMovement(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// TASKS / REMINDERS
// ==========================================
apiRouter.get('/tasks', handle(() => listTasks()));
apiRouter.post('/tasks', handle((req) => createTask(req.body)));
apiRouter.put('/tasks/:id', handle((req) => updateTask(Number(req.params.id), req.body)));
apiRouter.delete('/tasks/:id', handle((req) => { deleteTask(Number(req.params.id)); return { ok: true }; }));

// ==========================================
// SETTINGS & CRONS
// ==========================================
apiRouter.get('/settings', handle(() => getAllSettings()));
apiRouter.put('/settings', handle((req) => {
    const body = req.body as Record<string, unknown>;
    if (body.cron_tasks_expr && !cron.validate(String(body.cron_tasks_expr))) {
        throw new Error('Expresión cron de tareas inválida');
    }
    if (body.cron_cutoff_expr && !cron.validate(String(body.cron_cutoff_expr))) {
        throw new Error('Expresión cron de fecha de corte inválida');
    }
    if (body.cron_scheduled_expr && !cron.validate(String(body.cron_scheduled_expr))) {
        throw new Error('Expresión cron de movimientos programados inválida');
    }
    const updated = updateSettings(body);
    reloadCrons();
    return updated;
}));

// ==========================================
// WHATSAPP STATUS
// ==========================================
apiRouter.get('/whatsapp/status', handle(() => getWhatsAppStatus()));
apiRouter.post('/whatsapp/logout', async (_req: Request, res: Response) => {
    try {
        await logoutWhatsApp();
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: (err as Error).message });
    }
});
