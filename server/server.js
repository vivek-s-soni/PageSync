import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import documentRoutes from './routes/documentRoutes.js';
import { getStorageDir } from './services/documentService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 5200);

// Ensure persistent storage folder exists on startup
const storageDir = getStorageDir();
fs.mkdirSync(storageDir, { recursive: true });

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true,
    credentials: true,
  })
);
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    storageDir,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/documents', documentRoutes);

// Serve production frontend build if present
const clientDist = path.resolve(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// 404 handler for unknown API routes
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Centralized JSON error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File exceeds maximum allowed size (${process.env.MAX_FILE_SIZE_MB || 50} MB).`
        : `Upload error: ${err.message}`;
    return res.status(400).json({ error: message });
  }

  const status = err.status || 500;
  const message = err.message || 'An unexpected server error occurred.';
  if (status >= 500) {
    console.error('[Server Error]', err);
  }
  return res.status(status).json({ error: message });
});

app.listen(PORT, () => {
  console.log(`DOCX Review Server running on http://localhost:${PORT}`);
  console.log(`Persistent storage directory: ${storageDir}`);
});
