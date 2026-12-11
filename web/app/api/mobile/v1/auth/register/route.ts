import { mobileRoute, readJson } from "@/lib/mobile/http";
import { registerSchema } from "@/lib/mobile/schemas";
import { registerAccount } from "@/lib/mobile/auth";

export const POST = mobileRoute(async (request) => registerAccount(request, await readJson(request, registerSchema)));
