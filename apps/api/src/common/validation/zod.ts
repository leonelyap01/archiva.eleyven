import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z, ZodError, ZodTypeAny } from 'zod';

/** Pipe de validation Zod : renvoie 400 avec la liste des champs en erreur. */
export class ZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    try {
      return this.schema.parse(value);
    } catch (err) {
      if (err instanceof ZodError) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'VALIDATION_ERROR',
          message: 'Données invalides',
          issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      throw err;
    }
  }
}

// --- Schémas réutilisables -------------------------------------------------

export const uuid = z.string().uuid();
export const optionalText = z.string().trim().max(2000).optional().nullable();
export const requiredText = z.string().trim().min(1).max(2000);
export const money = z.coerce.number().min(0).max(1e12);
export const isoDate = z.coerce.date();

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type Pagination = z.infer<typeof pagination>;

export function paged<T>(items: T[], total: number, p: Pagination) {
  return { items, total, page: p.page, pageSize: p.pageSize, pageCount: Math.ceil(total / p.pageSize) };
}

export function skipTake(p: Pagination) {
  return { skip: (p.page - 1) * p.pageSize, take: p.pageSize };
}
