const $=id=>document.getElementById(id);
const colors={Pink:"#f4b8c4",Butter:"#f6dc8b",Mint:"#aedcc4",Lilac:"#cdbcf0",Kraft:"#d8b48a"};
let letters=[],color=colors.Pink,read=new Set();
try{const s=JSON.parse(localStorage.getItem("ow"));if(s){letters=s.letters||[];$("to").value=s.to||""}}catch(e){}
const save=()=>{try{localStorage.setItem("ow",JSON.stringify({letters,to:$("to").value}))}catch(e){$("msg").textContent="Not enough space to save this. It will be gone if you reload."}};
function el(tag,text,fn){const e=document.createElement(tag);e.textContent=text;if(fn)e.onclick=fn;return e}
["you’re sad","you’re happy","you miss me","you can’t sleep"].forEach(t=>$("ideas").append(el("button",t,()=>$("when").value=t)));
Object.entries(colors).forEach(([name,c])=>{const b=el("button","",()=>{color=c;[...$("colors").children].forEach(x=>x.setAttribute("aria-pressed",x===b))});b.className="sw";b.style.setProperty("--c",c);b.setAttribute("aria-label",name);b.setAttribute("aria-pressed",c===color);$("colors").append(b)});
const locked=d=>!!d&&d>new Date().toLocaleDateString("en-CA");
const nice=d=>new Date(d+"T00:00").toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"});
function burst(){
  if(matchMedia("(prefers-reduced-motion:reduce)").matches)return;
  for(let i=0;i<36;i++){const h=el("span",["💗","🌸","✨","💕"][i%4]);h.className="fall";h.setAttribute("aria-hidden","true");h.style.left=Math.random()*95+"vw";h.style.fontSize=16+Math.random()*18+"px";h.style.animationDelay=Math.random()*.8+"s";h.onanimationend=()=>h.remove();document.body.append(h)}
}
const ICON='<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/></svg>',STOP='<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor"/></svg>',MAX=3000000;
let audio="",recorder;
function mic(state,sub){$("vstate").textContent=state;$("vtime").textContent=sub}
function setAudio(src){audio=src;$("player").hidden=$("drop").hidden=!src;if(src){$("player").src=src;mic("Voice note added","Tap to record a new one")}else{$("player").removeAttribute("src");mic("Tap to record","Record as long as you like")}}
function keep(blob){
  if(blob.size>MAX){$("msg").textContent="That recording is too long to save here.";return}
  const r=new FileReader();r.onload=()=>setAudio(r.result);r.readAsDataURL(blob);
}
$("drop").onclick=()=>setAudio("");
$("rec").onclick=async()=>{
  if(recorder&&recorder.state==="recording"){recorder.stop();return}
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true}),parts=[];let size=0;
    recorder=new MediaRecorder(stream,{audioBitsPerSecond:24000});recorder.ondataavailable=e=>{parts.push(e.data);size+=e.data.size;if(size>MAX*.95&&recorder.state==="recording"){recorder.stop();$("msg").textContent="That’s the longest a voice note can be here, so it stopped."}};
    let t0,tick;recorder.onstop=()=>{clearInterval(tick);stream.getTracks().forEach(t=>t.stop());$("rec").classList.remove("on");$("rec").innerHTML=ICON;$("add").disabled=false;keep(new Blob(parts,{type:recorder.mimeType}))};
    recorder.start(1000);$("rec").classList.add("on");$("rec").innerHTML=STOP;$("add").disabled=true;t0=Date.now();mic("Recording… tap to stop","0:00");tick=setInterval(()=>{const s=Math.floor((Date.now()-t0)/1000);mic("Recording… tap to stop",Math.floor(s/60)+":"+String(s%60).padStart(2,"0"))},250);
  }catch(e){$("msg").textContent="Couldn’t use the mic here. Check that mic access is allowed for this site."}
};
const mine=l=>(l.to||"").toLowerCase()===$("to").value.trim().toLowerCase();
letters.forEach(l=>l.to??=$("to").value.trim());
let editing=null;
function edit(l){
  editing=l;$("name").value=l.title||"";$("when").value=l.when;$("text").value=l.text;$("date").value=l.date||"";setAudio(l.audio||"");
  const b=$("colors").children[Object.values(colors).indexOf(l.color)];if(b)b.click();
  $("add").textContent="Save changes 💗";$("when").focus();$("when").scrollIntoView({block:"center"});
}
const label=l=>l.title||"Open when "+l.when;
function list(){
  $("list").replaceChildren(...letters.map((l,i)=>{if(!mine(l))return "";const li=el("li","");li.append(el("span",label(l)+(l.date?" 🔒 "+nice(l.date):"")),el("button","Edit",()=>edit(l)),el("button","Remove",()=>{if(editing===l){editing=null;$("add").textContent="Seal with love 💗";$("name").value=$("when").value=$("text").value=$("date").value="";setAudio("")}letters.splice(i,1);read.clear();save();list()}));return li}));
}
$("add").onclick=()=>{
  const when=$("when").value.trim(),text=$("text").value.trim();
  if(!(when||$("name").value.trim())||!text){$("msg").textContent="Add a moment or a name, plus your letter.";return}
  const at=letters.indexOf(editing);letters.splice(at<0?letters.length:at,at<0?0:1,{to:$("to").value.trim(),title:$("name").value.trim(),when,text,color,audio,date:$("date").value});editing=null;read.clear();$("name").value="";$("add").textContent="Seal with love 💗";setAudio("");$("when").value=$("text").value=$("date").value="";$("msg").textContent="Yay, your letter is sealed! 🌸";save();list();
};
$("to").oninput=()=>{save();list()};
$("preview").onclick=()=>{
  if(!letters.some(mine)){$("msg").textContent="Seal at least one letter for this name first.";return}
  const to=$("to").value.trim();
  $("title").textContent=to?"Letters for "+to:"Letters for you";
  $("letter").replaceChildren();
  $("grid").replaceChildren(...letters.map((l,i)=>{if(!mine(l))return "";const b=el("button",label(l)+(locked(l.date)?" 🔒 "+nice(l.date):""));b.className="env"+(read.has(i)?" read":"");b.style.setProperty("--c",l.color);
    b.onclick=()=>{if(locked(l.date)){const p=el("div","No peeking yet! This one opens on "+nice(l.date)+" 🎀");p.className="paper";p.style.setProperty("--c",l.color);$("letter").replaceChildren(p);return}b.classList.add("opening");read.add(i);setTimeout(()=>{b.classList.remove("opening");b.classList.add("read");const p=el("div",l.text);p.className="paper";p.style.setProperty("--c",l.color);$("letter").replaceChildren(p);p.classList.add("unfold");if(l.audio){const a=el("audio","");a.controls=true;a.src=l.audio;a.style.cssText="display:block;width:100%;margin-top:16px";p.append(a)}burst();p.scrollIntoView({behavior:"smooth",block:"nearest"})},500)};return b}));
  $("write").hidden=true;$("box").hidden=false;scrollTo(0,0);
};
$("back").onclick=()=>{$("box").hidden=true;$("write").hidden=false};
list();
