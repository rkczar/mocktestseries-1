import { UnauthorizedError } from "@/lib/rbac";
import { VaultDocumentError } from "@/lib/ai-import/vault-documents";

/** Maps errors of the vault document routes to responses (no internals leak). */
export function vaultApiError(error: unknown, what: string): Response {
  const json = (error: string, status: number) => Response.json({ error }, { status });
  if (error instanceof UnauthorizedError) return json(error.message, 403);
  if (error instanceof VaultDocumentError) return json(error.message, error.status);
  console.error(`[vault] ${what}:`, error instanceof Error ? error.message : error);
  return json(`Could not ${what}.`, 500);
}
