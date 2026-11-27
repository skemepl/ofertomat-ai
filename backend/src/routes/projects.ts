import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { buildComparisonMatrix } from '../services/comparisonService.js';

const createProjectSchema = z.object({
  name: z.string().min(2).max(255),
  clientName: z.string().max(255).optional(),
  description: z.string().max(2000).optional(),
});

const patchOfferItemSchema = z.object({
  cenaNettoJednPln: z.number().nonnegative().optional(),
  ilosc: z.number().positive().optional(),
  dostepnosc: z.enum(['IN_STOCK', 'LOW_STOCK', 'ON_ORDER', 'OUT_OF_STOCK', 'UNKNOWN']).optional(),
  czasDostawyDni: z.number().int().nonnegative().nullable().optional(),
  uwagiParsowania: z.string().max(500).nullable().optional(),
});

const saveSelectionSchema = z.object({
  canonicalProductId: z.string().min(1),
  selectedOfferItemId: z.string().min(1),
  customMarginType: z.enum(['PERCENT', 'FIXED_PLN']).nullable().optional(),
  customMarginValue: z.number().nullable().optional(),
});

const updateMarginSchema = z.object({
  defaultMarginType: z.enum(['PERCENT', 'FIXED_PLN']),
  defaultMarginValue: z.number().min(0),
});

export async function projectRoutes(app: FastifyInstance) {
  // Lista wszystkich projektów z podsumowaniem oszczędności (Dashboard)
  app.get('/api/projects', async () => {
    const projects = await prisma.project.findMany({
      include: {
        _count: { select: { offers: true } },
        offers: {
          select: {
            id: true,
            parseStatus: true,
            supplier: { select: { name: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const totalSavedPln = projects.reduce((sum, p) => sum + Number(p.estimatedSavingsPln), 0);

    return {
      kpis: {
        totalProjects: projects.length,
        totalOffersProcessed: projects.reduce((sum, p) => sum + p._count.offers, 0),
        totalSavedPln: Math.round(totalSavedPln * 100) / 100,
      },
      projects: projects.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        clientName: p.clientName,
        status: p.status,
        offersCount: p._count.offers,
        suppliers: p.offers.map((o) => o.supplier.name),
        estimatedSavingsPln: Number(p.estimatedSavingsPln),
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
  });

  // Tworzenie nowego projektu / zapytania ofertowego
  app.post('/api/projects', async (request, reply) => {
    const body = createProjectSchema.parse(request.body);
    const count = await prisma.project.count();
    const code = `ZAP/${new Date().getFullYear()}/${String(count + 1).padStart(4, '0')}`;

    const project = await prisma.project.create({
      data: {
        code,
        name: body.name,
        clientName: body.clientName,
        description: body.description,
        status: 'DRAFT',
      },
    });

    return reply.code(201).send(project);
  });

  // Pełna Macierz Porównawcza dla projektu
  app.get<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/matrix',
    async (request, reply) => {
      try {
        const matrix = await buildComparisonMatrix(request.params.projectId);
        return matrix;
      } catch (err) {
        return reply.code(404).send({
          error: err instanceof Error ? err.message : 'Nie znaleziono projektu',
        });
      }
    }
  );

  // Ręczna korekta pojedynczej komórki w tabeli (inline editing)
  app.patch<{ Params: { projectId: string; itemId: string } }>(
    '/api/projects/:projectId/items/:itemId',
    async (request, reply) => {
      const body = patchOfferItemSchema.parse(request.body);

      const existing = await prisma.offerItem.findUnique({
        where: { id: request.params.itemId },
        include: { offer: true },
      });

      if (!existing || existing.offer.projectId !== request.params.projectId) {
        return reply.code(404).send({ error: 'Pozycja oferty nie została znaleziona.' });
      }

      const newQty = body.ilosc ?? Number(existing.ilosc);
      const newUnitPricePln = body.cenaNettoJednPln ?? Number(existing.cenaNettoJednPln);
      const fx = Number(existing.offer.exchangeRateToPln) || 1;
      const newUnitPriceOrig = Math.round((newUnitPricePln / fx) * 10000) / 10000;

      const updated = await prisma.offerItem.update({
        where: { id: existing.id },
        data: {
          ilosc: newQty,
          cenaNettoJednPln: newUnitPricePln,
          cenaNettoJedn: newUnitPriceOrig,
          wartoscNettoPln: Math.round(newQty * newUnitPricePln * 100) / 100,
          wartoscNetto: Math.round(newQty * newUnitPriceOrig * 100) / 100,
          dostepnosc: body.dostepnosc ?? existing.dostepnosc,
          czasDostawyDni:
            body.czasDostawyDni !== undefined ? body.czasDostawyDni : existing.czasDostawyDni,
          uwagiParsowania:
            body.uwagiParsowania !== undefined ? body.uwagiParsowania : existing.uwagiParsowania,
          wymagaWeryfikacji: false,
          reczniePoprawione: true,
        },
      });

      return updated;
    }
  );

  // Zapis wyboru dostawcy dla pozycji (Split Order / ręczny wybór)
  app.put<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/selection',
    async (request) => {
      const body = saveSelectionSchema.parse(request.body);
      return prisma.projectSelection.upsert({
        where: {
          projectId_canonicalProductId: {
            projectId: request.params.projectId,
            canonicalProductId: body.canonicalProductId,
          },
        },
        update: {
          selectedOfferItemId: body.selectedOfferItemId,
          customMarginType: body.customMarginType ?? null,
          customMarginValue: body.customMarginValue ?? null,
        },
        create: {
          projectId: request.params.projectId,
          canonicalProductId: body.canonicalProductId,
          selectedOfferItemId: body.selectedOfferItemId,
          customMarginType: body.customMarginType ?? null,
          customMarginValue: body.customMarginValue ?? null,
        },
      });
    }
  );

  // Zapis domyślnej marży projektu
  app.patch<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/margin',
    async (request) => {
      const body = updateMarginSchema.parse(request.body);
      return prisma.project.update({
        where: { id: request.params.projectId },
        data: {
          defaultMarginType: body.defaultMarginType,
          defaultMarginValue: body.defaultMarginValue,
        },
      });
    }
  );
}
