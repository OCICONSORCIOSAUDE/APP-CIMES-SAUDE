import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface GroundingSource {
  title: string;
  uri: string;
  placeId?: string;
  snippets: string[];
}

function getMapsApiKey(): string {
  return (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // 1. Safe runtime Maps API key config endpoint for @vis.gl/react-google-maps
  app.get('/api/maps-config', (_req: Request, res: Response) => {
    const apiKey = getMapsApiKey();
    res.json({ apiKey });
  });

  // 2. Server-side Geocoding proxy (avoids browser CORS issues with Maps Web Services)
  app.post('/api/maps/geocode', async (req: Request, res: Response) => {
    try {
      const rawAddress = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
      if (!rawAddress || rawAddress.length > 240) {
        return res.status(400).json({ error: 'Endereço inválido para geocodificação.' });
      }

      const apiKey = getMapsApiKey();
      if (!apiKey) {
        return res.status(503).json({ error: 'Chave do Google Maps não configurada no servidor.' });
      }

      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', rawAddress);
      url.searchParams.set('region', 'br');
      url.searchParams.set('language', 'pt-BR');
      url.searchParams.set('key', apiKey);

      const upstream = await fetch(url.toString());
      if (upstream.status === 429) {
        return res.status(429).json({ error: 'OVER_QUERY_LIMIT' });
      }

      const data = (await upstream.json()) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat: number; lng: number } };
        }>;
      };

      if (
        data.status === 'OVER_QUERY_LIMIT' ||
        data.status === 'OVER_DAILY_LIMIT' ||
        (data.error_message && /quota|limit|exhausted/i.test(data.error_message))
      ) {
        return res.status(429).json({ error: 'OVER_QUERY_LIMIT' });
      }

      if (data.status !== 'OK' || !data.results || data.results.length === 0) {
        return res.status(404).json({
          error: data.error_message || `Geocodificação sem resultado (${data.status || 'UNKNOWN'}).`,
        });
      }

      const first = data.results[0];
      const loc = first.geometry?.location;
      if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') {
        return res.status(404).json({ error: 'Coordenadas não retornadas pela API.' });
      }

      return res.json({
        lat: loc.lat,
        lng: loc.lng,
        formattedAddress: first.formatted_address || rawAddress,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro interno ao geocodificar endereço.',
      });
    }
  });

  // 3. Server-side Google Maps Grounding with gemini-4-hydrogen
  app.post('/api/maps/grounding', async (req: Request, res: Response) => {
    try {
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const municipio =
        typeof req.body?.municipio === 'string' ? req.body.municipio.trim().slice(0, 80) : 'Salinas';

      if (!rawQuery || rawQuery.length > 400) {
        return res.status(400).json({ error: 'Informe uma consulta geográfica válida (até 400 caracteres).' });
      }

      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!geminiKey) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY não configurada no servidor para Grounding com Google Maps.',
        });
      }

      const lat = typeof req.body?.lat === 'number' && Number.isFinite(req.body.lat) ? req.body.lat : null;
      const lng = typeof req.body?.lng === 'number' && Number.isFinite(req.body.lng) ? req.body.lng : null;

      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt =
        `Você apoia a Central de Regulação e Logística TFD do Consórcio Intermunicipal de Saúde CIMES (Norte de Minas Gerais, referência em ${municipio}/MG). ` +
        `Responda em português brasileiro de forma objetiva, prática e verificável usando dados reais do Google Maps. ` +
        `Consulta: ${rawQuery}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleMaps: {} }],
          ...(lat !== null && lng !== null
            ? {
                toolConfig: {
                  retrievalConfig: {
                    latLng: {
                      latitude: lat,
                      longitude: lng,
                    },
                  },
                },
              }
            : {}),
        },
      });

      const text = response.text || '';
      const rawChunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];

      const sources: GroundingSource[] = [];
      const seenUris = new Set<string>();

      for (const chunk of rawChunks as Array<{
        maps?: {
          uri?: string;
          title?: string;
          placeId?: string;
          placeAnswerSources?: {
            reviewSnippets?: Array<{
              uri?: string;
              title?: string;
              reviewText?: string;
            }>;
          };
        };
      }>) {
        const m = chunk?.maps;
        if (!m?.uri) continue;
        if (seenUris.has(m.uri)) continue;
        seenUris.add(m.uri);

        const snippets = (m.placeAnswerSources?.reviewSnippets || [])
          .map((s) => s.reviewText || s.title || '')
          .filter(Boolean)
          .slice(0, 2);

        sources.push({
          title: m.title || 'Ver local no Google Maps',
          uri: m.uri,
          placeId: m.placeId,
          snippets,
        });
      }

      return res.json({
        text,
        sources,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar Google Maps Grounding.';
      if (/429|quota|RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT/i.test(msg)) {
        return res.status(429).json({ error: 'Cota excedida ao consultar o Google Maps Grounding.' });
      }
      return res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CIMES Conecta 360 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
