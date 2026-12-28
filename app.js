import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getFirestore,collection,doc,getDoc,updateDoc,writeBatch,query,where,onSnapshot} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
// ===== ตั้งค่า =====
const FIREBASE_CONFIG={
  apiKey: "AIzaSyDlDGLzIJPxLMRK3GWzqUnxicVKtEialKE",
  authDomain: "poramin-3a138.firebaseapp.com",
  projectId: "poramin-3a138",
  storageBucket: "poramin-3a138.firebasestorage.app",
  messagingSenderId: "767229002278",
  appId: "1:767229002278:web:10cce1c0e999e1e652dce7"
};
const OCR_WORKER_URL="https://visitor-ai-ocr.poramin130442.workers.dev";
const OVERSTAY_DAYS=2;      // เตือนเมื่อรถเข้าเกินกี่วัน
const AUTO_DELETE_AFTER_EXPORT=true;  // ลบข้อมูลที่ส่งออกเป็น Excel แล้ว (เฉพาะรถที่ออกแล้ว)
const CONFIRM_BEFORE_DELETE=true;     // ถามยืนยันก่อนลบ (ตั้งเป็น false ถ้าต้องการลบทันทีโดยไม่ถาม)
const MANAGER_PIN="CR006121"; // รหัสผ่านหน้าผู้จัดการ
// ==================
const $=id=>document.getElementById(id),DAY=864e5,pad=n=>String(n).padStart(2,"0");
const loc=d=>{d=new Date(d);return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes())};
const fmt=s=>s?new Date(s).toLocaleString("th-TH",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}):"";
const setMsg=t=>{$("msg").textContent=t};
let rows=[],photoFull="",photoThumb="",fdb=null,col=null,saving=false,unlocked=false;
const over=r=>!r.timeOut&&Date.now()-new Date(r.timeIn)>OVERSTAY_DAYS*DAY;
const days=r=>Math.floor((Date.now()-new Date(r.timeIn))/DAY);
const thumbOf=r=>r.thumb||r.photo||"";

// ----- ยี่ห้อ เรียงจากนิยมมากไปน้อย -----
const CAR=["Toyota","Isuzu","Honda","Mitsubishi","Nissan","Mazda","Ford","MG","BYD","Suzuki","GWM (Haval/Ora)","Chevrolet","Mercedes-Benz","BMW","Hyundai","Kia","Volvo","Lexus","Subaru","Tesla","Neta","Chery","Changan","Porsche","Audi","Mini","Volkswagen"],
BIKE=["Honda","Yamaha","Suzuki","GPX","Kawasaki","Vespa","Royal Enfield","Benelli","Ducati","Harley-Davidson","Triumph","BMW"];
function setBrands(){const l=$("type").value==="รถยนต์"?CAR:BIKE,s=$("brand");s.textContent="";[""].concat(l,["อื่นๆ"]).forEach(b=>{const o=document.createElement("option");o.value=b;o.textContent=b||"-- เลือกยี่ห้อ --";s.appendChild(o)});$("brand2").style.display="none"}
$("type").onchange=setBrands;setBrands();
$("purpose").onchange=()=>{$("purpose2").style.display=$("purpose").value==="อื่นๆ"?"block":"none"};
$("brand").onchange=()=>{$("brand2").style.display=$("brand").value==="อื่นๆ"?"block":"none"};

function setAiStatus(text,cls){
  const el=$("aiStatus");
  if(!text){el.hidden=true;return}
  el.textContent=text;
  el.className="aibadge"+(cls?" "+cls:"");
  el.hidden=false;
}
function clearPhoto(){photoFull=photoThumb="";$("photo").value="";$("pvbox").hidden=true;$("pv").removeAttribute("src");$("camTx").textContent="สแกนรถด้วยกล้อง";setAiStatus("")}
function resetForm(){["plate","brand","brand2","model","color","house","purpose","purpose2","tout"].forEach(i=>$(i).value="");$("brand2").style.display="none";$("purpose2").style.display="none";$("tin").value=loc(Date.now());clearPhoto()}
resetForm();

function openTab(n){
  $("p1").hidden=n!=1;$("p2").hidden=n!=2;$("t1").className=n==1?"on":"";$("t2").className=n==2?"on":"";
  if(n==2)renderAll()}
function tab(n){
  if(n==2&&!unlocked){
    $("pinIn").value="";$("pinErr").textContent="";$("pinModal").classList.add("on");
    setTimeout(()=>$("pinIn").focus(),50);return}
  openTab(n)}
$("t1").onclick=()=>tab(1);$("t2").onclick=()=>tab(2);

function checkPin(){
  if($("pinIn").value.trim()===MANAGER_PIN){
    unlocked=true;$("pinModal").classList.remove("on");$("pinIn").value="";openTab(2);
  }else{$("pinErr").textContent="รหัสผ่านไม่ถูกต้อง";$("pinIn").select()}}
$("pinOk").onclick=checkPin;
$("pinCancel").onclick=()=>{$("pinModal").classList.remove("on");$("pinIn").value=""};
$("pinIn").onkeydown=e=>{if(e.key==="Enter")checkPin();if(e.key==="Escape")$("pinCancel").click()};

// ----- วิเคราะห์รูปภาพผ่าน Cloudflare Worker -----
function applyBrand(rawBrand){
  if(!rawBrand)return;
  const list=$("type").value==="รถยนต์"?CAR:BIKE;
  const low=rawBrand.toLowerCase().trim();
  const match=list.find(b=>b.toLowerCase()===low||b.toLowerCase().includes(low)||low.includes(b.toLowerCase().split(" ")[0]));
  if(match){$("brand").value=match;$("brand2").style.display="none"}
  else{$("brand").value="อื่นๆ";$("brand2").style.display="block";$("brand2").value=rawBrand}
}

const normPlate=s=>(s||"").replace(/\s+/g,"").replace(/กรุงเทพมหานคร$/u,"").trim();
const KEYS=["plate","brand","model","color"],MAX_TRIES=6;

async function postOcr(base64DataUrl,signal){
  const raw=(base64DataUrl||"").includes(",")?base64DataUrl.split(",")[1]:(base64DataUrl||"");
  if(!raw)throw new Error("ไม่พบข้อมูลรูปภาพ");
  const res=await fetch(OCR_WORKER_URL,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({imageBase64:raw}),
    signal
  });
  const text=await res.text();
  let info={};
  try{info=JSON.parse(text)}catch(_){throw new Error(text||("HTTP "+res.status))}
  if(!res.ok)throw new Error(info.error||("HTTP "+res.status));
  return info;
}

async function analyzeVehiclePhoto(base64DataUrl){
  if(!OCR_WORKER_URL||OCR_WORKER_URL.includes("YOUR-SUBDOMAIN")){
    setAiStatus("⚠ ยังไม่ได้ตั้งค่า OCR_WORKER_URL ในโค้ด (กรอกข้อมูลรถเองได้)","err");
    return;
  }
  if(!navigator.onLine){
    setAiStatus("📴 ไม่มีอินเทอร์เน็ต ไม่สามารถอ่านป้ายทะเบียนอัตโนมัติได้","err");
    return;
  }
  setAiStatus("✨ กำลังอ่านทะเบียน ยี่ห้อ รุ่น และสีจากรูปภาพ...");
  try{
    const info=await postOcr(base64DataUrl);
    applyInfo(info);
    const found=[info.plate,info.brand,info.model,info.color].filter(Boolean);
    if(found.length)setAiStatus("✓ อ่านข้อมูลสำเร็จ: "+found.join(" · ")+" (ตรวจสอบและกรอกบ้านเลขที่ได้เลย)","ok");
    else setAiStatus("⚠ ไม่พบข้อมูลรถชัดเจนในรูป กรุณากรอกข้อมูลเอง","err");
  }catch(e){
    setAiStatus("⚠ อ่านข้อมูลจากรูปไม่สำเร็จ ("+(e.message||"ผิดพลาด")+") กรุณากรอกเอง","err");
  }
}

function applyInfo(info){
  if(!info)return;
  if(info.type==="รถยนต์"||info.type==="รถจักรยานยนต์"){
    $("type").value=info.type;
    setBrands();
  }
  if(info.plate)$("plate").value=info.plate.trim();
  if(info.brand)applyBrand(info.brand);
  if(info.model)$("model").value=info.model.trim();
  if(info.color)$("color").value=info.color.trim();
}

// ----- สแกนจากกล้องสด: อ่านจนครบแล้วปิดกล้องเอง -----
async function sharpest(v){
  const t=document.createElement("canvas"),g=t.getContext("2d",{willReadFrequently:true});t.width=160;t.height=90;
  let best,top=-1;
  for(let n=0;n<3;n++){
    const c=document.createElement("canvas");c.width=v.videoWidth||1280;c.height=v.videoHeight||720;c.getContext("2d").drawImage(v,0,0);
    g.drawImage(c,0,0,160,90);const p=g.getImageData(0,0,160,90).data;
    let score=0;for(let i=4;i<p.length;i+=4)score+=Math.abs(p[i+1]-p[i-3]);
    if(score>top){top=score;best=c}
    await new Promise(r=>setTimeout(r,100));
  }
  const k=Math.min(1,1280/best.width),o=document.createElement("canvas");o.width=Math.max(1,Math.round(best.width*k));o.height=Math.max(1,Math.round(best.height*k));
  o.getContext("2d").drawImage(best,0,0,o.width,o.height);return o.toDataURL("image/jpeg",.85);
}

async function scanCamera(){
  if(!navigator.onLine||!navigator.mediaDevices?.getUserMedia){$("photo").setAttribute("capture","environment");$("photo").click();return}
  const el=(t,c,x)=>{const n=document.createElement(t);if(c)n.className=c;if(x)n.textContent=x;return n};
  const d=el("dialog","scan"),v=el("video"),st=el("p","","กำลังเปิดกล้อง..."),use=el("button","b","ใช้ภาพนี้"),no=el("button","b s","ยกเลิก");
  v.muted=true;v.playsInline=true;use.type=no.type="button";use.disabled=true;
  d.append(v,st,use,no);document.body.appendChild(d);d.showModal();
  let stream,open=true,acc={},shot="",last="",lastErr="",tries=0,fails=0,extra=0,usedManual=false;
  const ctl=new AbortController();
  const stop=()=>{if(!open)return;open=false;ctl.abort();stream?.getTracks().forEach(t=>t.stop());document.removeEventListener("visibilitychange",hide);d.close();d.remove()};
  const finish=async()=>{
    if(!open)return;stop();
    const img=shot||last;if(!img)return;
    const im=new Image();im.onload=async()=>{
      photoFull=shrink(im,1024,.75);photoThumb=shrink(im,120,.5);$("pv").src=photoThumb;$("pvbox").hidden=false;$("camTx").textContent="สแกนใหม่";
      ["plate","brand","brand2","model","color"].forEach(k=>$(k).value="");$("brand2").style.display="none";
      applyInfo(acc);
      const hasAny=KEYS.some(k=>acc[k]);
      if(!hasAny&&!usedManual){
        await analyzeVehiclePhoto(photoFull);
        return;
      }
      const miss=[["plate","ทะเบียน"],["brand","ยี่ห้อ"],["model","รุ่น"],["color","สี"]].filter(([k])=>!acc[k]).map(x=>x[1]);
      if(miss.length){
        const suffix=lastErr?" ("+lastErr+")":"";
        setAiStatus("อ่านไม่ได้: "+miss.join(", ")+suffix+" กรุณากรอกเอง","err");
      }else{
        setAiStatus("อ่านข้อมูลครบแล้ว ตรวจสอบและกรอกบ้านเลขที่","ok");
      }
    };
    im.src=img;
  };
  const hide=()=>{if(document.hidden)stop()};
  document.addEventListener("visibilitychange",hide);
  no.onclick=stop;d.onclose=stop;
  use.onclick=()=>{usedManual=true;finish()};
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}}});
    if(!open){stream.getTracks().forEach(t=>t.stop());return}
    v.srcObject=stream;await v.play();
  }catch(e){if(open){stop();setAiStatus("เปิดกล้องไม่ได้ กรุณาอนุญาตกล้อง หรือเลือกรูปจากเครื่อง","err")}return}
  st.textContent="ให้ป้ายทะเบียนอยู่กลางจอและใหญ่พอ แล้วถือนิ่งๆ";
  await new Promise(r=>setTimeout(r,700));
  while(open&&tries<MAX_TRIES){
    tries++;
    const frame=await sharpest(v);
    if(!open)return;
    last=frame;use.disabled=false;
    try{
      const info=await postOcr(frame,ctl.signal);
      if(!open)return;
      fails=0;lastErr="";
      const pNow=normPlate(info.plate),pAcc=normPlate(acc.plate);
      if(pNow&&pAcc&&pNow!==pAcc&&!pNow.includes(pAcc)&&!pAcc.includes(pNow)){acc={};extra=0}
      if(info.plate)shot=frame;
      ["type",...KEYS].forEach(k=>{if(info[k])acc[k]=info[k]});
      const got=KEYS.filter(k=>acc[k]).map(k=>acc[k]);
      st.textContent="รอบที่ "+tries+"/"+MAX_TRIES+(got.length?" อ่านได้: "+got.join(" · "):" ยังอ่านไม่ได้ ลองขยับเข้าใกล้");
      if(KEYS.every(k=>acc[k]))break;
      if(acc.plate&&acc.brand&&acc.color&&++extra>1)break;
    }catch(e){
      if(!open)return;
      lastErr=e.message||"ผิดพลาด";
      st.textContent="อ่านไม่สำเร็จ ("+lastErr+") กำลังลองใหม่";
      if(++fails>=3)break;
    }
    await new Promise(r=>setTimeout(r,150));
  }
  await finish();
}

// ----- รูปภาพ: ปุ่มกล้อง, เก็บรูปเต็มแยก collection, รูปย่อเก็บในรายการ -----
function shrink(img,max,q){const s=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(img.width*s));c.height=Math.max(1,Math.round(img.height*s));c.getContext("2d").drawImage(img,0,0,c.width,c.height);return c.toDataURL("image/jpeg",q)}
$("camBtn").onclick=scanCamera;
$("pick").onclick=()=>{$("photo").removeAttribute("capture");$("photo").click()};
$("pvx").onclick=clearPhoto;
$("reScan").onclick=()=>{if(photoFull)analyzeVehiclePhoto(photoFull)};
$("photo").onchange=e=>{
  const f=e.target.files[0];if(!f)return;
  const u=URL.createObjectURL(f),img=new Image();
  img.onload=()=>{
    photoFull=shrink(img,1024,.75);
    photoThumb=shrink(img,120,.5);
    $("pv").src=photoThumb;
    $("pvbox").hidden=false;
    $("camTx").textContent="ถ่ายรูปใหม่";
    URL.revokeObjectURL(u);
    analyzeVehiclePhoto(photoFull);
  };
  img.onerror=()=>{setMsg("อ่านรูปภาพไม่ได้ ลองถ่ายใหม่");URL.revokeObjectURL(u)};
  img.src=u};

const fullCache=new Map();
async function getFull(r){
  if(fullCache.has(r.id))return fullCache.get(r.id);
  let d="";
  if(r.hasPhoto){try{const s=await getDoc(doc(fdb,"photos",r.id));if(s.exists())d=s.data().data||""}catch(e){}}
  else d=r.photo||"";
  if(d)fullCache.set(r.id,d);return d}
async function showPhoto(r){
  const t=thumbOf(r);if(!t)return;
  $("ovimg").src=t;$("ov").classList.add("on");
  const f=await getFull(r);if(f&&$("ov").classList.contains("on"))$("ovimg").src=f}
$("ov").onclick=()=>{$("ov").classList.remove("on");$("ovimg").removeAttribute("src")};

// ----- บันทึกข้อมูล -----
function done(title,plate){
  const d=document.createElement("dialog"),h=document.createElement("b"),p=document.createElement("span"),f=document.createElement("form"),k=document.createElement("button");
  d.className="done";h.textContent=title;p.className="plate";p.textContent=plate;f.method="dialog";k.className="b";k.textContent="ตกลง";
  f.appendChild(k);d.append(h,p,f);d.onclose=()=>d.remove();document.body.appendChild(d);d.showModal()}
$("save").onclick=async()=>{
  if(saving)return;
  const plate=$("plate").value.trim(),sfx=$("house").value.trim().replace(/^429\s*\/\s*/,""),house=sfx?"429/"+sfx:"";
  const purpose=$("purpose").value==="อื่นๆ"?"อื่นๆ"+($("purpose2").value.trim()?": "+$("purpose2").value.trim():""):$("purpose").value;
  if(!plate||!house){setMsg("กรุณากรอกทะเบียนรถและบ้านเลขที่");return}
  if(!col){setMsg("ยังเชื่อมต่อ Firebase ไม่ได้");return}
  if(!navigator.onLine){setMsg("ไม่มีอินเทอร์เน็ต กรุณาเชื่อมต่อก่อนบันทึก");return}
  const tin=$("tin").value?new Date($("tin").value):new Date(),tout=$("tout").value?new Date($("tout").value):null;
  if(tout&&tout<tin){setMsg("เวลาออกต้องไม่ก่อนเวลาเข้า");return}
  if(!tout&&rows.some(r=>!r.timeOut&&r.plate===plate)&&!confirm("ทะเบียน "+plate+" ยังไม่ได้บันทึกออก บันทึกซ้ำหรือไม่?"))return;
  const id="v"+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  saving=true;$("save").disabled=true;setMsg("กำลังบันทึก...");
  try{
    const b=writeBatch(fdb);
    b.set(doc(col,id),{plate,type:$("type").value,brand:$("brand").value==="อื่นๆ"?$("brand2").value.trim():$("brand").value,
      model:$("model").value.trim(),color:$("color").value.trim(),house,purpose,timeIn:tin.toISOString(),timeOut:tout?tout.toISOString():"",
      hasPhoto:!!photoFull,thumb:photoThumb,overstayReason:"",createdAt:Date.now()});
    if(photoFull)b.set(doc(fdb,"photos",id),{data:photoFull});
    await b.commit();done("บันทึกรถเข้าสำเร็จ",plate);
    resetForm();setMsg("✓ บันทึกแล้ว");setTimeout(()=>{if($("msg").textContent==="✓ บันทึกแล้ว")setMsg("")},3000)
  }catch(e){setMsg("บันทึกไม่สำเร็จ: "+(e.code==="permission-denied"?"ไม่มีสิทธิ์ (ตรวจสอบ Rules ใน Firebase)":(e.message||e)))}
  finally{saving=false;$("save").disabled=false}};

// ----- แสดงผล -----
function td(tr,t,cls,label){const c=document.createElement("td");if(label)c.dataset.l=label;
  if(cls==="plate"){const s=document.createElement("span");s.className="plate";s.textContent=t;c.appendChild(s)}
  else{c.textContent=t;if(cls)c.className=cls}
  tr.appendChild(c);return c}
const typing=()=>{const a=document.activeElement;return a&&a.tagName==="INPUT"&&$("open").contains(a)};
function render(){renderAlert();if(!typing())renderOpen();if(!$("p2").hidden)renderAll()}
function renderAlert(){
  const ov=rows.filter(over),al=$("alert");al.textContent="";al.hidden=!ov.length;notifyOverstay(ov);
  document.title=(ov.length?"("+ov.length+") ":"")+"ระบบลงทะเบียนรถผู้มาติดต่อ";
  if(!ov.length)return;
  const b=document.createElement("b");b.textContent="⚠ มีรถเข้าเกิน "+OVERSTAY_DAYS+" วัน "+ov.length+" คัน";al.appendChild(b);
  ov.forEach(r=>{const d=document.createElement("div");d.textContent="• "+r.plate+" — บ้าน "+r.house+" (เข้ามาแล้ว "+days(r)+" วัน)"+(r.overstayReason?" · เหตุผล: "+r.overstayReason:" · ยังไม่ระบุเหตุผล");al.appendChild(d)})}
function renderOpen(){
  const op=$("open"),frag=document.createDocumentFragment(),list=rows.filter(r=>!r.timeOut);
  $("openCnt").textContent=list.length+" คัน";
  list.forEach(r=>{
    const tr=document.createElement("tr");if(over(r))tr.className="over";
    const ca=document.createElement("td"),b=document.createElement("button");ca.className="act";b.className="b exit sm";b.textContent="✔ บันทึกออก";
    b.onclick=async()=>{if(!navigator.onLine){alert("ไม่มีอินเทอร์เน็ต กรุณาเชื่อมต่อก่อนบันทึกออก");return}b.disabled=true;b.textContent="...";
      try{await updateDoc(doc(col,r.id),{timeOut:new Date().toISOString()});done("บันทึกรถออกสำเร็จ",r.plate)}
      catch(e){alert("บันทึกออกไม่สำเร็จ ลองใหม่อีกครั้ง");b.disabled=false;b.textContent="✔ บันทึกออก"}};
    ca.appendChild(b);tr.appendChild(ca);
    td(tr,r.plate,"plate","ทะเบียน");td(tr,[r.type,r.brand,r.model,r.color].filter(Boolean).join(" "),"","รถ");td(tr,r.house,"","บ้านเลขที่");td(tr,r.purpose||"","","เรื่อง");
    td(tr,fmt(r.timeIn)+(over(r)?" ("+days(r)+" วัน)":""),"","เข้า");
    const rc=document.createElement("td");rc.className="rc";
    if(over(r)){rc.dataset.l="เหตุผลที่เข้าเกิน "+OVERSTAY_DAYS+" วัน";
      const w=document.createElement("div");w.className="rs";const i=document.createElement("input");i.placeholder="ระบุเหตุผล";i.maxLength=200;i.value=r.overstayReason||"";
      const sb=document.createElement("button");sb.className="b sm";sb.textContent="บันทึก";
      sb.onclick=async()=>{sb.disabled=true;try{await updateDoc(doc(col,r.id),{overstayReason:i.value.trim()});sb.textContent="✓"}catch(e){alert("บันทึกไม่สำเร็จ")}sb.disabled=false};
      w.append(i,sb);rc.appendChild(w)}
    tr.appendChild(rc);frag.appendChild(tr)});
  if(!frag.children.length){const tr=document.createElement("tr");td(tr,"ไม่มีรถค้างอยู่ ✓");frag.appendChild(tr)}
  op.textContent="";op.appendChild(frag)}
function renderAll(){
  const list=filtered(),at=$("all"),frag=document.createDocumentFragment();
  $("cnt").textContent="พบ "+list.length+" รายการ";
  list.forEach(r=>{
    const tr=document.createElement("tr"),c=document.createElement("td");if(over(r))tr.className="over";
    const t=thumbOf(r);if(t){c.dataset.l="รูป";const i=document.createElement("img");i.loading="lazy";i.decoding="async";i.src=t;i.onclick=()=>showPhoto(r);c.appendChild(i)}
    tr.appendChild(c);td(tr,r.plate,"plate","ทะเบียน");td(tr,r.type||"รถยนต์","","ประเภท");td(tr,r.brand||"-","","ยี่ห้อ");td(tr,r.model||"-","","รุ่น");td(tr,r.color||"-","","สี");td(tr,r.house,"","บ้านเลขที่");td(tr,r.purpose||"","","เรื่อง");td(tr,fmt(r.timeIn),"","เข้า");
    td(tr,r.timeOut?fmt(r.timeOut):"ยังไม่ออก",r.timeOut?"out":"in","ออก");td(tr,r.overstayReason||"","","เหตุผล");frag.appendChild(tr)});
  at.textContent="";at.appendChild(frag)}
$("open").addEventListener("focusout",()=>setTimeout(()=>{if(!typing())renderOpen()},250));
function filtered(){
  const f=$("from").value?new Date($("from").value+"T00:00").getTime():0,t=$("to").value?new Date($("to").value+"T23:59:59").getTime():Infinity,q=$("q").value.trim().toLowerCase();
  return rows.filter(r=>{const x=new Date(r.timeIn).getTime();return x>=f&&x<=t&&(!q||(r.plate+" "+r.house+" "+(r.purpose||"")+" "+(r.model||"")).toLowerCase().includes(q))})}
function week(){$("from").value=loc(Date.now()-6*DAY).slice(0,10);$("to").value=loc(Date.now()).slice(0,10);if(!$("p2").hidden)renderAll()}
$("wk").onclick=week;["from","to","q"].forEach(i=>$(i).oninput=()=>renderAll());

// ----- ลบข้อมูลที่ส่งออกแล้ว (เฉพาะรถที่ออกแล้ว รถที่ยังไม่ออกไม่ถูกลบ) -----
async function purgeExported(list,btn){
  if(!AUTO_DELETE_AFTER_EXPORT)return;
  const del=list.filter(r=>r.timeOut),keep=list.length-del.length;
  if(!del.length)return;
  if(CONFIRM_BEFORE_DELETE&&!confirm("ดาวน์โหลดไฟล์ Excel แล้ว\nลบข้อมูลที่ส่งออก "+del.length+" รายการออกจากระบบหรือไม่?"+(keep?"\n(รถที่ยังไม่ออก "+keep+" คัน จะไม่ถูกลบ)":"")+"\n\nกรุณาตรวจว่าไฟล์ถูกบันทึกในเครื่องแล้ว — การลบกู้คืนไม่ได้"))return;
  btn.textContent="กำลังลบข้อมูล...";
  let n=0;
  try{
    for(let i=0;i<del.length;i+=15){   // ครั้งละ 15 รายการ (ข้อจำกัดของ Firestore Rules)
      const b=writeBatch(fdb),part=del.slice(i,i+15);
      part.forEach(r=>{b.delete(doc(col,r.id));if(r.hasPhoto)b.delete(doc(fdb,"photos",r.id))});
      await b.commit();n+=part.length;part.forEach(r=>fullCache.delete(r.id))}
    toast("🗑 ลบข้อมูลที่ส่งออกแล้ว "+n+" รายการ")
  }catch(e){alert("ลบข้อมูลไม่สำเร็จ (ลบไปแล้ว "+n+" จาก "+del.length+" รายการ): "+(e.code==="permission-denied"?"ตรวจสอบ Rules ใน Firebase":(e.message||e)))}
}

// ----- ดาวน์โหลด Excel พร้อมรูปภาพ -----
let exporting=false;
$("csv").onclick=async()=>{
  if(exporting)return;
  const list=filtered().slice().sort((a,b)=>a.createdAt-b.createdAt);if(!list.length){alert("ไม่มีข้อมูลในช่วงที่เลือก");return}
  if(!window.ExcelJS){alert("โหลดตัวสร้างไฟล์ Excel ไม่ได้ กรุณาเช็กอินเทอร์เน็ตแล้วรีเฟรช");return}
  exporting=true;const btn=$("csv"),old=btn.textContent;btn.disabled=true;
  try{
    const fulls=[];
    for(let i=0;i<list.length;i+=8){btn.textContent="กำลังโหลดรูป "+Math.min(i+8,list.length)+"/"+list.length;
      fulls.push(...await Promise.all(list.slice(i,i+8).map(getFull)))}
    btn.textContent="กำลังสร้างไฟล์...";
    const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("ผู้มาติดต่อ");
    ws.columns=[["รูปภาพ",14],["ลำดับ",7],["ทะเบียนรถ",16],["ประเภท",14],["ยี่ห้อ",16],["รุ่น",16],["สี",10],["บ้านเลขที่",12],["เรื่องที่มาติดต่อ",22],["เวลาเข้า",18],["เวลาออก",18],["เหตุผลเข้าเกิน "+OVERSTAY_DAYS+" วัน",30]].map(([header,width])=>({header,width}));
    ws.getRow(1).font={bold:true};
    list.forEach((r,i)=>{
      const row=ws.addRow(["",i+1,r.plate,r.type||"รถยนต์",r.brand||"",r.model||"",r.color||"",r.house,r.purpose||"",r.timeIn?loc(r.timeIn).replace("T"," "):"",r.timeOut?loc(r.timeOut).replace("T"," "):"ยังไม่ออก",r.overstayReason||""]);
      row.alignment={vertical:"middle"};
      if(fulls[i]&&fulls[i].startsWith("data:image")){row.height=60;
        const id=wb.addImage({base64:fulls[i],extension:"jpeg"});
        ws.addImage(id,{tl:{col:0.1,row:i+1.1},ext:{width:90,height:75}})}});
    const buf=await wb.xlsx.writeBuffer(),a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([buf],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
    a.download="visitors_"+loc(Date.now()).slice(0,10)+".xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
    await purgeExported(list,btn)
  }catch(e){alert("สร้างไฟล์ไม่สำเร็จ: "+(e.message||e))}
  finally{exporting=false;btn.disabled=false;btn.textContent=old}};

// ----- Firebase real-time (ไม่ต้องล็อกอิน) -----
if(FIREBASE_CONFIG.apiKey==="YOUR_API_KEY"){$("cfg").style.display="block"}
else try{
  const app=initializeApp(FIREBASE_CONFIG);fdb=getFirestore(app);col=collection(fdb,"visitors");
  const m1=new Map(),m2=new Map();
  const sync=(m,s)=>{m.clear();s.forEach(d=>m.set(d.id,{id:d.id,...d.data()}));
    rows=[...new Map([...m1,...m2]).values()].sort((a,b)=>b.createdAt-a.createdAt);render()};
  const er=e=>setMsg("เชื่อมต่อไม่ได้: "+(e.code==="permission-denied"?"ไม่มีสิทธิ์อ่านข้อมูล (ตรวจสอบ Rules)":e.message));
  onSnapshot(query(col,where("timeOut","==","")),s=>{notifyNew(s);sync(m2,s)},er);
  onSnapshot(query(col,where("createdAt",">=",Date.now()-8*DAY)),s=>sync(m1,s),er);
}catch(e){setMsg("ตั้งค่า Firebase ไม่ถูกต้อง")}
// ----- แจ้งเตือน (รถเข้าใหม่ / รถเข้าเกินกำหนด) -----
let firstOpen=true,toastT;
function toast(m){const t=$("toast");t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{t.hidden=true},9000)}
$("toast").onclick=()=>{$("toast").hidden=true};
function sysNotify(title,body,tag){
  if(!("Notification" in window)||Notification.permission!=="granted")return;
  const o={body,tag,icon:"icon-192.png",badge:"icon-192.png",vibrate:[200,100,200],renotify:true};
  const fb=()=>{try{new Notification(title,o)}catch(e){}};
  if(navigator.serviceWorker)navigator.serviceWorker.ready.then(r=>r.showNotification(title,o)).catch(fb);else fb()}
function alertUser(title,body,tag){
  if(document.visibilityState==="visible"){toast(title+" — "+body);if(navigator.vibrate)navigator.vibrate([200,100,200])}
  else sysNotify(title,body,tag)}
function notifyNew(snap){
  if(firstOpen){firstOpen=false;return}
  snap.docChanges().forEach(ch=>{
    if(ch.type==="added"&&!ch.doc.metadata.hasPendingWrites){const r=ch.doc.data();
      alertUser("🚗 รถเข้าใหม่ "+r.plate,"บ้าน "+r.house+(r.purpose?" · "+r.purpose:""),ch.doc.id)}})}
function notifyOverstay(ov){
  if(!ov.length||!col)return;
  let seen;try{seen=JSON.parse(localStorage.ovSeen||"[]")}catch(e){seen=[]}
  const fresh=ov.filter(r=>!seen.includes(r.id));if(!fresh.length)return;
  try{localStorage.ovSeen=JSON.stringify(seen.concat(fresh.map(r=>r.id)).slice(-300))}catch(e){}
  alertUser("⚠ รถเข้าเกิน "+OVERSTAY_DAYS+" วัน "+fresh.length+" คัน",fresh.slice(0,3).map(r=>r.plate+" (บ้าน "+r.house+")").join(", ")+(fresh.length>3?" ...":""),"overstay")}
const updBell=()=>{$("bell").hidden=!("Notification" in window)||Notification.permission!=="default"};
$("bell").onclick=async()=>{
  const p=await Notification.requestPermission();updBell();
  if(p==="granted")sysNotify("🔔 เปิดการแจ้งเตือนแล้ว","จะแจ้งเมื่อมีรถเข้าใหม่และรถเข้าเกินกำหนด","test");
  else toast("ไม่ได้อนุญาตการแจ้งเตือน เปิดได้ที่การตั้งค่าของเบราว์เซอร์/แอป")};
updBell();

// ----- PWA: ติดตั้งแอป / ออฟไลน์ -----
const updOff=()=>{$("off").style.display=navigator.onLine?"none":"block"};
addEventListener("online",updOff);addEventListener("offline",updOff);updOff();
let deferred=null;
const standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone;
const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferred=e;if(!standalone)$("inst").hidden=false});
addEventListener("appinstalled",()=>{$("inst").hidden=true;deferred=null});
if(ios&&!standalone)$("inst").hidden=false;
$("inst").onclick=async()=>{
  if(deferred){deferred.prompt();await deferred.userChoice;deferred=null;$("inst").hidden=true}
  else alert('iPhone/iPad: กดปุ่มแชร์ (สี่เหลี่ยมมีลูกศรชี้ขึ้น) ใน Safari แล้วเลือก "เพิ่มไปยังหน้าจอโฮม"')};
if("serviceWorker" in navigator)addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));

setInterval(render,60000);week();
