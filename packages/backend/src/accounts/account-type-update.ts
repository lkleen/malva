import { z } from 'zod';
import type { AccountType, AccountTypeUpdateRequest } from '@malva/shared/contracts/accounts';

/** `accounts.type`: the column's `CHECK` list, `null` = not chosen yet. */
const AccountTypeSchema: z.ZodType<AccountType | null> = z
  .enum(['checking', 'savings', 'credit_card', 'securities', 'loan', 'other'])
  .nullable();

/** Body of `PUT /api/accounts/:id/type`. */
export const AccountTypeUpdateSchema: z.ZodType<AccountTypeUpdateRequest> = z
  .object({ expected: AccountTypeSchema, next: AccountTypeSchema })
  .strict();

/** The `:id` path parameter. */
export const AccountIdSchema: z.ZodType<number> = z.coerce.number().int().positive();
