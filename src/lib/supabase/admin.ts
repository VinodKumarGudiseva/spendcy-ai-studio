import "server-only";

import {
  createClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

export type SupabaseAdminClientResult =
  | { readonly ok: true; readonly client: SupabaseClient }
  | { readonly ok: false; readonly message: string };

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey: string | null = null;

export function getSupabaseAdminClient(
  env: Record<string, string | undefined> = process.env,
): SupabaseAdminClientResult {
  const url = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL)?.trim() ?? "";
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

  if (!url || !serviceRoleKey) {
    return {
      ok: false,
      message: "Report storage is not configured on the server.",
    };
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      ok: false,
      message: "Report storage URL configuration is invalid.",
    };
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return {
      ok: false,
      message: "Report storage URL must use HTTP or HTTPS.",
    };
  }

  const configKey = `${url}\u0000${serviceRoleKey}`;

  if (cachedClient && cachedConfigKey === configKey) {
    return { ok: true, client: cachedClient };
  }

  const client = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  if (env === process.env) {
    cachedClient = client;
    cachedConfigKey = configKey;
  }

  return { ok: true, client };
}

export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    const result = getSupabaseAdminClient();

    if (!result.ok) {
      throw new Error(result.message);
    }

    const value = Reflect.get(result.client, property, result.client);

    return typeof value === "function"
      ? value.bind(result.client)
      : value;
  },
});