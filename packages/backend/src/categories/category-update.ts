import { z } from 'zod';
import type {
  CategoryCreateRequest,
  CategoryEditableFields,
  CategoryKind,
  CategoryUpdateRequest,
} from '@malva/shared/contracts/categories';
import type { TaxTagUpdate } from '@malva/shared/contracts/tax-tags';
import { TaxTagCodeSchema } from '../tax/tax-section-schema';

/** `categories.name`, `account_category` are `TEXT`, limited here for sanity. */
const TEXT_MAX_LENGTH: number = 255;
/** `categories.number` is `TEXT`, limited to 16 for consistency with existing data. */
const NUMBER_MAX_LENGTH: number = 16;
/** `categories.color` is `TEXT CHECK (color ~ '^#[0-9a-f]{6}$')` — lowercase hex. */
const COLOR_PATTERN: RegExp = /^#[0-9a-f]{6}$/;
/** `categories.pattern` is `TEXT`, limited here for sanity. */
const PATTERN_MAX_LENGTH: number = 65_535;
/** `categories.comment` is `TEXT`, limited here for sanity. */
const COMMENT_MAX_LENGTH: number = 16_383;

const CategoryKindSchema: z.ZodType<CategoryKind | null> = z.enum(['expense', 'income']).nullable();

const ColorSchema: z.ZodType<string | null> = z
  .string()
  .refine((value: string): boolean => COLOR_PATTERN.test(value), {
    message: 'Color must be #rrggbb with lowercase hex digits',
  })
  .nullable();

const OptionalIdSchema: z.ZodType<number | null> = z.number().int().positive().nullable();

/** The writable `categories` columns as an object schema, kept to `.extend` it for the create body. */
const CategoryFieldsObjectSchema = z
  .object({
    name: z.string().trim().min(1).max(TEXT_MAX_LENGTH),
    parent_id: OptionalIdSchema,
    number: z.string().max(NUMBER_MAX_LENGTH).nullable(),
    pattern: z.string().max(PATTERN_MAX_LENGTH).nullable(),
    is_regex: z.boolean(),
    kind: CategoryKindSchema,
    color: ColorSchema,
    comment: z.string().max(COMMENT_MAX_LENGTH).nullable(),
    account_id: OptionalIdSchema,
    account_category: z.string().max(TEXT_MAX_LENGTH).nullable(),
    skip_in_reports: z.boolean(),
  })
  .strict();

/** The writable `categories` columns (everything but `id`), each bounded by its column type. */
export const CategoryEditableFieldsSchema: z.ZodType<CategoryEditableFields> =
  CategoryFieldsObjectSchema;

/** Body of `POST /api/categories`. */
export const CategoryCreateSchema: z.ZodType<CategoryCreateRequest> =
  CategoryFieldsObjectSchema.extend({
    taxTag: TaxTagCodeSchema.nullable(),
  });

/** A category's tax tag before and after the edit (`null` = untagged). */
const TaxTagUpdateSchema: z.ZodType<TaxTagUpdate> = z
  .object({ expected: TaxTagCodeSchema.nullable(), next: TaxTagCodeSchema.nullable() })
  .strict();

/** Body of `PUT /api/categories/:id`: the editable fields and the tax tag, before and after. */
export const CategoryUpdateSchema: z.ZodType<CategoryUpdateRequest> = z
  .object({
    expected: CategoryEditableFieldsSchema,
    next: CategoryEditableFieldsSchema,
    taxTag: TaxTagUpdateSchema,
  })
  .strict();

/** The `:id` route parameter: a positive integer, digits only. */
export const CategoryIdSchema: z.ZodType<number> = z.coerce.number().int().positive();
