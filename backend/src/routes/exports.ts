import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildComparisonMatrix } from '../services/comparisonService.js';
import { generateClientQuotePdf, generateComparisonXlsx } from '../services/exportService.js';

const exportRequestSchema = z.object({
  marginType: z.enum(['PERCENT', 'FIXED_PLN']).default('PERCENT'),
  marginValue: z.number().min(0).default(15),
  selectedOverrides: z.record(z.string(), z.string()).optional(),
});

export async function exportRoutes(app: FastifyInstance) {
  // Eksport arkusza zbiorczego XLSX (Macierz Porównawcza + wycena)
  app.post<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/export/xlsx',
    async (request, reply) => {
      const config = exportRequestSchema.parse(request.body ?? {});
      const matrix = await buildComparisonMatrix(request.params.projectId);
      const buffer = await generateComparisonXlsx(matrix, config);

      const safeCode = matrix.project.code.replace(/[^a-zA-Z0-9_-]/g, '_');
      return reply
        .header(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        .header('Content-Disposition', `attachment; filename="OfertoMat_${safeCode}.xlsx"`)
        .send(buffer);
    }
  );

  // Eksport podsumowania oferty dla klienta końcowego (PDF)
  app.post<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/export/pdf',
    async (request, reply) => {
      const config = exportRequestSchema.parse(request.body ?? {});
      const matrix = await buildComparisonMatrix(request.params.projectId);
      const buffer = await generateClientQuotePdf(matrix, config);

      const safeCode = matrix.project.code.replace(/[^a-zA-Z0-9_-]/g, '_');
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="Oferta_Klient_${safeCode}.pdf"`)
        .send(buffer);
    }
  );
}
