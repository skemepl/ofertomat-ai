import type { FastifyInstance } from 'fastify';
import type { Currency } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { extractDocumentContent } from '../services/documentExtractor.js';
import { extractOfferWithAI } from '../services/llmNormalizer.js';
import { getNbpExchangeRate } from '../services/nbpService.js';
import {
  mapAvailabilityToEnum,
  matchOrCreateCanonicalProduct,
  normalizeItemUnits,
} from '../services/productMatcher.js';

const MAX_FILES_PER_PROJECT = 10;

const emailPasteSchema = z.object({
  supplierHint: z.string().max(255).optional(),
  emailSubject: z.string().max(255).optional(),
  rawText: z.string().min(10, 'Treść oferty z e-maila jest zbyt krótka.'),
});

interface IngestResult {
  fileName: string;
  status: 'PARSED' | 'NEEDS_REVIEW' | 'FAILED';
  offerId?: string;
  supplierName?: string;
  itemsCount?: number;
  usedFallback?: boolean;
  error?: string;
}

/**
 * Wspólny pipeline przetwarzania pojedynczej oferty (plik PDF/XLSX/CSV lub surowy e-mail):
 * 1. Ekstrakcja tekstu
 * 2. Wywołanie LLM (Structured Outputs / JSON Schema)
 * 3. Pobranie kursu NBP dla waluty oferty (EUR/USD/GBP -> PLN)
 * 4. Normalizacja jednostek (paczka -> m2, sztanga -> mb)
 * 5. Fuzzy matching / SKU matching z bazą CanonicalProduct
 * 6. Zapis do MariaDB + rejestracja w tabeli PriceHistory
 */
async function ingestSingleOffer(
  projectId: string,
  projectCode: string,
  buffer: Buffer,
  fileName: string,
  mimeType?: string
): Promise<IngestResult> {
  try {
    const doc = await extractDocumentContent(buffer, fileName, mimeType);
    const { offer: extracted, usedFallback } = await extractOfferWithAI(doc);

    const currency = extracted.waluta as Currency;
    const offerDate = extracted.data_oferty ? new Date(extracted.data_oferty) : new Date();
    const nbp = await getNbpExchangeRate(currency, offerDate);

    // Znajdź lub utwórz dostawcę
    const normalizedSupplierName = extracted.dostawca_nazwa
      .toLowerCase()
      .replace(/[^a-z0-9ąćęłńóśźż\s]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const supplier = await prisma.supplier.upsert({
      where: { normalizedName: normalizedSupplierName },
      update: {
        taxId: extracted.dostawca_nip ?? undefined,
        email: extracted.dostawca_email ?? undefined,
      },
      create: {
        name: extracted.dostawca_nazwa,
        normalizedName: normalizedSupplierName,
        taxId: extracted.dostawca_nip,
        email: extracted.dostawca_email,
        avgLeadTimeDays: extracted.termin_realizacji_dni,
      },
    });

    const hasLowConfidence =
      extracted.pewnosc_calosci < 0.8 ||
      extracted.pozycje.some((p) => p.pewnosc_ekstrakcji < 0.8 || Boolean(p.uwagi_parsowania));

    const parseStatus =
      extracted.pozycje.length === 0
        ? 'FAILED'
        : hasLowConfidence || usedFallback
          ? 'NEEDS_REVIEW'
          : 'PARSED';

    const createdOffer = await prisma.offer.create({
      data: {
        projectId,
        supplierId: supplier.id,
        sourceType: doc.sourceType,
        originalFileName: doc.fileName,
        fileHash: doc.fileHash,
        offerNumber: extracted.numer_oferty,
        offerDate: Number.isNaN(offerDate.getTime()) ? null : offerDate,
        validUntil: extracted.waznosc_oferty ? new Date(extracted.waznosc_oferty) : null,
        currency,
        exchangeRateToPln: nbp.rateToPln,
        exchangeRateDate: nbp.effectiveDate,
        deliveryTerms: extracted.warunki_dostawy,
        leadTimeDays: extracted.termin_realizacji_dni,
        paymentTerms: extracted.warunki_platnosci,
        parseStatus,
        parseConfidence: extracted.pewnosc_calosci,
        rawExtractedText: doc.textContent,
        rawLlmJson: extracted as unknown as object,
      },
    });

    // Załaduj istniejące produkty kanoniczne do dopasowania fuzzy/SKU
    const existingCanonical = await prisma.canonicalProduct.findMany();

    let lineNumber = 1;
    for (const rawItem of extracted.pozycje) {
      const unitNorm = normalizeItemUnits(rawItem);
      const { product, matchConfidence } = await matchOrCreateCanonicalProduct(
        rawItem,
        unitNorm.targetUnit,
        existingCanonical
      );

      const unitPricePln = Math.round(unitNorm.normalizedUnitPrice * nbp.rateToPln * 10000) / 10000;
      const netValueOrig = Math.round(unitNorm.normalizedQuantity * unitNorm.normalizedUnitPrice * 100) / 100;
      const netValuePln = Math.round(unitNorm.normalizedQuantity * unitPricePln * 100) / 100;

      const needsReview =
        rawItem.pewnosc_ekstrakcji < 0.8 ||
        matchConfidence < 0.82 ||
        Boolean(rawItem.uwagi_parsowania);

      await prisma.offerItem.create({
        data: {
          offerId: createdOffer.id,
          canonicalProductId: product.id,
          lineNumber: lineNumber++,
          nazwaOryginalna: rawItem.nazwa_oryginalna,
          nazwaZnormalizowana: rawItem.nazwa_znormalizowana,
          kodProducentaSku: rawItem.kod_producenta_sku,
          ilosc: unitNorm.normalizedQuantity,
          jednostka: unitNorm.targetUnit,
          cenaNettoJedn: unitNorm.normalizedUnitPrice,
          cenaNettoJednPln: unitPricePln,
          wartoscNetto: netValueOrig,
          wartoscNettoPln: netValuePln,
          stawkaVat: rawItem.stawka_vat,
          dostepnosc: mapAvailabilityToEnum(rawItem.dostepnosc),
          dostepnoscOpis: rawItem.dostepnosc_opis,
          czasDostawyDni: rawItem.czas_dostawy_dni ?? extracted.termin_realizacji_dni,
          przeliczonoZJednostki: unitNorm.convertedFromUnit,
          wspolczynnikPrzeliczenia: unitNorm.conversionFactor,
          oryginalnaCenaJedn: unitNorm.originalUnitPrice,
          pewnoscDopasowania: matchConfidence,
          wymagaWeryfikacji: needsReview,
          uwagiParsowania: rawItem.uwagi_parsowania,
        },
      });

      // Zapisz w historii cen SKU (Baza Wiedzy)
      if (unitPricePln > 0) {
        await prisma.priceHistory.create({
          data: {
            canonicalProductId: product.id,
            supplierId: supplier.id,
            sku: rawItem.kod_producenta_sku ?? product.manufacturerSku,
            unit: unitNorm.targetUnit,
            unitPriceNetPln: unitPricePln,
            originalCurrency: currency,
            originalUnitPrice: unitNorm.normalizedUnitPrice,
            sourceProjectCode: projectCode,
          },
        });
      }
    }

    await prisma.project.update({
      where: { id: projectId },
      data: { status: 'READY' },
    });

    return {
      fileName: doc.fileName,
      status: parseStatus,
      offerId: createdOffer.id,
      supplierName: supplier.name,
      itemsCount: extracted.pozycje.length,
      usedFallback,
    };
  } catch (err) {
    return {
      fileName,
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Nieznany błąd podczas przetwarzania oferty.',
    };
  }
}

export async function offerRoutes(app: FastifyInstance) {
  // Multi-file upload (do 10 plików PDF / XLSX / CSV jednocześnie)
  app.post<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/offers/upload',
    async (request, reply) => {
      const project = await prisma.project.findUnique({
        where: { id: request.params.projectId },
        include: { _count: { select: { offers: true } } },
      });

      if (!project) {
        return reply.code(404).send({ error: 'Projekt nie istnieje.' });
      }

      const parts = request.parts();
      const uploadedFiles: Array<{ filename: string; mimetype: string; buffer: Buffer }> = [];

      for await (const part of parts) {
        if (part.type === 'file') {
          if (uploadedFiles.length >= MAX_FILES_PER_PROJECT) {
            return reply.code(400).send({
              error: `Maksymalnie można przesłać ${MAX_FILES_PER_PROJECT} plików w jednym żądaniu.`,
            });
          }
          const buffer = await part.toBuffer();
          uploadedFiles.push({
            filename: part.filename,
            mimetype: part.mimetype,
            buffer,
          });
        }
      }

      if (uploadedFiles.length === 0) {
        return reply.code(400).send({ error: 'Nie przesłano żadnych plików ofertowych.' });
      }

      const results: IngestResult[] = [];
      for (const file of uploadedFiles) {
        const res = await ingestSingleOffer(
          project.id,
          project.code,
          file.buffer,
          file.filename,
          file.mimetype
        );
        results.push(res);
      }

      return {
        projectId: project.id,
        processedCount: results.length,
        results,
      };
    }
  );

  // Import z wklejonej treści e-maila
  app.post<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/offers/email',
    async (request, reply) => {
      const body = emailPasteSchema.parse(request.body);
      const project = await prisma.project.findUnique({
        where: { id: request.params.projectId },
      });

      if (!project) {
        return reply.code(404).send({ error: 'Projekt nie istnieje.' });
      }

      const header = [
        body.supplierHint ? `Dostawca: ${body.supplierHint}` : '',
        body.emailSubject ? `Temat: ${body.emailSubject}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const combinedText = header ? `${header}\n\n${body.rawText}` : body.rawText;
      const virtualFileName = body.supplierHint
        ? `email_${body.supplierHint.replace(/\s+/g, '_')}.txt`
        : `oferta_email_${Date.now()}.txt`;

      const result = await ingestSingleOffer(
        project.id,
        project.code,
        Buffer.from(combinedText, 'utf-8'),
        virtualFileName,
        'text/plain'
      );

      return reply.code(result.status === 'FAILED' ? 422 : 201).send(result);
    }
  );
}
