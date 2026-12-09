import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { checkGeminiModelAvailability } from './server/ai/geminiService';
import { createApp } from './server/app';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const { app } = createApp();

  // Verify configured Gemini model against live model list at startup (non-blocking)
  void checkGeminiModelAvailability();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MedGrid Intelligence server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MedGrid server:', err);
  process.exit(1);
});
