// กัน Clickjacking: ถ้าหน้านี้ถูกฝังใน iframe ของเว็บอื่น จะไม่แสดงเนื้อหา (และพยายามเปิดเต็มหน้า)
(function () {
  var af = document.getElementById("af");
  if (window.top === window.self) { if (af && af.parentNode) af.parentNode.removeChild(af); }
  else { try { window.top.location = window.self.location; } catch (e) {} }
})();
// ให้ ExcelJS ทำงานได้โดยไม่ต้องเปิด 'unsafe-eval' ใน CSP
window.regeneratorRuntime = null;
