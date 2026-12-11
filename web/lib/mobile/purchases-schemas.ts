import { z } from "zod";
import { verifyPurchaseSchema } from "@/lib/mobile/schemas";

export const restorePurchasesSchema = z.object({ purchases: z.array(verifyPurchaseSchema).max(50) });
