import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env } from './config/env';
import { initDatabase } from './db/database';
import { apiRouter } from './routes/api';
import { reloadCrons } from './services/cronService';
import { startWhatsAppBot } from './services/whatsappService';

async function bootstrap(): Promise<void> {
    initDatabase();
    reloadCrons();

    const app = express();
    app.set('trust proxy', 1);

    app.use(
        helmet({
            contentSecurityPolicy: false,
        })
    );
    app.use(cookieParser());
    app.use(express.json({ limit: '1mb' }));

    app.get('/health', (_req, res) => {
        res.json({ status: 'ok', time: new Date().toISOString() });
    });

    app.use('/api', apiRouter);

    const publicDir = path.resolve(process.cwd(), 'public');
    app.use(express.static(publicDir));

    app.get('*', (_req, res) => {
        res.sendFile(path.join(publicDir, 'index.html'));
    });

    app.listen(env.port, () => {
        console.log(`[Server] Admin Panel corriendo en http://localhost:${env.port}`);
    });

    startWhatsAppBot().catch((err) => {
        console.error('[WhatsApp] Error al iniciar bot:', err);
    });
}

bootstrap().catch((err) => {
    console.error('[Fatal]', err);
    process.exit(1);
});
