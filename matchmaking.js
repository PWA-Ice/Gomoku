import { supabase, requireSupabase } from "./supabase.js";
import { getProfile } from "./auth.js";
import { startOnlineGame, applyRemoteState, countdownStart, cleanupGame } from "./game.js";

let activeChannel = null;
let currentMatch = null;
let onInvite = () => {};
let onMatch = () => {};
let onDraw = () => {};
let onRematch = () => {};

export function setMatchCallbacks(callbacks={}) {
  onInvite=callbacks.onInvite||onInvite; onMatch=callbacks.onMatch||onMatch;
  onDraw=callbacks.onDraw||onDraw; onRematch=callbacks.onRematch||onRematch;
}
async function subscribeMatch(matchId, playerId) {
  if(activeChannel) await supabase.removeChannel(activeChannel);
  const channel=supabase.channel(`match-${matchId}`,{config:{broadcast:{self:false}}});
  channel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"matches",filter:`id=eq.${matchId}`},payload=>{
    const row=payload.new;
    applyRemoteState(row);
    if(row.status==="playing" && !currentMatch?.started){currentMatch={...row,started:true};countdownStart();}
    if(row.status==="finished") onMatch(row);
    if(row.draw_offer_by && row.draw_offer_by!==playerId) onDraw(row);
    if(row.rematch_requested_by && row.rematch_requested_by!==playerId) onRematch(row);
  }).subscribe();
  activeChannel=channel;
  const {data,error}=await supabase.from("matches").select("*").eq("id",matchId).single();
  if(error)throw error;
  currentMatch=data;
  await startOnlineGame(matchId,data.player_black===playerId?1:2,channel);
  applyRemoteState(data);
  if(data.status==="playing") {currentMatch.started=true;countdownStart();}
}
export async function startMatchmaking() {
  const client=requireSupabase(), profile=getProfile();
  if(!profile)throw new Error("Bạn cần đăng nhập.");
  const {data,error}=await client.rpc("join_matchmaking");
  if(error)throw error;
  if(data?.match_id) await subscribeMatch(data.match_id,profile.id);
  else {
    const channel=client.channel(`queue-${profile.id}`);
    channel.on("postgres_changes",{event:"INSERT",schema:"public",table:"matches"},async payload=>{
      if(payload.new.player_black===profile.id||payload.new.player_white===profile.id) await subscribeMatch(payload.new.id,profile.id);
    }).subscribe();
    activeChannel=channel;
    onMatch({status:"searching"});
  }
}
export async function createRoom() {
  const {data,error}=await requireSupabase().rpc("create_game_room");
  if(error)throw error;
  await subscribeMatch(data.match_id,getProfile().id);
  return data;
}
export async function joinRoom(code) {
  const {data,error}=await requireSupabase().rpc("join_game_room",{p_code:code.trim().toUpperCase()});
  if(error)throw error;
  await subscribeMatch(data.match_id,getProfile().id);
  return data;
}
export async function searchPlayers(term) {
  const value=term.trim();
  if(value.length<2) return [];
  const {data,error}=await requireSupabase().from("profiles")
    .select("id,full_name,game_id,email,avatar_url,wins,losses,is_online,in_match")
    .or(`game_id.ilike.%${value.replace(/[,%()]/g,"")}%,full_name.ilike.%${value.replace(/[,%()]/g,"")}%`)
    .neq("id",getProfile().id).limit(12);
  if(error)throw error;
  return data||[];
}
export async function invitePlayer(playerId) {
  const {data,error}=await requireSupabase().rpc("send_game_invite",{p_target_id:playerId});
  if(error)throw error;return data;
}
export async function respondInvite(inviteId,accept) {
  const {data,error}=await requireSupabase().rpc("respond_game_invite",{p_invite_id:inviteId,p_accept:accept});
  if(error)throw error;
  if(accept&&data?.match_id)await subscribeMatch(data.match_id,getProfile().id);
}
export async function initPresence() {
  const profile=getProfile(); if(!profile||!supabase)return;
  await supabase.rpc("set_presence",{p_online:true});
  const presence=supabase.channel("online-presence",{config:{presence:{key:profile.id}}});
  presence.on("presence",{event:"sync"},()=>{});
  await presence.subscribe();
  window.addEventListener("beforeunload",()=>supabase.rpc("set_presence",{p_online:false}));
  supabase.channel(`user-events-${profile.id}`)
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"room_invites",filter:`to_user=eq.${profile.id}`},payload=>onInvite(payload.new))
    .subscribe();
}
export async function stopSearching() { if(activeChannel)await supabase.removeChannel(activeChannel);activeChannel=null; }
export async function leaveOnlineMatch() { cleanupGame();await stopSearching();currentMatch=null; }