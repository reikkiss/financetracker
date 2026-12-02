import 'dotenv/config';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
}

function getAiErrorStatus(err: any): number {
  const status = Number(err?.status || err?.code);
  // NEVER send 502, 503, or 504 because Nginx proxy_intercept_errors on converts them into warmup.html!
  if (status === 502 || status === 503 || status === 504 || status >= 500) return 200;
  if (status >= 400 && status < 500) return status;
  const msg = String(err?.message || '').toUpperCase();
  if (msg.includes('API_KEY_INVALID') || msg.includes('INVALID_ARGUMENT')) return 400;
  if (msg.includes('PERMISSION_DENIED')) return 403;
  if (msg.includes('NOT_FOUND')) return 404;
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) return 429;
  return 200;
}

async function startServer() {
  const app = express();

  app.use((req, res, next) => {
    const origin = req.headers.origin || '*';
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE, PATCH');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.headers['access-control-request-private-network']) {
      res.header('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'finance-tracker-api' });
  });

  // Statement Parser Endpoint using Gemini API (supports PDF, images, CSV, TXT)
  app.post('/api/ai/parse-statement', async (req, res) => {
    const { fileDataBase64, mimeType, fileName, textContent, availableCategories, currency } = req.body || {};

    if (!fileDataBase64 && !textContent) {
      return res.status(400).json({ ok: false, error: 'No statement file or text provided.' });
    }

    if (fileDataBase64 && mimeType === 'application/pdf' && !textContent) {
      const pdfBytes = Buffer.from(fileDataBase64, 'base64');
      if (pdfBytes.includes('/Encrypt')) {
        return res.status(400).json({
          ok: false,
          error: 'This PDF statement is password-protected. Please unlock it in the browser first.'
        });
      }
    }

    // Stream HTTP 200 JSON headers immediately and send whitespace keepalives every 3s
    // so reverse proxies (Nginx/Cloud Run) never time out with a 504 HTML page on large statements.
    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.flushHeaders();

    const keepAliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        try {
          res.write(' ');
        } catch {
          // ignore write errors if client closed
        }
      }
    }, 3000);

    try {
      const ai = getAiClient();
      const categoriesList = Array.isArray(availableCategories) && availableCategories.length > 0
        ? availableCategories.join(', ')
        : 'Salary, Freelance, Groceries, Housing, Subscriptions, Transport, Dining, Entertainment, Utilities, Business, Shopping, Other';

      const buildPromptText = (chunkHint = '') => `Extract ALL financial transactions from this bank or credit card statement (${fileName || 'statement'})${chunkHint}.
User's preferred categories: ${categoriesList}.
User's default currency: ${currency || 'USD'}.

Instructions:
1. Extract every single transaction line item accurately. Do NOT skip transactions and do NOT invent or fabricate transactions that are not in the document.
2. For each transaction:
   - title: Clean, readable merchant/description (max 100 chars).
   - amount: Positive decimal number (do not include currency symbols or minus signs; use the 'type' field to denote income vs expense).
   - type: 'income' for deposits, salary, credits, refunds, transfers in, or cashbacks; 'expense' for purchases, debits, withdrawals, interest charges, fees, or payments made.
   - category: Best matching category from the user's categories list (${categoriesList}), or a concise category name if none match.
   - date: Date formatted strictly as YYYY-MM-DD. If the statement omits the year on line items, infer the year from the statement header/period, or default to the current year ${new Date().getFullYear()}.
   - notes: Optional brief detail such as reference number, location, or foreign amount (max 150 chars).
   - isLoanPayment: true if this transaction appears to be a credit card payment, abono, or loan installment payment; otherwise false.
3. Also extract detectedAccountName (e.g. bank/card name if visible, or empty string) and statementPeriod (e.g. "Oct 2026", or empty string).`;

      const baseSchemaConfig = {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedAccountName: {
              type: Type.STRING,
              description: 'Detected bank or credit card account name, or empty string.'
            },
            statementPeriod: {
              type: Type.STRING,
              description: 'Detected statement period or month/year, or empty string.'
            },
            transactions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  amount: { type: Type.NUMBER },
                  type: { type: Type.STRING, enum: ['income', 'expense'] },
                  category: { type: Type.STRING },
                  date: { type: Type.STRING },
                  notes: { type: Type.STRING },
                  isLoanPayment: { type: Type.BOOLEAN }
                },
                required: ['title', 'amount', 'type', 'category', 'date', 'isLoanPayment']
              }
            }
          },
          required: ['transactions']
        }
      };

      const callWithTimeout = async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
        let timer: NodeJS.Timeout | undefined;
        try {
          return await Promise.race([
            promise,
            new Promise<T>((_resolve, reject) => {
              timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
            })
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      };

      const runExtractionParts = async (parts: any[], preferFastTextModel: boolean) => {
        const primaryModel = preferFastTextModel ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
        const fallbackModel = preferFastTextModel ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';

        const makeConfig = (modelName: string) =>
          modelName === 'gemini-4-hydrogen'
            ? { ...baseSchemaConfig, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : baseSchemaConfig;

        let resp: any;
        try {
          resp = await callWithTimeout(
            ai.models.generateContent({
              model: primaryModel,
              contents: [{ role: 'user', parts }],
              config: makeConfig(primaryModel)
            }),
            22000,
            primaryModel
          );
        } catch (primaryErr: any) {
          console.warn(`Statement parser ${primaryModel} failed (${primaryErr?.message}), trying ${fallbackModel}...`);
          resp = await callWithTimeout(
            ai.models.generateContent({
              model: fallbackModel,
              contents: [{ role: 'user', parts }],
              config: makeConfig(fallbackModel)
            }),
            28000,
            fallbackModel
          );
        }

        const rawJson = (resp?.text ?? '{}')
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        return JSON.parse(rawJson || '{}');
      };

      let detectedAccountName = '';
      let statementPeriod = '';
      let rawTransactions: any[] = [];

      if (textContent) {
        const lines = String(textContent)
          .slice(0, 180000)
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(Boolean);

        const CHUNK_SIZE = 75;
        if (lines.length <= CHUNK_SIZE + 20) {
          const parsed = await runExtractionParts(
            [
              { text: `Statement extracted text / CSV content:\n\n${lines.join('\n')}` },
              { text: buildPromptText() }
            ],
            true
          );
          detectedAccountName = parsed.detectedAccountName || '';
          statementPeriod = parsed.statementPeriod || '';
          rawTransactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
        } else {
          // Split large extracted statements into manageable chunks (preserving non-transaction header lines for bank/year context)
          const headerContext = lines
            .slice(0, 25)
            .filter(l => !/\d+[.,]\d{2}\b/.test(l))
            .slice(0, 12)
            .join('\n');
          const chunks: string[] = [];
          for (let start = 0; start < lines.length; start += CHUNK_SIZE) {
            const slice = lines.slice(start, start + CHUNK_SIZE).join('\n');
            chunks.push(
              start === 0 || !headerContext
                ? slice
                : `Statement header info (bank name and period/year context only):\n${headerContext}\n\nTransactions section:\n${slice}`
            );
          }

          // Process chunks with concurrency limit of 3
          const chunkResults: any[] = new Array(chunks.length);
          let cursor = 0;
          const worker = async () => {
            while (cursor < chunks.length) {
              const idx = cursor++;
              chunkResults[idx] = await runExtractionParts(
                [
                  { text: `Statement extracted text / CSV content (part ${idx + 1}/${chunks.length}):\n\n${chunks[idx]}` },
                  { text: buildPromptText(` (part ${idx + 1} of ${chunks.length})`) }
                ],
                true
              );
            }
          };
          await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, () => worker()));

          for (const cr of chunkResults) {
            if (!detectedAccountName && cr?.detectedAccountName) detectedAccountName = cr.detectedAccountName;
            if (!statementPeriod && cr?.statementPeriod) statementPeriod = cr.statementPeriod;
            if (Array.isArray(cr?.transactions)) {
              rawTransactions.push(...cr.transactions);
            }
          }
        }
      } else {
        const parsed = await runExtractionParts(
          [
            {
              inlineData: {
                mimeType,
                data: fileDataBase64
              }
            },
            { text: buildPromptText() }
          ],
          false
        );
        detectedAccountName = parsed.detectedAccountName || '';
        statementPeriod = parsed.statementPeriod || '';
        rawTransactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
      }

      const cleanTransactions = rawTransactions
        .map((t: any) => ({
          title: String(t.title || 'Transaction').slice(0, 180),
          amount: Math.abs(Number(t.amount) || 0),
          type: t.type === 'income' ? 'income' : 'expense',
          category: String(t.category || 'Other').slice(0, 45),
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(t.date || '')) ? String(t.date) : new Date().toISOString().split('T')[0],
          notes: String(t.notes || '').slice(0, 400),
          isLoanPayment: Boolean(t.isLoanPayment)
        }))
        .filter((t: any) => t.amount > 0);

      res.end(
        JSON.stringify({
          ok: true,
          detectedAccountName,
          statementPeriod,
          transactions: cleanTransactions
        })
      );
    } catch (err: any) {
      let readableMsg = err?.message || 'Failed to parse statement file.';
      try {
        const inner = JSON.parse(readableMsg);
        if (inner?.error?.message) readableMsg = inner.error.message;
      } catch {
        // leave readableMsg as is
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ ok: false, error: readableMsg }));
      }
    } finally {
      clearInterval(keepAliveTimer);
    }
  });

  // AI Financial Insights Endpoint using Gemini API
  app.post('/api/ai/advice', async (req, res) => {
    try {
      const { prompt, financialContext } = req.body || {};
      const userName = financialContext?.user?.name || financialContext?.user?.displayName || 'User';
      const userQuestion = typeof prompt === 'string' && prompt.trim()
        ? prompt.trim()
        : 'Give me a comprehensive financial health review and 3 concrete recommendations based on my accounts, credit cards, budgets, and recent transactions.';

      const ai = getAiClient();

      const contextText = financialContext
        ? JSON.stringify(financialContext, null, 2)
        : 'No ledger snapshot was provided.';

      const systemInstruction = `You are a Principal Financial Advisor tailored specifically for personal multi-account wealth and debt management (Dominican Republic RD$ and US$ dual-currency accounts, credit card cutoff/due cycles, loans, and cashflow).
Tone: Direct, encouraging, highly analytical, human, and Apple-grade precision.
Rules:
1. ADDRESS THE USER PERSONALLY: Greet the user by their display name (e.g., "Hola ${userName}," or "Hello ${userName},").
2. ADAPT LANGUAGE AUTOMATICALLY: If the prompt is in Spanish or the financial context is in RD$/Spanish, respond in crisp, professional Dominican/Latin-American Spanish. If in English, respond in English.
3. GROUNDED IN ACTUAL DATA: Reference their EXACT numbers, account names, cards, limits, and categories from their snapshot. Never invent imaginary figures or placeholders. If the user has $0 or few transactions yet, warmly acknowledge their setup state and guide them on their first 3 personalized steps.
4. STRUCTURED SECTIONS:
   - 🎯 **Diagnóstico de Salud Financiera** (Cashflow, liquid cash vs debt exposure, savings rate)
   - 💳 **Estrategia de Tarjetas y Crédito** (Specific card names, utilization %, golden rule cutoff/due dates, cuotas/diferidos)
   - 📊 **Patrones de Gasto Clave** (Top spending categories, pending flotantes)
   - 🚀 **Plan de Acción (3 Pasos Concretos)** (Specific, prioritized, numbered action items for this month)
5. Keep the response crisp, highly readable with bullet points and bold amounts (max ~350-400 words).`;

      const userContentText = `Financial Snapshot for ${userName}:\n${contextText}\n\nUser Question / Request:\n${userQuestion}`;

      let adviceText = '';
      const primaryModel = 'gemini-4-hydrogen';
      const fallbackModel = 'gemini-3.1-flash-lite';

      try {
        const response = await ai.models.generateContent({
          model: primaryModel,
          contents: [{ role: 'user', parts: [{ text: userContentText }] }],
          config: { systemInstruction }
        });
        adviceText = (response.text ?? '').trim();
      } catch (primaryErr: any) {
        console.warn(`Primary model ${primaryModel} failed (${primaryErr?.message}), trying fallback model ${fallbackModel}...`);
        const fallbackResp = await ai.models.generateContent({
          model: fallbackModel,
          contents: [{ role: 'user', parts: [{ text: userContentText }] }],
          config: { systemInstruction }
        });
        adviceText = (fallbackResp.text ?? '').trim();
      }

      if (!adviceText) {
        return res.status(200).json({
          ok: false,
          error: 'The AI model returned an empty response. Please try again with a specific question.'
        });
      }

      res.json({ ok: true, advice: adviceText });
    } catch (err: any) {
      console.error('AI Advice Error:', err);
      // Send 200 with ok: false so Nginx proxy_intercept_errors on does not convert into warmup.html
      res.status(200).json({
        ok: false,
        error: err?.message || 'Unable to generate financial insights at this moment. Please try again.'
      });
    }
  });

  // Vite integration
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
    });
  }

  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
