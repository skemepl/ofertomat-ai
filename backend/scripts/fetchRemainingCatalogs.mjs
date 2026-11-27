import fs from 'node:fs/promises';
import path from 'node:path';
import pdfParse from 'pdf-parse';

const OUT_DIR = path.resolve(process.cwd(), 'samples', 'pdfs');
const REPORT_PATH = path.resolve(process.cwd(), 'samples', 'extracted_remaining.json');

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.8',
};

const TARGETS = [
  {
    source: 'Blachy Pruszyński',
    category: 'Blachy / Płyty / Obróbki',
    url: 'https://pruszynski.com.pl/cenniki/',
    resolveFromOrigin: false,
    keywords: ['cennik', 'trapez', 'obrob', 'pir', 'blach', '2026', '2025'],
  },
  {
    source: 'Budmat',
    category: 'Rynny / Dachy / Blachy',
    url: 'https://www.budmat.com/pl/strefa-klienta/do-pobrania',
    resolveFromOrigin: false,
    keywords: ['cennik', 'flamingo', 'dachy', 'ryn', 'blach', '2026', '2025'],
  },
  {
    source: 'AKA Szczerbiccy',
    category: 'Instalacje sanitarne i grzewcze',
    url: 'https://aka.pl/pobierz/cenniki-producentow/',
    resolveFromOrigin: true,
    keywords: ['cennik', 'sas', 'kan', 'vaillant', 'viega', 'purmo', '2025', '2026'],
  },
];

async function fetchWithTimeout(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { headers: HEADERS, redirect: 'follow', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&oacute;/g, 'ó')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));
}

function extractPdfLinks(html, pageUrl, resolveFromOrigin) {
  const base = resolveFromOrigin ? new URL(pageUrl).origin + '/' : pageUrl;
  const links = new Set();
  const hrefRegex = /href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi;
  let m;
  while ((m = hrefRegex.exec(html)) !== null) {
    const raw = decodeHtmlEntities(m[1]).trim();
    try {
      const abs = new URL(raw, base).href;
      links.add(abs);
    } catch {
      // ignore
    }
  }
  return Array.from(links);
}

function scoreLink(url, keywords) {
  const lower = decodeURIComponent(url).toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) score += 3;
  }
  if (lower.includes('cennik')) score += 6;
  if (lower.includes('2026')) score += 4;
  if (lower.includes('2025')) score += 2;
  return score;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const results = [];
  const errors = [];

  for (const target of TARGETS) {
    try {
      const res = await fetchWithTimeout(target.url, 20000);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const html = await res.text();
      const pdfLinks = extractPdfLinks(html, target.url, target.resolveFromOrigin);
      console.log(`• ${target.source}: znaleziono ${pdfLinks.length} linków PDF`);

      const ranked = pdfLinks
        .map((u) => ({ url: u, score: scoreLink(u, target.keywords) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      let saved = 0;
      for (const cand of ranked) {
        if (saved >= 2) break;
        try {
          const pdfRes = await fetchWithTimeout(cand.url, 25000);
          if (!pdfRes.ok) throw new Error(`HTTP ${pdfRes.status}`);
          const buf = Buffer.from(await pdfRes.arrayBuffer());
          if (buf.length < 1000 || !buf.subarray(0, 4).equals(Buffer.from('%PDF'))) {
            throw new Error(`Nie jest PDF (${buf.length}B)`);
          }
          const safe = target.source.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
          const fileName = `${safe}_${saved + 1}.pdf`;
          await fs.writeFile(path.join(OUT_DIR, fileName), buf);
          const parsed = await pdfParse(buf);
          const text = (parsed.text || '').replace(/\r\n/g, '\n').trim();
          results.push({
            source: target.source,
            category: target.category,
            url: cand.url,
            fileName,
            sizeBytes: buf.length,
            pages: parsed.numpages || 0,
            textLength: text.length,
            textPreview: text.slice(0, 4500),
          });
          saved++;
          console.log(`  ✔ ${fileName} (${parsed.numpages} str., ${text.length} znaków) <- ${cand.url}`);
        } catch (err) {
          console.log(`  - pominięto ${cand.url}: ${err.message}`);
        }
      }
      if (saved === 0) {
        errors.push({ source: target.source, url: target.url, error: 'Nie udało się pobrać żadnego PDF z wykrytych linków' });
      }
    } catch (err) {
      errors.push({ source: target.source, url: target.url, error: err.message });
      console.log(`✖ ${target.source}: ${err.message}`);
    }
  }

  await fs.writeFile(REPORT_PATH, JSON.stringify({ fetchedAt: new Date().toISOString(), results, errors }, null, 2));
  console.log(`\nZakończono: ${results.length} pobranych PDF-ów, ${errors.length} błędów.`);
}

main();
