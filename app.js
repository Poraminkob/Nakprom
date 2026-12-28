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
const OCR_MAX_PX=960;
const OCR_QUALITY=0.72;
const OCR_TIMEOUT_MS=12000;
// ==================
const $=id=>document.getElementById(id),DAY=864e5,pad=n=>String(n).padStart(2,"0");
const loc=d=>{d=new Date(d);return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes())};
const fmt=s=>s?new Date(s).toLocaleString("th-TH",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}):"";
const setMsg=t=>{$("msg").textContent=t};
let rows=[],photoFull="",photoThumb="",fdb=null,col=null,saving=false,unlocked=false,ocrSeq=0;
const over=r=>!r.timeOut&&Date.now()-new Date(r.timeIn)>OVERSTAY_DAYS*DAY;
const days=r=>Math.floor((Date.now()-new Date(r.timeIn))/DAY);
const thumbOf=r=>r.thumb||r.photo||"";

// ----- ยี่ห้อ เรียงจากนิยมมากไปน้อย -----
const CAR=["Toyota","Isuzu","Honda","Mitsubishi","Nissan","Mazda","Ford","MG","BYD","Suzuki","GWM (Haval/Ora)","Chevrolet","Mercedes-Benz","BMW","Hyundai","Kia","Volvo","Lexus","Subaru","Tesla","Neta","Chery","Changan","Porsche","Audi","Mini","Volkswagen"],
BIKE=["Honda","Yamaha","Suzuki","GPX","Kawasaki","Vespa","Royal Enfield","Benelli","Ducati","Harley-Davidson","Triumph","BMW"];
function setBrands(){const l=$("type").value==="รถยนต์"?CAR:BIKE,s=$("brand");s.textContent="";[""].concat(l,["อื่นๆ"]).forEach(b=>{const o=document.createElement("option");o.value=b;o.textContent=b\vert{}\vert{}"-- เลือกยี่ห้อ --";s.appendChild(o)});$("brand2").style.display="none"}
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
function clearPhoto(){ocrSeq++;photoFull=photoThumb="";$("photo").value="";$("pvbox").hidden=true;$("pv").removeAttribute("src");$("camTx").textContent="ถ่ายรูปรถ";setAiStatus("")}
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

// ----- วิเคราะห์รูปภาพผ่าน Cloudflare Worker (ถ่ายครั้งเดียวจบ) -----
function applyBrand(rawBrand){
  if(!rawBrand)return;
  const list=$("type").value==="รถยนต์"?CAR:BIKE;
  const low=rawBrand.toLowerCase().trim();
  const match=list.find(b=>b.toLowerCase()===low||b.toLowerCase().includes(low)||low.includes(b.toLowerCase().split(" ")[0]));
  if(match){$("brand").value=match;$("brand2").style.display="none"}
  else{$("brand").value="อื่นๆ";$("brand2").style.display="block";$("brand2").value=rawBrand}
}

function clearVehicleFields(){
  ["plate","brand","brand2","model","color"].forEach(k=>$(k).value="");
  $("brand2").style.display="none";
}

function applyInfo(info){
  clearVehicleFields();
  if(!info)return;
  if(info.type==="รถยนต์"||info.type==="รถจักรยานยนต์"){
    $("type").value=info.type;
    setBrands();
  }
  if(info.plate)$("plate").value=String(info.plate).trim();
  if(info.brand)applyBrand(String(info.brand).trim());
  if(info.model)$("model").value=String(info.model).trim();
  if(info.color)$("color").value=String(info.color).trim();
}

async function analyzeVehiclePhoto(base64DataUrl){
  const seq=++ocrSeq;
  if(!OCR_WORKER_URL||OCR_WORKER_URL.includes("YOUR-SUBDOMAIN")){
    setAiStatus("⚠ ยังไม่ได้ตั้งค่า OCR_WORKER_URL ในโค้ด (กรอกข้อมูลรถเองได้)","err");
    return;
  }
  if(!navigator.onLine){
    setAiStatus("📴 ไม่มีอินเทอร์เน็ต กรุณากรอกข้อมูลเอง","err");
    return;
  }
  setAiStatus("⚡ กำลังอ่านข้อมูลครั้งเดียว...");
  const ac=new AbortController();
  const timer=setTimeout(()=>ac.abort(),OCR_TIMEOUT_MS);
  try{
    const raw=(base64DataUrl||"").includes(",")?base64DataUrl.split(",")[1]:(base64DataUrl||"");
    if(!raw)throw new Error("ไม่พบข้อมูลรูปภาพ");
    const res=await fetch(OCR_WORKER_URL,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({imageBase64:raw}),
      signal:ac.signal
    });
    const text=await res.text();
    let info={};
    try{info=JSON.parse(text)}catch(_){throw new Error(text||("HTTP "+res.status))}
    if(!res.ok)throw new Error(info.error||("HTTP "+res.status));
    if(seq!==ocrSeq)return;

    applyInfo(info);
    const found=[info.plate,info.brand,info.model,info.color].filter(Boolean);
    if(found.length)setAiStatus("✓ อ่านแล้ว: "+found.join(" · ")+" (ตรวจทานก่อนบันทึก)","ok");
    else setAiStatus("⚠ อ่านไม่ชัด กรุณากรอกเอง","err");
  }catch(e){
    if(seq!==ocrSeq)return;
    const msg=e.name==="AbortError"?"หมดเวลาอ่าน (ลองถ่ายใหม่)":(e.message||"ผิดพลาด");
    setAiStatus("⚠ อ่านไม่สำเร็จ ("+msg+") กรุณากรอกเอง","err");
  }finally{
    clearTimeout(timer);
  }
}

// ----- รูปภาพ: ถ่ายครั้งเดียว ย่อไว เก็บรูปเต็มแยก collection -----
function shrink(img,max,q){
  const s=Math.min(1,max/Math.max(img.width,img.height));
  const c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(img.width*s));
  c.height=Math.max(1,Math.round(img.height*s));
  c.getContext("2d").drawImage(img,0,0,c.width,c.height);
  return c.toDataURL("image/jpeg",q);
}

$("camBtn").onclick=()=>{$("photo").setAttribute("capture","environment");$("photo").click()};
$("pick").onclick=()=>{$("photo").removeAttribute("capture");$("photo").click()};
$("pvx").onclick=clearPhoto;
$("reScan").onclick=()=>{if(photoFull)analyzeVehiclePhoto(photoFull)};
$("photo").onchange=e=>{
  const f=e.target.files[0];if(!f)return;
  const u=URL.createObjectURL(f),img=new Image();
  img.onload=()=>{
    photoFull=shrink(img,OCR_MAX_PX,OCR_QUALITY);
    photoThumb=shrink(img,120,.5);
    $("pv").src=photoThumb;
    $("pvbox").hidden=false;
    $("camTx").textContent="ถ่ายใหม่";
    URL.revokeObjectURL(u);
    analyzeVehiclePhoto(photoFull);
  };
  img.onerror=()=>{setMsg("อ่านรูปภาพไม่ได้ ลองถ่ายใหม่");URL.revokeObjectURL(u)};
  img.src=u;
};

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
  const f=await getFull(r);if(f
