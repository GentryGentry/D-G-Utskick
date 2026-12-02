import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "../env";
import { type WorkerDb } from "../worker";

/** Service-role client. ONLY for the worker and the unsubscribe endpoint (D-007). It bypasses RLS, so it must
 *  never be used for anything a logged-in user asks for, and never be imported from client code. */
export function createServiceDb(): WorkerDb {
  const sb = createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      const { data, error } = await sb.rpc(fn, args ?? {});
      if (error) throw new Error(`rpc ${fn} failed: ${error.code ?? "error"}`);   // no payload in the message
      return data as T;
    },
  };
}
