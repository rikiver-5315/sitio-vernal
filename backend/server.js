import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { analyzeCase } from './utils/ai.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
// El "Origin" que envía el navegador es SOLO protocolo+dominio, sin ruta
// (ej. "https://rikiver-5315.github.io", nunca "https://rikiver-5315.github.io/sitio-vernal").
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://rikiver-5315.github.io';

// Seguridad y confianza en proxy (Render está detrás de un proxy → req.ip real)
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());

// Middleware
app.use(express.json({ limit: '16kb' })); // techo de tamaño de body
app.use(cors({
  origin: FRONTEND_URL,
  methods: ['GET', 'POST'],
  credentials: false
}));

// Rate limit por IP (defensa en capas — funciona SIN Redis).
// Frena el abuso económico del endpoint de IA (VULN-01).
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,       // 1 minuto
  max: 10,                   // 10 solicitudes por IP por minuto
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded', message: 'Demasiadas solicitudes. Esperá un minuto e intentá de nuevo.' }
});
app.use('/api/', apiLimiter);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Tope de análisis de IA: 5 por IP cada 24 horas. Solo cuentan los exitosos.
// El contador vive en memoria: se reinicia si el servidor se reinicia.
const DAILY_LIMIT = 5;
const dailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: DAILY_LIMIT,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Rate limit exceeded',
    message: `Ya usaste tus ${DAILY_LIMIT} análisis. Podés volver a intentar en 24 horas.`
  }
});

// Analysis endpoint
app.post('/api/analyze-case', dailyLimiter, async (req, res) => {
  try {
    const { facts } = req.body;

    // Validate input
    if (!facts || typeof facts !== 'string') {
      return res.status(400).json({ error: 'Invalid facts parameter' });
    }

    if (facts.length < 80 || facts.length > 1500) {
      return res.status(400).json({ error: 'Facts must be between 80 and 1500 characters' });
    }

    // Analyze case
    const analysis = await analyzeCase(facts);

    // Return HTML
    res.json({
      success: true,
      html: analysis.html,
      data: analysis.data
    });

  } catch (error) {
    // El detalle queda SOLO en los logs de Render, nunca se filtra al cliente
    console.error('Error analyzing case:', error);
    res.status(500).json({
      error: 'Analysis failed',
      message: 'No pudimos procesar tu análisis. Intenta de nuevo en unos minutos.'
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`✓ Server running on port ${PORT}`);
  console.log(`✓ CORS enabled for: ${FRONTEND_URL}`);
});
