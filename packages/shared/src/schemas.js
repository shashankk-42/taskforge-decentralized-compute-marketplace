import { z } from "zod";

export const submitJobSchema = z.object({
  description: z.string().min(10).max(2000),
  lenderId: z.string().optional(),
  estimatedMinutes: z.number().int().min(1).max(720)
});

export const withdrawSchema = z.object({
  amount: z.number().positive(),
  method: z.enum(["UPI", "BANK"]),
  destination: z.string().min(3)
});
