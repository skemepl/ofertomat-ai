# OfertoMat AI

> **B2B Procurement Intelligence & Automated Supplier Quote Comparison Platform**
> Built by Hunchos Software — TypeScript monorepo (`React 19` + `Fastify` + `Prisma/MariaDB` + `LLM Structured Outputs`)

**OfertoMat AI** automates the most time-consuming bottleneck in construction, HVAC, electrical, and industrial procurement: ingesting unstructured supplier quotes (**PDF, XLSX, CSV, raw emails**), normalizing heterogeneous line items and units into a unified schema, converting foreign currencies via the **National Bank of Poland (NBP) API**, and computing the **Optimal Split-Order Basket** with live client margin quoting.

---

## Architecture Overview

```mermaid
flowchart LR
    A["Multi-Source Dropzone<br/>(PDF, XLSX, CSV, Email)"] --> B["Document Extractor<br/>(pdf-parse / SheetJS)"]
    B --> C["AI Normalizer<br/>(OpenAI Structured Outputs<br/>+ Deterministic Fallback)"]
    C --> D["NBP FX Service<br/>(EUR/USD/GBP -> PLN Cache)"]
    C --> E["Product Matcher & Unit Engine<br/>(SKU + Fuzzy + Embeddings<br/>+ Pack-to-m2 Conversion)"]
    D --> F[("MariaDB / Prisma<br/>Projects, Offers, SKU Price History")]
    E --> F
    F --> G["Comparison Matrix UI<br/>(React 19 + TanStack Table v8)"]
    G --> H["Exports<br/>(ExcelJS XLSX + PDFKit Client Quote)"]
```

---

## Core Engineering Highlights

- **Strict LLM Structured Outputs (`json_schema`, `strict: true`):**
  Every document is extracted into a Zod-validated schema ([`extraction.schema.ts`](backend/src/schemas/extraction.schema.ts)) containing normalized product names, SKUs, quantities, units, net prices, VAT, availability, lead times, and detected packaging dimensions — with an automatic deterministic fallback parser when `OPENAI_API_KEY` is omitted.
- **Domain-Aware Fuzzy Matching & Unit Conversion:**
  [`productMatcher.ts`](backend/src/services/productMatcher.ts) aligns synonymous supplier names (e.g. *"Panel ścienny 10cm antracyt"* ↔ *"Płyta warstwowa PIR 100mm RAL7016"*) using domain synonym normalization, hard technical-dimension guards (`100mm` never matches `120mm`), Jaccard + Sørensen–Dice similarity, and optional OpenAI Embeddings cosine similarity. Automatically converts package/box prices into comparable base units (`OPAK` → `M2` or `SZT`).
- **Live NBP Exchange Rate Integration:**
  [`nbpService.ts`](backend/src/services/nbpService.ts) fetches official Table A mid rates from `api.nbp.pl` and caches them in MariaDB (`ExchangeRate`) to normalize EUR/USD/GBP quotes into PLN.
- **Interactive Comparison Matrix (`ComparisonMatrix.tsx`):**
  Built with `@tanstack/react-table` v8:
  - Highlights lowest available net price per row in green; flags out-of-stock, long lead-time, and low-confidence parsing cells in amber/red.
  - **Optimal Basket (Split Order)** mode computes exact savings vs. highest and average offers and breaks down purchase totals per supplier.
  - **Live Margin Calculator** (`%` or fixed `PLN`, global + per-row overrides) calculates net/gross client quotes and net profit in real time.
  - **Inline Cell Editing** lets procurement engineers fix parsed prices/availability directly inside the matrix with immediate recalculation.
  - **SKU Price History** badges detect supplier price hikes against historical purchases.
- **Dual Export Engine:**
  - Multi-sheet **XLSX** workbook (Comparison Matrix + clean Client Quote sheet) via ExcelJS (backend) and SheetJS (instant client export).
  - Client-facing **PDF** commercial quote (hiding supplier names & purchase costs) via PDFKit.

---

## Monorepo Structure

```text
ofertomat-ai/
├── .github/workflows/ci.yml        # GitHub Actions CI (Prisma, Backend build & tests, Frontend build)
├── docker-compose.yml              # MariaDB 11.4 + Adminer
├── package.json                    # npm workspaces root scripts
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma           # Full relational schema (8 models + enums)
│   │   └── seed.ts                 # Realistic B2B seed dataset + historical SKU prices
│   └── src/
│       ├── index.ts                # Fastify server bootstrap (CORS, multipart, routes)
│       ├── schemas/                # Strict JSON Schema + Zod validation
│       ├── services/               # Extractor, LLM Normalizer, NBP FX, Product Matcher, Matrix, Exports
│       ├── routes/                 # REST API: /api/projects, /api/projects/:id/offers, /export
│       └── __tests__/              # Unit tests (node:test + tsx)
└── frontend/
    └── src/
        ├── components/
        │   ├── ComparisonMatrix.tsx    # Core TanStack Table matrix, Split Order, Margin Calc, inline edit
        │   ├── MultiSourceDropzone.tsx # Up to 10 files (PDF/XLSX/CSV) + raw email text paste
        │   ├── Dashboard.tsx           # KPI overview, savings tracker, project creation
        │   └── Layout.tsx              # B2B SaaS shell
        ├── lib/                    # Typed API client, formatters, SheetJS Excel exporter
        └── data/                   # Pre-loaded live Polish B2B datasets for zero-config preview
```

---

## Quick Start (Local Development)

### 1. Start MariaDB (optional — frontend includes an instant demo fallback)
```bash
docker compose up -d
```

### 2. Configure environment
```bash
cp .env.example backend/.env
# Optionally set OPENAI_API_KEY in backend/.env for live LLM Structured Outputs
```

### 3. Install, generate Prisma client, push schema & seed
```bash
npm install
npm run db:generate
npm run db:push
npm run db:seed
```

### 4. Run Backend (port `4000`) + Frontend (port `5173`)
```bash
npm run dev
```

### 5. Run Tests & Production Builds
```bash
npm test
npm run build
```

---

## Engineering Trade-offs & Roadmap

- **Current MVP trade-offs:** Synchronous multipart ingestion (up to 10 files), PDF text-layer extraction (scanned PDFs require OCR/Vision), and Split Order optimization on unit prices without freight thresholds.
- **Planned next iterations:**
  - [ ] Delivery cost & free-shipping threshold modeling inside the Split Order optimizer
  - [ ] Page-level chunking + async queue (BullMQ) for 80+ page supplier catalogs
  - [ ] Manual row merge/split UI for edge-case fuzzy matches
  - [ ] Embedded TTF font with full Polish diacritics for server-side PDF quotes
  - [ ] Multi-tenant authentication & RBAC

---

## License

MIT © Hunchos Software
