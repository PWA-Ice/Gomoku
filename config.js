// Chỉ cấu hình Supabase tại file này. Không đưa service_role key lên trình duyệt.
export const SUPABASE_URL = "https://qpvzmwqafyytytooiiyg.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_G5iL6Uv-UzZymx_vmqBp2g_KpNFIurC";
export const BOARD_SIZE = 15;
export const TURN_SECONDS = 45;
export const WIN_POINTS = 10;
export const AVATAR_BUCKET = "avatars";
export const isSupabaseConfigured = () =>
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_PROJECT_ID") &&
  SUPABASE_ANON_KEY.length > 30 &&
  !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY");