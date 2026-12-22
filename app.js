import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, orderBy, onSnapshot, runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const NAMA = { sphp: "Beras SPHP 5 Kg", minyakita: "Minyakita 1 Pouch" };
const ZONA = "Asia/Jakarta";
const hari = d => d.toLocaleDateString("en-CA", { timeZone: ZONA }); // YYYY-MM-DD
const waktu = d => d.toLocaleString("id-ID", { timeZone: ZONA, dateStyle: "medium", timeStyle: "short" });
let data = [], user = null, peran = "", jenis = "", stop = null, stopPetugas = null, sibuk = false, urutCek = 0;

function status(t, c = "") { $("status").textContent = t; $("status").className = c; $("status").hidden = !t; }
function pesan(t, c = "") { $("pesan").textContent = t; $("pesan").className = c; }
function sel(tr, teks) { const td = document.createElement("td"); td.textContent = teks; tr.append(td); return td; }

if (firebaseConfig.apiKey.startsWith("GANTI")) {
  status("Firebase belum diatur. Isi firebase-config.js sesuai PANDUAN.md.", "tolak");
  throw new Error("config");
}
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

$("b-masuk").onclick = () => signInWithPopup(auth, new GoogleAuthProvider())
  .catch(e => status("Login gagal (" + e.code + ").", "tolak"));
$("b-keluar").onclick = () => signOut(auth);

onAuthStateChanged(auth, async u => {
  if (stop) { stop(); stop = null; }
  if (stopPetugas) { stopPetugas(); stopPetugas = null; }
  $("nav-petugas").hidden = true; $("p-isi").textContent = ""; $("f-petugas").reset(); $("p-pesan").textContent = ""; $("saran").hidden = true;
  document.querySelector('[data-hal="dashboard"]').click();
  data = []; user = null; peran = ""; render();
  $("form").reset(); pesan(""); $("cek").textContent = "";
  $("app").hidden = true; $("masuk").hidden = !!u;
  if (!u) { if (!$("status").classList.contains("tolak")) status(""); return; }
  status("Memeriksa hak akses...");
  const email = u.email.toLowerCase();
  try {
    const p = await getDoc(doc(db, "petugas", email));
    if (!p.exists()) {
      status("Akun " + email + " belum terdaftar sebagai petugas.", "tolak");
      await signOut(auth); return;
    }
    user = email; peran = p.data().peran;
  } catch (e) {
    status("Tidak bisa memeriksa akses. Periksa internet dan aturan Firestore.", "tolak");
    await signOut(auth); return;
  }
  status(""); $("app").hidden = false;
  $("siapa").textContent = "Petugas: " + user + " (" + peran + ")";
  if (peran === "admin") {
    $("nav-petugas").hidden = false;
    stopPetugas = onSnapshot(collection(db, "petugas"), tampilPetugas,
      () => pesanPetugas("Daftar petugas tidak bisa dibaca. Pastikan Rules baru sudah di-Publish.", "tolak"));
  }
  stop = onSnapshot(query(collection(db, "transaksi"), orderBy("waktu", "desc")), s => {
    data = s.docs.map(d => {
      const x = d.data({ serverTimestamps: "estimate" });
      return { ...x, id: d.id, tanggal: x.waktu.toDate() };
    });
    render();
  }, () => status("Data tidak bisa dibaca. Muat ulang halaman.", "tolak"));
});

document.querySelectorAll("[data-hal]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-hal]").forEach(x => {
    x.setAttribute("aria-pressed", x === b);
    $("h-" + x.dataset.hal).style.display = x === b ? "flex" : "none";
    $("h-" + x.dataset.hal).hidden = x !== b;
  });
});

document.querySelectorAll("[data-jenis]").forEach(b => b.onclick = () => {
  if (sibuk) return;
  jenis = b.dataset.jenis;
  document.querySelectorAll("[data-jenis]").forEach(x => x.setAttribute("aria-pressed", x === b));
  $("form").hidden = false; $("form").reset(); $("saran").hidden = true; pesan(""); cek(); $("nik").focus();
});

async function cek() {
  const nik = $("nik").value, j = jenis, urut = ++urutCek, c = $("cek");
  $("simpan").disabled = true; c.className = "";
  if (nik.length !== 16) { c.textContent = nik ? nik.length + " dari 16 digit" : ""; return; }
  c.textContent = "Memeriksa NIK...";
  try {
    const s = await getDoc(doc(db, "transaksi", j + "_" + nik));
    if (urut !== urutCek) return;
    if (s.exists()) {
      const x = s.data();
      c.textContent = "DITOLAK: NIK ini sudah membeli " + NAMA[j] + " pada " + waktu(x.waktu.toDate()) + " atas nama " + x.nama + ".";
      c.className = "tolak";
    } else {
      c.textContent = "Boleh membeli " + NAMA[j] + "."; c.className = "ok";
      $("simpan").disabled = sibuk;
    }
  } catch (e) {
    if (urut === urutCek) { c.textContent = "Gagal memeriksa NIK. Periksa internet."; c.className = "tolak"; }
  }
}
$("nik").oninput = () => { $("nik").value = $("nik").value.replace(/\D/g, "").slice(0, 16); pesan(""); cek(); saran($("nik").value, 3); };
$("nama").oninput = () => saran($("nama").value, 2);

// Saran pembeli diambil dari transaksi yang sudah tersimpan
function saran(teks, minimal) {
  const q = teks.trim().toLowerCase(), kotak = $("saran");
  kotak.textContent = ""; kotak.hidden = true;
  if (q.length < minimal) return;
  const orang = new Map(); // data urut terbaru dulu
  for (const x of data) {
    if (!orang.has(x.nik)) orang.set(x.nik, { nik: x.nik, nama: x.nama, alamat: x.alamat, beli: [] });
    orang.get(x.nik).beli.push(NAMA[x.jenis]);
  }
  const cocok = [...orang.values()].filter(o => o.nik.startsWith(q) || o.nama.toLowerCase().includes(q))
    .filter(o => !(o.nik === $("nik").value && o.nama === $("nama").value)).slice(0, 5);
  for (const o of cocok) {
    const b = document.createElement("button"), n = document.createElement("b"), k = document.createElement("small");
    b.type = "button"; n.textContent = o.nama;
    k.textContent = o.nik + " | sudah beli: " + o.beli.join(", ");
    b.append(n, k);
    b.onclick = () => {
      $("nik").value = o.nik; $("nama").value = o.nama; $("alamat").value = o.alamat;
      kotak.hidden = true; pesan(""); cek();
    };
    kotak.append(b);
  }
  kotak.hidden = !cocok.length;
}

function pesanPetugas(t, c = "") { $("p-pesan").textContent = t; $("p-pesan").className = c; }
function tampilPetugas(s) {
  $("p-isi").textContent = "";
  for (const d of s.docs) {
    const x = d.data(), tr = document.createElement("tr");
    [x.nama || "-", d.id, x.peran].forEach(v => sel(tr, v));
    const td = sel(tr, "");
    if (d.id === user) td.textContent = "(Anda)";
    else {
      const b = document.createElement("button");
      b.textContent = "Hapus";
      b.onclick = async () => {
        if (!confirm("Cabut akses " + d.id + "?")) return;
        try { await deleteDoc(doc(db, "petugas", d.id)); pesanPetugas("Akses dicabut.", "ok"); }
        catch (e) { pesanPetugas("Gagal menghapus.", "tolak"); }
      };
      td.append(b);
    }
    $("p-isi").append(tr);
  }
}
$("f-petugas").onsubmit = async e => {
  e.preventDefault();
  const nama = $("p-nama").value.trim(), email = $("p-email").value.trim().toLowerCase();
  if (email === user) { pesanPetugas("Akun Anda sendiri tidak bisa diubah dari sini.", "tolak"); return; }
  try {
    await setDoc(doc(db, "petugas", email), { nama, peran: $("p-peran").value });
    $("f-petugas").reset(); pesanPetugas("Petugas " + email + " tersimpan.", "ok");
  } catch (err) { pesanPetugas("Gagal menyimpan. Pastikan Rules baru sudah di-Publish.", "tolak"); }
};

$("form").onsubmit = async e => {
  e.preventDefault();
  if (sibuk || $("simpan").disabled) return;
  const nik = $("nik").value, nama = $("nama").value.trim(), alamat = $("alamat").value.trim(), j = jenis;
  if (!nama) { pesan("Isi nama pembeli.", "tolak"); return; }
  sibuk = true; $("simpan").disabled = true; pesan("Menyimpan...");
  try {
    const ref = doc(db, "transaksi", j + "_" + nik);
    await runTransaction(db, async t => {
      if ((await t.get(ref)).exists()) throw new Error("ganda");
      t.set(ref, { jenis: j, nik, nama, alamat, waktu: serverTimestamp(), petugas: user });
    });
    $("form").reset(); $("saran").hidden = true; pesan("Tersimpan: " + nama + ", " + NAMA[j] + ".", "ok"); $("nik").focus();
  } catch (err) {
    pesan(err.message === "ganda" ? "DITOLAK: NIK ini sudah membeli barang tersebut."
      : "Gagal menyimpan. Jangan serahkan barang sebelum transaksi tercatat.", "tolak");
  }
  sibuk = false; cek();
};

function tersaring() {
  const j = $("f-jenis").value, a = $("f-dari").value, z = $("f-sampai").value, q = $("f-cari").value.trim().toLowerCase();
  return data.filter(x => (!j || x.jenis === j) && (!a || hari(x.tanggal) >= a) && (!z || hari(x.tanggal) <= z)
    && (x.nik + " " + x.nama).toLowerCase().includes(q));
}

function render() {
  const kini = hari(new Date());
  for (const j in NAMA) {
    const semua = data.filter(x => x.jenis === j);
    $("total-" + j).textContent = semua.length;
    $("hari-" + j).textContent = semua.filter(x => hari(x.tanggal) === kini).length;
  }
  $("minggu").textContent = "";
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() - i * 864e5), k = hari(d), tr = document.createElement("tr");
    sel(tr, d.toLocaleDateString("id-ID", { timeZone: ZONA, weekday: "short", day: "numeric", month: "short" }));
    for (const j in NAMA) sel(tr, data.filter(x => x.jenis === j && hari(x.tanggal) === k).length);
    $("minggu").append(tr);
  }
  const rows = tersaring();
  $("jumlah").textContent = rows.length + " transaksi" + (rows.length > 200 ? " (tampil 200 terbaru, PDF memuat semua)" : "");
  $("isi").textContent = "";
  for (const x of rows.slice(0, 200)) {
    const tr = document.createElement("tr");
    [waktu(x.tanggal), x.nik, x.nama, x.alamat, NAMA[x.jenis], x.petugas].forEach(v => sel(tr, v));
    const td = sel(tr, "");
    if (peran === "admin") {
      const b = document.createElement("button");
      b.textContent = "Hapus";
      b.onclick = async () => {
        if (!confirm("Hapus transaksi " + x.nama + "? NIK ini akan bisa membeli lagi.")) return;
        try { await deleteDoc(doc(db, "transaksi", x.id)); }
        catch (e) { status("Gagal menghapus.", "tolak"); }
      };
      td.append(b);
    }
    $("isi").append(tr);
  }
}
["f-jenis", "f-dari", "f-sampai", "f-cari"].forEach(id => $(id).oninput = render);

$("b-pdf").onclick = () => {
  const rows = tersaring();
  const pdf = new window.jspdf.jsPDF({ orientation: "landscape" });
  pdf.addImage(document.querySelector("img.logo").src, "PNG", 14, 6, 24, 24);
  pdf.setFontSize(14); pdf.text("Laporan Distribusi Subsidi (SIPAS)", 42, 14);
  pdf.setFontSize(10);
  pdf.text("KDKMP Gununghalu, Bandung Barat", 42, 20);
  const a = $("f-dari").value || "awal", z = $("f-sampai").value || "sekarang";
  const n = j => rows.filter(x => x.jenis === j).length;
  pdf.text(`Periode: ${a} s.d. ${z} | Beras SPHP: ${n("sphp")} karung | Minyakita: ${n("minyakita")} pouch`, 42, 26);
  pdf.autoTable({
    startY: 34,
    head: [["No", "Waktu", "NIK", "Nama", "Alamat", "Barang", "Petugas"]],
    body: rows.map((x, i) => [i + 1, waktu(x.tanggal), x.nik, x.nama, x.alamat, NAMA[x.jenis], x.petugas]),
    styles: { fontSize: 8 }, headStyles: { fillColor: [20, 69, 47] }
  });
  let y = pdf.lastAutoTable.finalY + 12;
  if (y > 170) { pdf.addPage(); y = 20; }
  pdf.text("Gununghalu, " + new Date().toLocaleDateString("id-ID", { timeZone: ZONA, dateStyle: "long" }), 220, y);
  pdf.text("Manajer KDKMP Gununghalu", 220, y + 6);
  pdf.text("Muhamad Husaini Fakhrul Hadi", 220, y + 30);
  pdf.line(220, y + 31, 220 + pdf.getTextWidth("Muhamad Husaini Fakhrul Hadi"), y + 31);
  // Footer di setiap halaman
  const dicetak = "Dicetak oleh aplikasi SIPAS pada " + waktu(new Date()) + " WIB";
  const total = pdf.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    pdf.setPage(i);
    pdf.setFontSize(8); pdf.setTextColor(100);
    pdf.text(dicetak, 14, 203);
    pdf.text("Halaman " + i + " dari " + total, 283, 203, { align: "right" });
  }
  pdf.save("laporan-sipas-" + hari(new Date()) + ".pdf");
};
