import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { GoogleGenerativeAI } from '@google/generative-ai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());

// Load seed excuses
const seedExcuses = JSON.parse(
  readFileSync(join(__dirname, 'seed_excuses.json'), 'utf-8')
);

// Rate limiting
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120, // 120 requests per minute per IP
  message: {
    error: 'Too many requests, please try again later.',
    excuse: "I'm rate-limited right now, can't generate more excuses at the moment."
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/excuse', limiter);

// Initialize Gemini client if API key is provided
let gemini = null;
let lastLlmError = null;
if (process.env.GEMINI_API_KEY) {
  gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
}

// Valid contexts, urgencies, and tones
const VALID_CONTEXTS = ['office', 'exam', 'family', 'relationship', 'tech', 'delivery', 'meeting'];
const VALID_URGENCIES = ['low', 'medium', 'high'];
const VALID_TONES = ['professional', 'casual', 'funny', 'desperate'];

// Get random excuse from seed data
function getRandomSeedExcuse(context, urgency, tone) {
  const normalizedContext = context || 'office';
  const normalizedUrgency = urgency || 'medium';
  const normalizedTone = tone || 'casual';

  if (
    seedExcuses[normalizedContext] &&
    seedExcuses[normalizedContext][normalizedTone] &&
    seedExcuses[normalizedContext][normalizedTone][normalizedUrgency]
  ) {
    const excuses = seedExcuses[normalizedContext][normalizedTone][normalizedUrgency];
    return excuses[Math.floor(Math.random() * excuses.length)];
  }

  // Fallback to any available excuse
  for (const ctx of VALID_CONTEXTS) {
    for (const t of VALID_TONES) {
      for (const u of VALID_URGENCIES) {
        if (seedExcuses[ctx]?.[t]?.[u]?.length > 0) {
          const excuses = seedExcuses[ctx][t][u];
          return excuses[Math.floor(Math.random() * excuses.length)];
        }
      }
    }
  }

  return "I'm unable to generate an excuse at this time.";
}

// Get example excuses to guide generation style
function getSeedExamples(context, urgency, tone, maxExamples = 5) {
  const examples = [];

  const ctxs = [context, ...VALID_CONTEXTS.filter((c) => c !== context)];
  const tones = [tone, ...VALID_TONES.filter((t) => t !== tone)];
  const urgencies = [urgency, ...VALID_URGENCIES.filter((u) => u !== urgency)];

  for (const ctx of ctxs) {
    if (!seedExcuses[ctx]) continue;
    for (const tn of tones) {
      if (!seedExcuses[ctx][tn]) continue;
      for (const ur of urgencies) {
        const list = seedExcuses[ctx][tn][ur];
        if (Array.isArray(list)) {
          for (const ex of list) {
            examples.push({ context: ctx, tone: tn, urgency: ur, text: ex });
            if (examples.length >= maxExamples) {
              return examples;
            }
          }
        }
      }
    }
  }

  return examples;
}

// Track recent excuses to avoid repeats
const LAST_EXCUSES = [];
const MAX_HISTORY = 30;

function rememberExcuse(excuse) {
  if (!excuse) return;
  LAST_EXCUSES.push(excuse.toLowerCase());
  if (LAST_EXCUSES.length > MAX_HISTORY) {
    LAST_EXCUSES.shift();
  }
}

function isRecentExcuse(excuse) {
  if (!excuse) return false;
  return LAST_EXCUSES.includes(excuse.toLowerCase());
}

// Build the prompt with example excuses for style reference
function buildPrompt(context, urgency, tone, examples = []) {
  const uniquenessToken = Math.random().toString(36).slice(2);

  const examplesBlock =
    examples.length > 0
      ? `Here are some example excuses for inspiration (DO NOT copy or rephrase them, they are only style guidance):\n\n${examples
          .map(
            (ex, i) =>
              `${i + 1}. [${ex.context}/${ex.urgency}/${ex.tone}] "${ex.text}"`
          )
          .join('\n')}\n\n`
      : '';

  return `You are an excuse generator. Generate ONE short, fresh, unique excuse that has likely never been written before.

Context: ${context || 'general'}
Urgency: ${urgency || 'medium'}
Tone: ${tone || 'casual'}

${examplesBlock}Rules:
${examples.length > 0 ? '- Do NOT reuse, copy, or lightly rephrase any of the example excuses above.\n' : ''}
- Sound human and natural
- No emojis
- 1–2 sentences maximum
- Be creative and specific to the situation (avoid generic clichés)
- Match the context, urgency level, and tone
- No explanations or meta-commentary, just the excuse
- Add a small, vivid detail that makes the excuse feel unique
- Use slightly different wording every time, even for similar inputs

Uniqueness seed: ${uniquenessToken}

Now generate the excuse:`;
}

// Generate excuse using LLM
async function generateLLMExcuse(context, urgency, tone) {
  if (!gemini) {
    return null;
  }

  try {
    lastLlmError = null;

    const model = gemini.getGenerativeModel({
      model: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      systemInstruction:
        'You are a creative excuse generator. Generate short, natural-sounding excuses that match the given context, urgency, and tone. Return only the excuse, no explanations or meta-commentary.',
      generationConfig: {
        temperature: 1.1,
        maxOutputTokens: 120,
        topP: 0.95,
        topK: 40,
      },
    });

    const examples = getSeedExamples(context, urgency, tone, 6);
    const prompt = buildPrompt(context, urgency, tone, examples);

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const excuse = response.text()?.trim();

    if (excuse) {
      const cleaned = excuse.replace(/^["']|["']$/g, '');
      if (!isRecentExcuse(cleaned)) {
        rememberExcuse(cleaned);
      }
      return cleaned;
    }
    return null;
  } catch (error) {
    console.error('LLM generation error:', error?.message || error);
    lastLlmError = error?.message || String(error);
    return null;
  }
}

// Main excuse endpoint
app.get('/excuse', async (req, res) => {
  try {
    const { context, urgency, tone, useSeed } = req.query;

    const normalizedContext = context && VALID_CONTEXTS.includes(context.toLowerCase())
      ? context.toLowerCase()
      : VALID_CONTEXTS[Math.floor(Math.random() * VALID_CONTEXTS.length)];

    const normalizedUrgency = urgency && VALID_URGENCIES.includes(urgency.toLowerCase())
      ? urgency.toLowerCase()
      : VALID_URGENCIES[Math.floor(Math.random() * VALID_URGENCIES.length)];

    const normalizedTone = tone && VALID_TONES.includes(tone.toLowerCase())
      ? tone.toLowerCase()
      : VALID_TONES[Math.floor(Math.random() * VALID_TONES.length)];

    let excuse = null;

    if (useSeed !== 'true' && gemini) {
      excuse = await generateLLMExcuse(normalizedContext, normalizedUrgency, normalizedTone);
    }

    if (!excuse) {
      excuse = getRandomSeedExcuse(normalizedContext, normalizedUrgency, normalizedTone);
    }

    res.json({
      excuse,
      context: normalizedContext,
      urgency: normalizedUrgency,
      tone: normalizedTone,
      source: excuse && gemini && useSeed !== 'true' ? 'llm' : 'seed',
      llmModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      llmError: lastLlmError,
    });
  } catch (error) {
    console.error('Error generating excuse:', error);
    res.status(500).json({
      error: 'Failed to generate excuse',
      excuse: "I'm having technical difficulties generating excuses right now.",
      llmModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      llmError: error?.message || String(error),
    });
  }
});

// Random excuse endpoint (no parameters)
app.get('/excuse/random', async (req, res) => {
  try {
    const context = VALID_CONTEXTS[Math.floor(Math.random() * VALID_CONTEXTS.length)];
    const urgency = VALID_URGENCIES[Math.floor(Math.random() * VALID_URGENCIES.length)];
    const tone = VALID_TONES[Math.floor(Math.random() * VALID_TONES.length)];

    let excuse = null;

    if (gemini) {
      excuse = await generateLLMExcuse(context, urgency, tone);
    }

    if (!excuse) {
      excuse = getRandomSeedExcuse(context, urgency, tone);
    }

    res.json({
      excuse,
      context,
      urgency,
      tone,
      source: excuse && gemini ? 'llm' : 'seed',
      llmModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      llmError: lastLlmError,
    });
  } catch (error) {
    console.error('Error generating random excuse:', error);
    res.status(500).json({
      error: 'Failed to generate excuse',
      excuse: "I'm having technical difficulties generating excuses right now.",
      llmModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
      llmError: error?.message || String(error),
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    llmAvailable: gemini !== null,
    llmProvider: gemini ? 'Gemini' : 'None',
    timestamp: new Date().toISOString(),
  });
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    service: 'Excuse-as-a-Service',
    version: '1.0.0',
    endpoints: {
      '/excuse': 'Generate context-aware excuse (supports context, urgency, tone query params)',
      '/excuse/random': 'Generate completely random excuse',
      '/health': 'Health check',
    },
    example: '/excuse?context=office&urgency=high&tone=professional',
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Excuse-as-a-Service running on http://localhost:${PORT}`);
  console.log(`📝 LLM: ${gemini ? 'Enabled (Google Gemini)' : 'Disabled (using seed data only)'}`);
  console.log(`💡 Set GEMINI_API_KEY to enable LLM-generated excuses`);
});

