import fs from 'node:fs/promises';
import path from 'node:path';
import pdfParse from 'pdf-parse';

const OUT_DIR = path.resolve(process.cwd(), 'samples', 'pdfs');
const REPORT_PATH = path.resolve(process.cwd(), 'samples', 'extracted_catalogs.json');

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.8',
};

const DIRECT_PDFS = [
  {
    source: 'Alfapanel',
    category: 'Płyty warstwowe',
    url: 'https://alfapanel.com.pl/pl/p/file/426da238bb16dc98a246629a7dcb1236/Ulotkacennik-plyty-warstwowe-2.pdf',
    fileName: 'alfapanel_plyty_warstwowe.pdf',
  },
  {
    source: 'Instal-Elektro',
    category: 'Usługi elektryczne',
    url: 'https://instal-elektro.com.pl/wp-content/uploads/2023/06/cennik.pdf',
    fileName: 'instal_elektro_cennik.pdf',
  },
];

const DISCOVERY_PAGES = [
  {
    source: 'Blachy Pruszyński',
    category: 'Płyty warstwowe / Blachy',
    url: 'https://pruszynski.com.pl/pobierz/',
    keywords: ['cennik', 'pir', 'plyt', 'płyt', 'warstwow', 'blach'],
  },
  {
    source: 'Ruukki Polska',
    category: 'Płyty warstwowe',
    url: 'https://www.ruukki.com/pol/building-envelopes/wsparcie/wsparcie-plyty-warstwowe/katalogi',
    keywords: ['plyt', 'płyt', 'panel', 'pir', 'katalog', 'sp2', 'warstwow'],
  },
  {
    source: 'Budmat',
    category: 'Rynny / Blachy / Konstrukcje',
    url: 'https://www.budmat.com/pl/do-pobrania',
    keywords: ['cennik', 'ryn', 'blach', 'konstruk', '2025', '2026'],
  },
  {
    source: 'ZPH Krzaczek',
    category: 'Konstrukcje stalowe',
    url: 'https://krzaczek.eu/produkty/konstrukcje-stalowe/',
    keywords: ['cennik', 'katalog', 'konstruk', 'stal'],
  },
  {
    source: 'Klimazbyt',
    category: 'HVAC',
    url: 'https://klimazbyt.pl/pliki-do-pobrania',
    keywords: ['cennik', 'samsung', 'mitsubishi', 'rotenso', 'daikin', '2025', '2026'],
  },
  {
    source: 'AKA Szczerbiccy',
    category: 'Instalacje sanitarne i grzewcze',
    url: 'https://aka.pl/pobierz/cenniki-producentow/',
    keywords: ['cennik', '2025', '2026', 'grzew', 'sanitar', 'rur', 'pomp'],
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

function extractPdfLinks(html, baseUrl) {
  const links = new Map();
  const hrefRegex = /href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi;
  let match;
  while ((match = hrefRegex.exec(html)) !== null) {
    try {
      const abs = new URL(match[1], baseUrl).href;
      if (!links.has(abs)) {
        links.set(abs, abs);
      }
    } catch {
      // ignore invalid url
    }
  }
  return Array.from(links.keys());
}

function scoreLink(url, keywords) {
  const lower = decodeURIComponent(url).toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) score += 3;
  }
  if (lower.includes('cennik')) score += 5;
  if (lower.includes('2026')) score += 4;
  if (lower.includes('2025')) score += 2;
  return score;
}

async function downloadAndParsePdf(entry) {
  const res = await fetchWithTimeout(entry.url, 25000);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const contentType = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000 || (!contentType.includes('pdf') && !buf.subarray(0, 4).equals(Buffer.from('%PDF')))) {
    throw new Error(`Nieprawidłowy PDF (content-type: ${contentType}, size: ${buf.length})`);
  }

  const filePath = path.join(OUT_DIR, entry.fileName);
  await fs.writeFile(filePath, buf);

  let text = '';
  let pages = 0;
  try {
    const parsed = await pdfParse(buf);
    text = (parsed.text || '').replace(/\r\n/g, '\n').trim();
    pages = parsed.numpages || 0;
  } catch (err) {
    text = `[PDF_PARSE_ERROR: ${err.message}]`;
  }

  return {
    source: entry.source,
    category: entry.category,
    url: entry.url,
    fileName: entry.fileName,
    sizeBytes: buf.length,
    pages,
    textLength: text.length,
    textPreview: text.slice(0, 4500),
  };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const results = [];
  const errors = [];

  console.log('=== 1. Pobieranie bezpośrednich plików PDF ===');
  for (const item of DIRECT_PDFS) {
    try {
      const parsed = await downloadAndParsePdf(item);
      results.push(parsed);
      console.log(`✔ ${item.source}: ${item.fileName} (${parsed.pages} str., ${parsed.textLength} znaków)`);
    } catch (err) {
      errors.push({ source: item.source, url: item.url, error: err.message });
      console.log(`✖ ${item.source}: ${err.message}`);
    }
  }

  console.log('\n=== 2. Skanowanie stron producentów i hurtowni ===');
  for (const page of DISCOVERY_PAGES) {
    try {
      const res = await fetchWithTimeout(page.url, 20000);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const html = await res.text();
      const pdfLinks = extractPdfLinks(html, page.url);
      console.log(`• ${page.source}: znaleziono ${pdfLinks.length} linków PDF`);

      if (pdfLinks.length === 0) {
        errors.push({
          source: page.source,
          url: page.url,
          error: 'Brak bezpośrednich linków .pdf w statycznym HTML (może ładować się przez JS/API)',
        });
        continue;
      }

      const ranked = pdfLinks
        .map((url) => ({ url, score: scoreLink(url, page.keywords) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 2);

      let idx = 1;
      for (const candidate of ranked) {
        const safeSource = page.source
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '');
        const fileName = `${safeSource}_${idx++}.pdf`;
        try {
          const parsed = await downloadAndParsePdf({
            source: page.source,
            category: page.category,
            url: candidate.url,
            fileName,
          });
          results.push(parsed);
          console.log(
            `  ✔ Pobrano ${fileName} (${parsed.pages} str., ${parsed.textLength} znaków) <- ${candidate.url}`
          );
        } catch (err) {
          errors.push({ source: page.source, url: candidate.url, error: err.message });
          console.log(`  ✖ Błąd PDF (${candidate.url}): ${err.message}`);
        }
      }
    } catch (err) {
      errors.push({ source: page.source, url: page.url, error: err.message });
      console.log(`✖ ${page.source}: ${err.message}`);
    }
  }

  await fs.writeFile(REPORT_PATH, JSON.stringify({ fetchedAt: new Date().toISOString(), results, errors }, null, 2));
  console.log(`\nZapisano raport do: ${REPORT_PATH}`);
  console.log(`Sukces: ${results.length} PDF-ów | Błędy/Uwagi: ${errors.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
