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
let audio="",recorder;
function setAudio(src){audio=src;$("player").hidden=$("drop").hidden=!src;if(src)$("player").src=src;else{$("player").removeAttribute("src");$("file").value=""}}
function keep(blob){
  if(blob.size>1500000){$("msg").textContent="That clip is too big. Keep it under 1.5 MB.";return}
  const r=new FileReader();r.onload=()=>setAudio(r.result);r.readAsDataURL(blob);
}
$("file").onchange=()=>{const f=$("file").files[0];if(f)keep(f)};
$("drop").onclick=()=>setAudio("");
$("rec").onclick=async()=>{
  if(recorder&&recorder.state==="recording"){recorder.stop();return}
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true}),parts=[];
    recorder=new MediaRecorder(stream);recorder.ondataavailable=e=>parts.push(e.data);
    recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());$("rec").textContent="Record";$("add").disabled=false;keep(new Blob(parts,{type:recorder.mimeType}))};
    recorder.start();$("rec").textContent="Stop recording";$("add").disabled=true;
    const r=recorder;setTimeout(()=>{if(r.state==="recording")r.stop()},60000);
  }catch(e){$("msg").textContent="Couldn’t use the mic here. Upload an audio file instead."}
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
