import { requireSupabase } from "./supabase.js";
import { getProfile, isAdmin } from "./auth.js";

function assertAdmin() { if(!isAdmin())throw new Error("Bạn không có quyền quản trị."); }
export async function loadPlayers(search="") {
  assertAdmin();
  let query=requireSupabase().from("profiles").select("id,email,full_name,game_id,role,wins,losses,score,is_online,is_banned").order("score",{ascending:false}).limit(100);
  if(search.trim()) query=query.or(`full_name.ilike.%${search.trim()}%,game_id.ilike.%${search.trim()}%`);
  const {data,error}=await query;if(error)throw error;return data||[];
}
export async function setBan(userId,banned) {
  assertAdmin();
  const {error}=await requireSupabase().rpc("admin_set_ban",{p_user_id:userId,p_banned:banned});
  if(error)throw error;
}
export async function adjustStats(userId,score,wins,losses) {
  assertAdmin();
  const {error}=await requireSupabase().rpc("admin_adjust_stats",{p_user_id:userId,p_score:score,p_wins:wins,p_losses:losses});
  if(error)throw error;
}
export async function setRole(userId,role) {
  assertAdmin();
  const {error}=await requireSupabase().rpc("admin_set_role",{p_user_id:userId,p_role:role});
  if(error)throw error;
}