import type { VercelRequest, VercelResponse } from '@vercel/node';
import fs from 'node:fs';
import path from 'node:path';

async function loadTemplateBase64(req: VercelRequest): Promise<string> {
  const candidates = [
    path.join(process.cwd(), 'public', 'pnl-template.jpg'),
    path.join(process.cwd(), 'frontend', 'public', 'pnl-template.jpg'),
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath).toString('base64');
    }
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  if (!host) {
    throw new Error('Could not resolve template image location.');
  }

  const tplRes = await fetch(`${proto}://${host}/pnl-template.jpg`);
  if (!tplRes.ok) {
    throw new Error(`Failed to fetch template image (${tplRes.status})`);
  }
  const buf = Buffer.from(await tplRes.arrayBuffer());
  return buf.toString('base64');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
  }

  const { mult, payout, tier, gameId } = req.body ?? {};
  const cleanMult = String(mult || '1.00x').slice(0, 16);
  const cleanPayout = String(payout || '0.0000').replace(/^\+/, '').slice(0, 20);
  const cleanTier = String(tier || 'BOLD').toUpperCase().slice(0, 16);
  const cleanId = gameId ? ` · #${String(gameId).slice(0, 10)}` : '';

  try {
    const templateBase64 = await loadTemplateBase64(req);
    const model = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';

    const prompt = [
      'Edit this exact PnL share card template image.',
      'Keep the exact same background, colors, lighting, borders, artwork, diamond/vault graphic, font styles, glow effects, and layout.',
      'Do NOT redesign or move any elements. ONLY update the text figures on the left side to these exact values:',
      `- Top title: keep "VELVET VAULT" unchanged`,
      `- Pill/badge label: "VAULT CLEARED · ${cleanTier}${cleanId}"`,
      `- Main giant emerald multiplier: "${cleanMult}"`,
      `- Secondary green payout line: "+${cleanPayout} ETH"`,
      `- Bottom URL: keep "velvet-vault.fun" unchanged`,
      'Render crisp, perfectly spelled typography with no extra words, watermarks, or artifacts.',
    ].join('\n');

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: templateBase64,
                  },
                },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: {
              aspectRatio: '16:9',
            },
          },
        }),
      }
    );

    const payload = await geminiRes.json();
    if (!geminiRes.ok) {
      const msg = payload?.error?.message || `Gemini API error (${geminiRes.status})`;
      return res.status(502).json({ error: msg });
    }

    const parts = payload?.candidates?.[0]?.content?.parts ?? [];
    const imgPart = parts.find((p: any) => p?.inlineData?.data);
    if (!imgPart) {
      return res.status(502).json({ error: 'Gemini did not return an image.' });
    }

    const mime = imgPart.inlineData.mimeType || 'image/png';
    return res.status(200).json({
      image: `data:${mime};base64,${imgPart.inlineData.data}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      error: err?.message || 'Failed to generate PnL card.',
    });
  }
}
