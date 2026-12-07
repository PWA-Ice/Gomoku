import { BOARD_SIZE, TURN_SECONDS } from "./config.js";
import { supabase } from "./supabase.js";
import { getProfile } from "./auth.js";

const emptyBoard = () => Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
let state = {
  board: emptyBoard(), turn: 1, moves: [], winner: 0, winningCells: [],
  mode: "local", aiDifficulty: "medium", onlineMatchId: null, myStone: 0,
  undo: { 1: 2, 2: 2 }, seconds: TURN_SECONDS, running: false, locked: true,
  countdown: null, timer: null, realtimeChannel: null, onChange: () => {}
};
const clone = value => JSON.parse(JSON.stringify(value));
export function getGameState() { return state; }
export function setGameChangeHandler(callback) { state.onChange = callback; }
function emit() { state.onChange(clone(state)); }

export function startLocalGame(mode = "local", difficulty = "medium") {
  stopTimer();
  state = { ...state, board: emptyBoard(), turn: 1, moves: [], winner: 0, winningCells: [], mode, aiDifficulty: difficulty,
    onlineMatchId: null, myStone: mode === "ai" ? 1 : 0, undo: { 1: 2, 2: 2 }, seconds: TURN_SECONDS,
    running: true, locked: false, countdown: null, realtimeChannel: null };
  emit(); startTurnClock();
}
export async function startOnlineGame(matchId, myStone, channel) {
  stopTimer();
  state = { ...state, board: emptyBoard(), turn: 1, moves: [], winner: 0, winningCells: [], mode: "online",
    onlineMatchId: matchId, myStone, undo: { 1: 2, 2: 2 }, seconds: TURN_SECONDS,
    running: true, locked: true, realtimeChannel: channel };
  emit();
}
export function applyRemoteState(remote) {
  if (!remote) return;
  state.board = remote.board || emptyBoard();
  state.turn = remote.turn || 1;
  state.moves = remote.moves || [];
  state.winner = remote.winner || 0;
  state.winningCells = remote.winning_cells || [];
  state.undo = remote.undo_counts || { 1: 2, 2: 2 };
  state.running = !state.winner && remote.status === "playing";
  state.locked = !state.running || state.turn !== state.myStone;
  state.seconds = remote.turn_deadline ? Math.max(0, Math.ceil((new Date(remote.turn_deadline).getTime() - Date.now()) / 1000)) : TURN_SECONDS;
  emit();
  if (state.running) startTurnClock();
}
function inside(r, c) { return r >= 0 && c >= 0 && r < BOARD_SIZE && c < BOARD_SIZE; }
function findFive(board, row, col, stone) {
  const dirs = [[0,1],[1,0],[1,1],[1,-1]];
  for (const [dr, dc] of dirs) {
    const cells = [[row, col]];
    for (const sign of [-1, 1]) {
      let r = row + dr * sign, c = col + dc * sign;
      while (inside(r,c) && board[r][c] === stone) { cells.push([r,c]); r += dr * sign; c += dc * sign; }
    }
    if (cells.length >= 5) return cells;
  }
  return [];
}
function setLocalMove(row, col, stone) {
  if (state.board[row][col] || !state.running || state.winner) return false;
  state.board[row][col] = stone;
  state.moves.push({ row, col, stone, at: Date.now() });
  const five = findFive(state.board, row, col, stone);
  if (five.length) { state.winner = stone; state.winningCells = five; state.running = false; stopTimer(); }
  else if (state.moves.length === BOARD_SIZE * BOARD_SIZE) { state.winner = 3; state.running = false; stopTimer(); }
  else state.turn = stone === 1 ? 2 : 1;
  state.seconds = TURN_SECONDS;
  emit();
  if (state.mode === "ai" && state.running && state.turn === 2) window.setTimeout(aiMove, 350);
  else if (state.running) startTurnClock();
  return true;
}
export async function playAt(row, col) {
  if (!inside(row,col) || state.locked || !state.running || state.winner || state.board[row][col]) return;
  if (state.mode !== "online") { setLocalMove(row, col, state.turn); return; }
  const { error } = await supabase.rpc("make_move", { p_match_id: state.onlineMatchId, p_row: row, p_col: col });
  if (error) throw error;
}
function evaluate(board, row, col, stone) {
  let best = 0;
  for (const [dr,dc] of [[0,1],[1,0],[1,1],[1,-1]]) {
    let count = 1;
    for (const s of [-1,1]) { let r=row+dr*s,c=col+dc*s; while(inside(r,c)&&board[r][c]===stone){count++;r+=dr*s;c+=dc*s;} }
    best = Math.max(best,count);
  }
  return best;
}
function aiMove() {
  if (!state.running || state.turn !== 2) return;
  const candidates = [];
  for (let r=0;r<BOARD_SIZE;r++) for(let c=0;c<BOARD_SIZE;c++) if(!state.board[r][c]) {
    const attack=evaluate(state.board,r,c,2), defend=evaluate(state.board,r,c,1);
    let score = attack*attack*10 + defend*defend*8 + Math.random()*2;
    if(state.aiDifficulty==="easy") score=Math.random();
    if(state.aiDifficulty==="hard") score=attack*attack*16+defend*defend*15+Math.random();
    candidates.push({r,c,score});
  }
  candidates.sort((a,b)=>b.score-a.score);
  const pick=candidates[0];
  if(pick) setLocalMove(pick.r,pick.c,2);
}
function stopTimer() { if (state.timer) clearInterval(state.timer); state.timer = null; }
function startTurnClock() {
  stopTimer(); state.seconds=TURN_SECONDS; emit();
  state.timer=setInterval(async()=>{
    if(!state.running) {stopTimer();return;}
    if(state.mode==="online") {
      const { data } = await supabase.from("matches").select("turn_deadline").eq("id",state.onlineMatchId).single();
      const remaining=data?.turn_deadline ? Math.max(0,Math.ceil((new Date(data.turn_deadline).getTime()-Date.now())/1000)) : state.seconds-1;
      state.seconds=remaining;
      if(remaining<=0) {
        // Server-side RPC uses deadline and row lock; repeated clients cannot advance twice.
        await supabase.rpc("expire_turn",{p_match_id:state.onlineMatchId});
      }
    } else {
      state.seconds=Math.max(0,state.seconds-1);
      if(state.seconds===0) {
        state.turn=state.turn===1?2:1;
        state.seconds=TURN_SECONDS;
        emit();
        if(state.mode==="ai" && state.turn===2) window.setTimeout(aiMove,300);
      }
    }
    emit();
  },1000);
}
export async function requestUndo() {
  if (!state.running) return;
  if (state.mode === "online") {
    const { error } = await supabase.rpc("undo_move",{p_match_id:state.onlineMatchId});
    if(error) throw error;
    return;
  }
  const stone=state.mode==="ai"?1:state.turn===1?2:1;
  if(state.undo[stone]<=0) throw new Error("Bạn đã dùng hết lượt hoàn tác.");
  let remove=1;
  if(state.mode==="ai" && state.moves.at(-1)?.stone===2) remove=2;
  for(let i=0;i<remove;i++){const m=state.moves.pop();if(!m)break;state.board[m.row][m.col]=0;}
  state.undo[stone]--;state.winner=0;state.winningCells=[];state.turn=state.moves.length? (state.moves.at(-1).stone===1?2:1):1;
  state.seconds=TURN_SECONDS;emit();startTurnClock();
}
export async function resign() {
  if(!state.running)return;
  if(state.mode==="online"){const {error}=await supabase.rpc("resign_match",{p_match_id:state.onlineMatchId});if(error)throw error;return;}
  state.winner=state.mode==="ai"?(state.turn===1?2:1):(state.turn===1?2:1);
  state.running=false;stopTimer();emit();
}
export async function offerDraw() {
  if(state.mode!=="online") { if(confirm("Kết thúc ván với kết quả hòa?")){state.winner=3;state.running=false;stopTimer();emit();} return; }
  const {error}=await supabase.rpc("offer_draw",{p_match_id:state.onlineMatchId});
  if(error)throw error;
}
export async function respondDraw(accept) {
  const {error}=await supabase.rpc("respond_draw",{p_match_id:state.onlineMatchId,p_accept:accept});
  if(error)throw error;
}
export async function requestRematch() {
  const {error}=await supabase.rpc("request_rematch",{p_match_id:state.onlineMatchId});
  if(error)throw error;
}
export async function respondRematch(accept) {
  const {error}=await supabase.rpc("respond_rematch",{p_match_id:state.onlineMatchId,p_accept:accept});
  if(error)throw error;
}
export async function countdownStart() {
  state.locked=true;emit();
  for(let n=3;n>=1;n--){state.countdown=n;emit();await new Promise(resolve=>setTimeout(resolve,1000));}
  state.countdown=null;state.locked=state.mode==="online"&&state.turn!==state.myStone;emit();
  if(state.running)startTurnClock();
}
export function cleanupGame() { stopTimer(); if(state.realtimeChannel&&supabase)supabase.removeChannel(state.realtimeChannel); state.realtimeChannel=null; }
