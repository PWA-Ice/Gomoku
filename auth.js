import { supabase, requireSupabase } from "./supabase.js";
import { AVATAR_BUCKET } from "./config.js";

let currentProfile = null;
let authListener = null;

export const getProfile = () => currentProfile;
export const isLoggedIn = () => Boolean(currentProfile);
export const isAdmin = () => currentProfile?.role === "admin";

async function uploadAvatar(file, userId) {
  if (!file) return null;
  if (!file.type.startsWith("image/")) throw new Error("Tệp tải lên phải là hình ảnh.");
  if (file.size > 3 * 1024 * 1024) throw new Error("Avatar phải nhỏ hơn 3 MB.");
  const client = requireSupabase();
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await client.storage.from(AVATAR_BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (error) throw error;
  const { data } = client.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

export async function refreshProfile() {
  if (!supabase) { currentProfile = null; return null; }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) { currentProfile = null; return null; }
  const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  if (error) throw error;
  currentProfile = data;
  return data;
}

export async function register({ email, fullName, gameId, password, avatarFile, avatarUrl }) {
  const client = requireSupabase();
  const normalized = gameId.trim().toLowerCase();
  if (!/^@[a-z0-9_]{3,20}$/.test(normalized)) throw new Error("ID game phải bắt đầu bằng @ và có 3–20 ký tự chữ, số hoặc _.");
  const { data: existing, error: lookupError } = await client.from("profiles").select("id").eq("game_id", normalized).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) throw new Error("ID game này đã được sử dụng.");
  const { data, error } = await client.auth.signUp({ email: email.trim(), password, options: { data: { full_name: fullName.trim(), game_id: normalized } } });
  if (error) throw error;
  if (!data.user) throw new Error("Không tạo được tài khoản.");
  let finalAvatar = avatarUrl?.trim() || null;
  if (avatarFile) finalAvatar = await uploadAvatar(avatarFile, data.user.id);
  if (data.session) {
    const { error: profileError } = await client.from("profiles").upsert({
      id: data.user.id, email: email.trim(), full_name: fullName.trim(), game_id: normalized,
      avatar_url: finalAvatar
    });
    if (profileError) throw profileError;
    await refreshProfile();
  }
  return { needsEmailConfirmation: !data.session };
}

export async function login(email, password) {
  const client = requireSupabase();
  const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
  return refreshProfile();
}
export async function logout() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  currentProfile = null;
}
export async function updateProfile({ fullName, gameId, avatarUrl, avatarFile }) {
  const client = requireSupabase();
  if (!currentProfile) throw new Error("Bạn cần đăng nhập.");
  const normalized = gameId.trim().toLowerCase();
  if (!/^@[a-z0-9_]{3,20}$/.test(normalized)) throw new Error("ID game không hợp lệ.");
  const { data: duplicate, error: checkError } = await client.from("profiles").select("id").eq("game_id", normalized).neq("id", currentProfile.id).maybeSingle();
  if (checkError) throw checkError;
  if (duplicate) throw new Error("ID game đã có người sử dụng.");
  let finalAvatar = avatarUrl?.trim() || currentProfile.avatar_url;
  if (avatarFile) finalAvatar = await uploadAvatar(avatarFile, currentProfile.id);
  const { error } = await client.from("profiles").update({ full_name: fullName.trim(), game_id: normalized, avatar_url: finalAvatar }).eq("id", currentProfile.id);
  if (error) throw error;
  return refreshProfile();
}
export async function changePassword(oldPassword, newPassword) {
  const client = requireSupabase();
  const { data: { user } } = await client.auth.getUser();
  if (!user?.email) throw new Error("Không tìm thấy tài khoản.");
  const { error: verifyError } = await client.auth.signInWithPassword({ email: user.email, password: oldPassword });
  if (verifyError) throw new Error("Mật khẩu hiện tại không chính xác.");
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
}
export function watchAuth(callback) {
  if (!supabase || authListener) return;
  const { data } = supabase.auth.onAuthStateChange(async () => {
    try { await refreshProfile(); } catch (error) { console.error(error); currentProfile = null; }
    callback(currentProfile);
  });
  authListener = data.subscription;
}
export async function initAuth() {
  if (!supabase) return null;
  await refreshProfile();
  return currentProfile;
}