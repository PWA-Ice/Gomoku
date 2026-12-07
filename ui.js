import { supabase, getErrorMessage } from "./supabase.js";
import { initAuth, watchAuth, login, register, logout, getProfile, isLoggedIn, isAdmin, updateProfile, changePassword } from "./auth.js";
import { startLocalGame, setGameChangeHandler, getGameState, playAt, requestUndo, resign, offerDraw, respondDraw, requestRematch, respondRematch, cleanupGame } from "./game.js";
import { startMatchmaking, createRoom, joinRoom, searchPlayers, invitePlayer, respondInvite, setMatchCallbacks, initPresence, leaveOnlineMatch } from "./matchmaking.js";
import { loadPlayers, setBan, adjustStats, setRole } from "./admin.js";

const $=id=>document.getElementById(id);
let deferredInstallPrompt=null, currentRank="score";
const toast=(message,type="info")=>{const el=document.createElement("div");el.className=`toast ${type}`;el.textContent=message;$("toastRoot").append(el);setTimeout(()=>el.remove(),3600);};
function modal(title,body,actions=[]) {
  const root=$("modalRoot");root.innerHTML="";
  const backdrop=document.createElement("div");backdrop.className="modal-backdrop";
  const card=document.createElement("div");card.className="modal-card";
  const heading=document.createElement("div");heading.className="modal-heading";
  const h=document.createElement("h3");h.textContent=title;const close=document.createElement("button");close.className="icon-button";close.textContent="×";close.onclick=closeModal;
  heading.append(h,close);card.append(heading);
  const content=document.createElement("div");content.className="modal-content";
  if(typeof body==="string")content.innerHTML=body;else content.append(body);
  card.append(content);
  const footer=document.createElement("div");footer.className="modal-actions";
  actions.forEach(a=>{const b=document.createElement("button");b.className=`btn ${a.className||"btn-primary"}`;b.textContent=a.label;b.onclick=async()=>{try{await a.onClick?.();}catch(e){toast(getErrorMessage(e),"error");}};footer.append(b);});
  if(actions.length)card.append(footer);backdrop.append(card);root.append(backdrop);root.classList.remove("hidden");
}
function closeModal(){$("modalRoot").classList.add("hidden");$("modalRoot").innerHTML="";}
function authModal(initial="login") {
  const wrap=document.createElement("div");
  wrap.innerHTML=`<div class="auth-tabs"><button type="button" data-auth="login" class="tab ${initial==="login"?"active":""}">Đăng nhập</button><button type="button" data-auth="register" class="tab ${initial==="register"?"active":""}">Đăng ký</button></div><form id="authForm" class="form-stack"><div id="authFields"></div><button class="btn btn-primary" id="authSubmit">Tiếp tục</button><p class="form-note" id="authNote"></p></form>`;
  let mode=initial;
  const render=()=>{
    wrap.querySelectorAll("[data-auth]").forEach(b=>b.classList.toggle("active",b.dataset.auth===mode));
    const fields=wrap.querySelector("#authFields");
    fields.innerHTML=mode==="login"
      ? `<label>Email<input class="field" name="email" type="email" required></label><label>Mật khẩu<input class="field" name="password" type="password" required></label>`
      : `<label>Email<input class="field" name="email" type="email" required></label><label>Họ tên<input class="field" name="fullName" maxlength="60" required></label><label>ID game<input class="field" name="gameId" placeholder="@ten_nguoi_choi" pattern="@[A-Za-z0-9_]{3,20}" required></label><label>Mật khẩu (ít nhất 8 ký tự)<input class="field" name="password" type="password" minlength="8" required></label><label>Avatar mẫu<input class="field" name="avatarUrl" placeholder="https://..."></label><label>Hoặc tải avatar<input class="field" name="avatarFile" type="file" accept="image/*"></label>`;
    wrap.querySelector("#authSubmit").textContent=mode==="login"?"Đăng nhập":"Tạo tài khoản";
  };
  wrap.addEventListener("click",e=>{const b=e.target.closest("[data-auth]");if(b){mode=b.dataset.auth;render();}});
  wrap.querySelector("#authForm").addEventListener("submit",async e=>{
    e.preventDefault();const fd=new FormData(e.currentTarget);
    try{
      if(mode==="login")await login(fd.get("email"),fd.get("password"));
      else {const result=await register({email:fd.get("email"),fullName:fd.get("fullName"),gameId:fd.get("gameId"),password:fd.get("password"),avatarUrl:fd.get("avatarUrl"),avatarFile:fd.get("avatarFile")?.size?fd.get("avatarFile"):null});if(result.needsEmailConfirmation){toast("Đã đăng ký. Hãy xác nhận email rồi đăng nhập.");closeModal();return;}}
      closeModal();await afterAuth();toast("Đăng nhập thành công.","success");
    }catch(err){wrap.querySelector("#authNote").textContent=getErrorMessage(err);}
  });
  render();modal("Tài khoản Gomoku",wrap);
}
function requireLogin(action){if(!isLoggedIn()){authModal();return false;}return true;}
function showPage(name) {
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id===`${name}Page`));
  document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.page===name));
  if(name==="leaderboard")loadLeaderboard().catch(e=>toast(getErrorMessage(e),"error"));
  if(name==="admin")renderAdmin().catch(e=>toast(getErrorMessage(e),"error"));
  if(name==="settings")fillSettings();
}
async function afterAuth(){
  const profile=getProfile();$("accountButton").textContent=profile?profile.game_id:"Đăng nhập";
  document.querySelectorAll(".admin-only").forEach(el=>el.classList.toggle("hidden",!isAdmin()));
  if(profile){await initPresence().catch(e=>console.warn(e));}
}
function fillSettings(){const p=getProfile();if(!p)return;$("settingName").value=p.full_name||"";$("settingGameId").value=p.game_id||"";$("settingAvatarUrl").value=p.avatar_url||"";}
function renderBoard(s){
  const board=$("board");board.innerHTML="";
  board.style.setProperty("--board-size",15);
  for(let r=0;r<15;r++)for(let c=0;c<15;c++){
    const cell=document.createElement("button");cell.className="cell";cell.type="button";cell.setAttribute("role","gridcell");cell.setAttribute("aria-label",`Hàng ${r+1}, cột ${c+1}`);
    const stone=s.board[r][c];
    if(stone){const piece=document.createElement("span");piece.className=`piece ${stone===1?"piece-black":"piece-white"}`;const dot=document.createElement("i");dot.className="piece-dot";piece.append(dot);cell.append(piece);}
    if(s.moves.at(-1)?.row===r&&s.moves.at(-1)?.col===c)cell.classList.add("last-move");
    if(s.winningCells.some(([wr,wc])=>wr===r&&wc===c))cell.classList.add("winning");
    cell.disabled=Boolean(stone)||!s.running||s.locked;
    cell.addEventListener("click",()=>playAt(r,c).catch(e=>toast(getErrorMessage(e),"error")));
    board.append(cell);
  }
  $("turnClock").textContent=s.seconds;
  $("gameStatus").textContent=s.winner===1?"Quân Đen chiến thắng":s.winner===2?"Quân Trắng chiến thắng":s.winner===3?"Ván đấu hòa":s.running?`Lượt ${s.turn===1?"Đen":"Trắng"}`:"Đang chờ";
  $("gameHint").textContent=s.running?`Đến lượt quân ${s.turn===1?"Đen":"Trắng"}.`:"Ván đấu đã kết thúc.";
  $("undoLeft").textContent=s.undo[s.mode==="ai"?1:s.turn]??2;
  $("undoBtn").disabled=!s.running||!s.undo[s.mode==="ai"?1:s.turn];
  $("drawBtn").disabled=!s.running;$("resignBtn").disabled=!s.running;
  $("countdown").classList.toggle("hidden",!s.countdown);$("countdown").textContent=s.countdown||"";
  if(s.winner)showLocalResult(s);
}
function showLocalResult(s){
  if($("modalRoot").dataset.resultShown==="yes")return;
  $("modalRoot").dataset.resultShown="yes";
  const text=s.winner===3?"Ván đấu hòa.":`Người thắng: ${s.winner===1?$("blackName").textContent:$("whiteName").textContent}`;
  modal("Kết quả trận đấu",`<p class="result-message">${text}</p>`,[{label:"Chơi lại",onClick:()=>{closeModal();$("modalRoot").dataset.resultShown="";startLocalGame(s.mode,s.aiDifficulty);}},{label:"Trang chủ",className:"btn-soft",onClick:()=>{closeModal();showPage("home");}}]);
}
setGameChangeHandler(renderBoard);
function openGame(mode,difficulty){
  $("modalRoot").dataset.resultShown="";showPage("game");
  $("blackName").textContent=getProfile()?.game_id||"Người chơi 1";
  $("whiteName").textContent=mode==="ai"?"Gomoku AI":"Người chơi 2";
  $("blackSymbol").textContent="Quân Đen";$("whiteSymbol").textContent="Quân Trắng";
  startLocalGame(mode,difficulty);
}
async function loadLeaderboard(){
  const {data,error}=await supabase.from("leaderboard").select("*").order(currentRank==="score"?"score":"wins",{ascending:false}).order("wins",{ascending:false}).limit(50);
  if(error)throw error;
  const root=$("leaderboardList");root.innerHTML="";
  if(!data?.length){root.innerHTML='<p class="muted">Chưa có dữ liệu xếp hạng.</p>';return;}
  data.forEach((p,i)=>{const row=document.createElement("div");row.className="rank-row";row.innerHTML=`<span class="rank-number">${i+1}</span><span class="rank-avatar">${p.full_name?.slice(0,1)||"?"}</span><span class="rank-user"><b></b><small></small></span><strong class="rank-score"></strong>`;row.querySelector("b").textContent=p.full_name;row.querySelector("small").textContent=p.game_id;row.querySelector(".rank-score").textContent=currentRank==="score"?`${p.score} điểm`:`${p.wins} thắng`;root.append(row);});
}
async function renderAdmin(){
  if(!isAdmin())throw new Error("Không có quyền truy cập.");
  const players=await loadPlayers($("adminSearch").value);const root=$("adminPlayers");root.innerHTML="";
  players.forEach(p=>{
    const row=document.createElement("div");row.className="admin-row";
    const info=document.createElement("div");info.innerHTML=`<b></b><small></small>`;info.querySelector("b").textContent=`${p.full_name} (${p.game_id})`;info.querySelector("small").textContent=`${p.email} • ${p.score} điểm • ${p.wins} thắng / ${p.losses} thua • ${p.role}`;
    const controls=document.createElement("div");controls.className="admin-controls";
    const ban=document.createElement("button");ban.className="btn btn-soft";ban.textContent=p.is_banned?"Mở khóa":"Khóa";ban.onclick=async()=>{try{await setBan(p.id,!p.is_banned);await renderAdmin();}catch(e){toast(getErrorMessage(e),"error");}};
    const stats=document.createElement("button");stats.className="btn btn-soft";stats.textContent="Sửa điểm";stats.onclick=()=>{const score=prompt("Điểm số",p.score);if(score===null)return;const wins=prompt("Số trận thắng",p.wins);const losses=prompt("Số trận thua",p.losses);adjustStats(p.id,Number(score),Number(wins),Number(losses)).then(renderAdmin).catch(e=>toast(getErrorMessage(e),"error"));};
    const role=document.createElement("button");role.className="btn btn-soft";role.textContent=p.role==="admin"?"Hủy admin":"Cấp admin";role.onclick=()=>{if(confirm("Xác nhận thay đổi quyền?"))setRole(p.id,p.role==="admin"?"user":"admin").then(renderAdmin).catch(e=>toast(getErrorMessage(e),"error"));};
    controls.append(ban,stats,role);row.append(info,controls);root.append(row);
  });
}
setMatchCallbacks({
  onInvite:invite=>{
    const wrap=document.createElement("div");wrap.innerHTML=`<p><b class="invite-name"></b> mời bạn tham gia trận Gomoku.</p><p class="muted invite-id"></p>`;
    wrap.querySelector(".invite-name").textContent=invite.from_name||"Người chơi";wrap.querySelector(".invite-id").textContent=invite.from_game_id||"";
    modal("Lời mời đấu",wrap,[{label:"Chấp nhận",onClick:async()=>{await respondInvite(invite.id,true);closeModal();showPage("game");}},{label:"Từ chối",className:"btn-soft",onClick:async()=>{await respondInvite(invite.id,false);closeModal();}}]);
  },
  onMatch:row=>{if(row.status==="searching"){toast("Đang tìm đối thủ...");return;}showPage("game");toast("Đã tìm thấy đối thủ!");},
  onDraw:()=>modal("Yêu cầu hòa","Đối thủ muốn kết thúc ván đấu với kết quả hòa.",[{label:"Chấp nhận",onClick:()=>respondDraw(true)},{label:"Từ chối",className:"btn-soft",onClick:()=>respondDraw(false)}]),
  onRematch:()=>modal("Đấu lại","đối phương đã yêu cầu đấu lại",[ {label:"Đồng ý",onClick:()=>respondRematch(true)},{label:"Từ chối",className:"btn-soft",onClick:()=>respondRematch(false)} ])
});
document.addEventListener("click",async e=>{
  const page=e.target.closest("[data-page]");if(page){const name=page.dataset.page;if(page.classList.contains("protected")&&!requireLogin())return;if(name==="admin"&&!isAdmin()){toast("Chỉ admin mới được truy cập.","error");return;}showPage(name);return;}
  const action=e.target.closest("[data-action]")?.dataset.action;if(!action)return;
  if(!requireLogin())return;
  try{
    if(action==="matchmaking"){showPage("game");$("gameStatus").textContent="Đang tìm đối thủ...";await startMatchmaking();}
    if(action==="create-room"){const room=await createRoom();modal("Phòng đã được tạo",`<p>Gửi mã này cho bạn bè để cùng chơi:</p><div class="room-code">${room.code}</div>`,[{label:"Sao chép mã",onClick:async()=>{await navigator.clipboard.writeText(room.code);toast("Đã sao chép mã phòng.","success");}},{label:"Đóng",className:"btn-soft",onClick:closeModal}]);}
    if(action==="join-room"){const code=$("roomCodeInput").value;if(!/^[A-Za-z0-9]{6}$/.test(code))throw new Error("Mã phòng phải gồm đúng 6 ký tự.");await joinRoom(code);showPage("game");}
    if(action==="search-player")await doPlayerSearch();
  }catch(err){toast(getErrorMessage(err),"error");}
});
async function doPlayerSearch(){
  const results=await searchPlayers($("playerSearch").value);const root=$("playerSearchResults");root.innerHTML="";
  results.forEach(p=>{const row=document.createElement("button");row.className="search-player";row.innerHTML=`<span class="search-avatar"></span><span><b></b><small></small></span>`;row.querySelector("b").textContent=p.full_name;row.querySelector("small").textContent=p.game_id;row.onclick=()=>showPlayerCard(p);root.append(row);});
  if(!results.length)root.textContent="Không tìm thấy người chơi.";
}
function showPlayerCard(p){
  const wrap=document.createElement("div");wrap.className="form-stack";
  const details=[["Họ tên",p.full_name],["ID game",p.game_id],["Email",p.email],["Số ván thắng",p.wins],["Số ván thua",p.losses],["Trạng thái",p.is_online?"Online":"Offline"]];
  details.forEach(([k,v])=>{const line=document.createElement("p");line.className="detail-line";const b=document.createElement("b");b.textContent=k;const span=document.createElement("span");span.textContent=v??"—";line.append(b,span);wrap.append(line);});
  const canInvite=p.is_online&&!p.in_match;
  modal("Thông tin người chơi",wrap,canInvite?[{label:"Mời đấu",onClick:async()=>{await invitePlayer(p.id);toast("Đã gửi lời mời.","success");closeModal();}},{label:"Đóng",className:"btn-soft",onClick:closeModal}]:[{label:"Đóng",className:"btn-soft",onClick:closeModal}]);
}
$("localPlayBtn").onclick=()=>openGame("local","medium");
$("aiPlayBtn").onclick=()=>openGame("ai",$("aiDifficulty").value);
$("backHomeBtn").onclick=async()=>{await leaveOnlineMatch().catch(()=>{});showPage("home");};
$("undoBtn").onclick=()=>requestUndo().catch(e=>toast(getErrorMessage(e),"error"));
$("drawBtn").onclick=()=>offerDraw().catch(e=>toast(getErrorMessage(e),"error"));
$("resignBtn").onclick=()=>{if(confirm("Bạn chắc chắn muốn xin thua?"))resign().catch(e=>toast(getErrorMessage(e),"error"));};
$("accountButton").onclick=()=>isLoggedIn()?modal("Tài khoản",`<p>${getProfile().full_name} (${getProfile().game_id})</p>`,[{label:"Đăng xuất",className:"btn-danger",onClick:async()=>{await logout();closeModal();await afterAuth();toast("Đã đăng xuất.");}},{label:"Đóng",className:"btn-soft",onClick:closeModal}]):authModal();
$("profileForm").onsubmit=async e=>{e.preventDefault();try{await updateProfile({fullName:$("settingName").value,gameId:$("settingGameId").value,avatarUrl:$("settingAvatarUrl").value,avatarFile:$("settingAvatarFile").files[0]});toast("Đã lưu hồ sơ.","success");}catch(err){toast(getErrorMessage(err),"error");}};
$("passwordForm").onsubmit=async e=>{e.preventDefault();try{await changePassword($("oldPassword").value,$("newPassword").value);e.target.reset();toast("Đã đổi mật khẩu.","success");}catch(err){toast(getErrorMessage(err),"error");}};
document.querySelectorAll("[data-rank]").forEach(b=>b.onclick=()=>{currentRank=b.dataset.rank;document.querySelectorAll("[data-rank]").forEach(x=>x.classList.toggle("active",x===b));loadLeaderboard().catch(e=>toast(getErrorMessage(e),"error"));});
$("searchPlayerBtn").onclick=()=>doPlayerSearch().catch(e=>toast(getErrorMessage(e),"error"));
$("adminSearchBtn").onclick=()=>renderAdmin().catch(e=>toast(getErrorMessage(e),"error"));
$("installButton").onclick=async()=>{if(deferredInstallPrompt){deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;}else toast("Trên iPhone/iPad: mở Safari → Chia sẻ → Thêm vào màn hình chính.");};
$("iosHelpButton").onclick=()=>modal("Cài đặt trên iPhone / iPad",`<ol class="install-steps"><li>Mở trang web bằng Safari (không dùng trình duyệt bên trong ứng dụng).</li><li>Nhấn nút Chia sẻ ở thanh công cụ.</li><li>Chọn “Thêm vào màn hình chính”.</li><li>Nhấn “Thêm” để hoàn tất.</li></ol>`);
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstallPrompt=e;});
window.addEventListener("online",()=>{$("connectionState").innerHTML="<i></i> Đã kết nối";});
window.addEventListener("offline",()=>{$("connectionState").innerHTML="<i></i> Ngoại tuyến";});
if("serviceWorker" in navigator && location.protocol!=="file:")navigator.serviceWorker.register("./sw.js").catch(console.error);
try{await initAuth();await afterAuth();watchAuth(()=>afterAuth());}catch(e){toast(getErrorMessage(e),"error");}
if(!supabase){$("connectionState").innerHTML="<i></i> Chưa cấu hình";}