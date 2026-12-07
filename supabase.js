import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, isSupabaseConfigured } from "./config.js";

export const supabase = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      realtime: { params: { eventsPerSecond: 10 } }
    })
  : null;

export function requireSupabase() {
  if (!supabase) throw new Error("Bạn chưa cấu hình SUPABASE_URL và SUPABASE_ANON_KEY trong config.js.");
  return supabase;
}
export function getErrorMessage(error) {
  return error?.message || "Đã xảy ra lỗi. Vui lòng thử lại.";
}