import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, orderBy, onSnapshot, runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = id => document.getElementById(id);
const AWAL = {
  sphp: { nama: "Beras SPHP 5 Kg", satuan: "karung", batas: 1, periode: "sekali", aktif: true },
  minyakita: { nama: "Minyakita 1 Pouch", satuan: "pouch", batas: 1, periode: "sekali", aktif: true }
};
const PERIODE = { sekali: "sekali saja", harian: "per hari", mingguan: "per minggu", bulanan: "per bulan" };
let KOM = {}, stopKom = null, editId = "";
const namaBarang = x => x.namaBarang || KOM[x.jenis]?.nama || AWAL[x.jenis]?.nama || x.jenis;

// Harus sama dengan hitungan di firestore.rules (waktu WIB)
function idSlot(j, nik, n) {
  const p = KOM[j].periode, t = Date.now() + 252e5, h = Math.floor(t / 864e5), d = new Date(t);
  if (p === "sekali" && n === 1) return j + "_" + nik;
  const k = p === "harian" ? "h" + h : p === "mingguan" ? "m" + Math.floor((h + 3) / 7)
    : p === "bulanan" ? "b" + (d.getUTCFullYear() * 12 + d.getUTCMonth() + 1) : "s";
  return j + "_" + nik + "_" + k + "_" + n;
}
// Cari jatah kosong. n = 0 berarti jatah habis
async function cariSlot(j, nik, ambil) {
  let terakhir = null;
  for (let n = 1; n <= KOM[j].batas; n++) {
    const ref = doc(db, "transaksi", idSlot(j, nik, n)), s = await ambil(ref);
    if (!s.exists()) return { n, ref };
    terakhir = s.data();
  }
  return { n: 0, terakhir };
}
const ZONA = "Asia/Jakarta";
const hari = d => d.toLocaleDateString("en-CA", { timeZone: ZONA }); // YYYY-MM-DD
const waktu = d => d.toLocaleString("id-ID", { timeZone: ZONA, dateStyle: "medium", timeStyle: "short" });
let data = [], user = null, peran = "", jenis = "", stop = null, stopPetugas = null, sibuk = false, urutCek = 0;

// Selain admin, NIK disensor: 4 angka depan dan 4 angka belakang saja
const samar = nik => nik.slice(0, 4) + "********" + nik.slice(-4);
const sensor = nik => peran === "admin" ? nik : samar(nik);
const daftarAlamat = document.createElement("datalist");
daftarAlamat.id = "daftar-alamat"; document.body.append(daftarAlamat);
$("alamat").setAttribute("list", daftarAlamat.id);
const tombolLuar = document.createElement("button");
tombolLuar.textContent = "PDF Pihak Luar (NIK disensor)"; tombolLuar.hidden = true;
$("b-pdf").after(tombolLuar);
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
  if (stopKom) { stopKom(); stopKom = null; }
  KOM = {}; jenis = ""; $("nav-komoditi").hidden = true; $("form").hidden = true; $("f-komoditi").reset();
  data = []; user = null; peran = ""; tampilKomoditi();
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
  $("nik").style.setProperty("-webkit-text-security", peran === "admin" ? "none" : "disc");
  $("siapa").textContent = "Petugas: " + user + " (" + peran + ")";
  if (peran === "admin") {
    $("nav-petugas").hidden = false;
    stopPetugas = onSnapshot(collection(db, "petugas"), tampilPetugas,
      () => pesanPetugas("Daftar petugas tidak bisa dibaca. Pastikan Rules baru sudah di-Publish.", "tolak"));
  }
  if (peran === "admin") $("nav-komoditi").hidden = false;
  stopKom = onSnapshot(collection(db, "komoditi"), s => {
    KOM = Object.fromEntries(s.docs.map(d => [d.id, d.data()]));
    if (s.empty && !s.metadata.fromCache && peran === "admin")
      for (const id in AWAL) setDoc(doc(db, "komoditi", id), AWAL[id]).catch(() => status("Gagal membuat komoditi. Publish Rules baru.", "tolak"));
    tampilKomoditi();
  }, () => status("Komoditi tidak bisa dibaca. Publish Rules baru.", "tolak"));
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

function pilihJenis(j) {
  if (sibuk) return;
  jenis = j;
  document.querySelectorAll("[data-jenis]").forEach(x => x.setAttribute("aria-pressed", x.dataset.jenis === j));
  $("form").hidden = false; $("form").reset(); $("saran").hidden = true; pesan(""); cek(); $("nik").focus();
}

function tombol(teks, aksi) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = teks; b.onclick = aksi; return b;
}
function tampilKomoditi() {
  ["statistik", "jenis-list", "k-isi"].forEach(id => $(id).textContent = "");
  document.querySelectorAll(".cepat [data-jual]").forEach(b => b.remove());
  const pilihan = $("f-jenis").value;
  $("f-jenis").length = 1;
  const awalCepat = document.querySelector(".cepat").firstElementChild;
  for (const [id, k] of Object.entries(KOM)) {
    $("f-jenis").add(new Option(k.nama, id));
    const tr = document.createElement("tr");
    [k.nama, k.batas + " " + k.satuan + " " + PERIODE[k.periode], k.aktif ? "Aktif" : "Nonaktif"].forEach(v => sel(tr, v));
    sel(tr, "").append(tombol("Ubah", () => {
      editId = id;
      $("k-nama").value = k.nama; $("k-satuan").value = k.satuan; $("k-batas").value = k.batas;
      $("k-periode").value = k.periode; $("k-aktif").value = k.aktif ? "1" : ""; $("k-nama").focus();
    }));
    $("k-isi").append(tr);
    if (!k.aktif) continue;
    const kartu = document.createElement("div"); kartu.className = "stat";
    kartu.innerHTML = '<h2></h2><div class="angka" id="hari-' + id + '">0</div><p class="abu">Total: <span id="total-' + id + '">0</span> <span></span></p>';
    kartu.querySelector("h2").textContent = k.nama + " hari ini";
    kartu.querySelector("p").lastElementChild.textContent = k.satuan;
    $("statistik").append(kartu);
    const b = tombol(k.nama, () => pilihJenis(id)); b.dataset.jenis = id;
    b.setAttribute("aria-pressed", id === jenis); $("jenis-list").append(b);
    const c = tombol("Jual " + k.nama, () => { document.querySelector('[data-hal="transaksi"]').click(); pilihJenis(id); });
    c.dataset.jual = id; awalCepat.before(c);
  }
  $("f-jenis").value = KOM[pilihan] ? pilihan : "";
  if (jenis && !KOM[jenis]?.aktif) { jenis = ""; $("form").hidden = true; }
  render();
  if (jenis) cek();
}
$("f-komoditi").onreset = () => { editId = ""; $("k-pesan").textContent = ""; };
$("f-komoditi").onsubmit = async e => {
  e.preventDefault();
  const nama = $("k-nama").value.trim(), satuan = $("k-satuan").value.trim(), batas = Number($("k-batas").value);
  const id = editId || nama.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
  const info = (t, c) => { $("k-pesan").textContent = t; $("k-pesan").className = c; };
  if (!id || !satuan) return info("Isi nama dan satuan.", "tolak");
  if (!editId && KOM[id]) return info("Komoditi sudah ada. Gunakan tombol Ubah.", "tolak");
  try {
    await setDoc(doc(db, "komoditi", id), { nama, satuan, batas, periode: $("k-periode").value, aktif: !!$("k-aktif").value });
    $("f-komoditi").reset(); info("Tersimpan: " + nama, "ok");
  } catch (err) { info("Gagal menyimpan. Pastikan Rules baru sudah di-Publish.", "tolak"); }
};

async function cek() {
  const nik = $("nik").value, j = jenis, urut = ++urutCek, c = $("cek");
  $("simpan").disabled = true; c.className = "";
  if (nik.length !== 16) { c.textContent = nik ? nik.length + " dari 16 digit" : ""; return; }
  c.textContent = "Memeriksa NIK...";
  try {
    const s = await cariSlot(j, nik, getDoc);
    if (urut !== urutCek) return;
    const k = KOM[j];
    if (!s.n) {
      c.textContent = "DITOLAK: jatah " + k.nama + " (" + k.batas + " " + k.satuan + " " + PERIODE[k.periode] + ") sudah habis. Terakhir " + waktu(s.terakhir.waktu.toDate()) + " atas nama " + s.terakhir.nama + ".";
      c.className = "tolak";
    } else {
      c.textContent = "Boleh membeli 1 " + k.satuan + " " + k.nama + " (pembelian ke-" + s.n + " dari " + k.batas + ")."; c.className = "ok";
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
    orang.get(x.nik).beli.push(namaBarang(x));
  }
  const cocok = [...orang.values()].filter(o => o.nik.startsWith(q) || o.nama.toLowerCase().includes(q))
    .filter(o => !(o.nik === $("nik").value && o.nama === $("nama").value)).slice(0, 5);
  for (const o of cocok) {
    const b = document.createElement("button"), n = document.createElement("b"), k = document.createElement("small");
    b.type = "button"; n.textContent = o.nama;
    k.textContent = sensor(o.nik) + " | " + (o.alamat || "alamat kosong") + " | sudah beli: " + o.beli.join(", ");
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
    await runTransaction(db, async t => {
      const s = await cariSlot(j, nik, r => t.get(r));
      if (!s.n) throw new Error("ganda");
      t.set(s.ref, { jenis: j, namaBarang: KOM[j].nama, ke: s.n, nik, nama, alamat, waktu: serverTimestamp(), petugas: user });
    });
    $("form").reset(); $("saran").hidden = true; pesan("Tersimpan: " + nama + ", " + KOM[j].nama + ".", "ok"); $("nik").focus();
  } catch (err) {
    pesan(err.message === "ganda" ? "DITOLAK: jatah NIK ini sudah habis."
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
  const aktif = Object.keys(KOM).filter(j => KOM[j].aktif);
  for (const j of aktif) {
    const semua = data.filter(x => x.jenis === j);
    if (!$("total-" + j)) continue;
    $("total-" + j).textContent = semua.length;
    $("hari-" + j).textContent = semua.filter(x => hari(x.tanggal) === kini).length;
  }
  $("minggu").textContent = ""; $("kepala-minggu").textContent = "";
  for (const t of ["Tanggal", ...aktif.map(j => KOM[j].nama)]) {
    const th = document.createElement("th"); th.textContent = t; $("kepala-minggu").append(th);
  }
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() - i * 864e5), k = hari(d), tr = document.createElement("tr");
    sel(tr, d.toLocaleDateString("id-ID", { timeZone: ZONA, weekday: "short", day: "numeric", month: "short" }));
    for (const j of aktif) sel(tr, data.filter(x => x.jenis === j && hari(x.tanggal) === k).length);
    $("minggu").append(tr);
  }
  const alamat = new Map(data.filter(x => x.alamat).map(x => [x.alamat.toLowerCase(), x.alamat]));
  daftarAlamat.replaceChildren(...[...alamat.values()].map(v => new Option(v)));
  tombolLuar.hidden = peran !== "admin";
  const rows = tersaring();
  $("jumlah").textContent = rows.length + " transaksi" + (rows.length > 200 ? " (tampil 200 terbaru, PDF memuat semua)" : "");
  $("isi").textContent = "";
  for (const x of rows.slice(0, 200)) {
    const tr = document.createElement("tr");
    [waktu(x.tanggal), sensor(x.nik), x.nama, x.alamat, namaBarang(x), x.petugas].forEach(v => sel(tr, v));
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

function buatPdf(luar) {
  const rows = tersaring();
  const pdf = new window.jspdf.jsPDF({ orientation: "landscape" });
  pdf.addImage(document.querySelector("img.logo").src, "PNG", 14, 6, 24, 24);
  pdf.setFontSize(14); pdf.text("Laporan Distribusi Subsidi (SIPAS)", 42, 14);
  pdf.setFontSize(10);
  pdf.text("KDKMP Gununghalu, Bandung Barat", 42, 20);
  const a = $("f-dari").value || "awal", z = $("f-sampai").value || "sekarang";
  const jumlah = {};
  for (const x of rows) jumlah[namaBarang(x)] = (jumlah[namaBarang(x)] || 0) + 1;
  const ringkas = pdf.splitTextToSize(`Periode: ${a} s.d. ${z} | ` + Object.entries(jumlah).map(([n, v]) => n + ": " + v).join(" | "), 240);
  pdf.text(ringkas, 42, 26);
  pdf.autoTable({
    startY: Math.max(34, 26 + ringkas.length * 5),
    head: [["No", "Waktu", "NIK", "Nama", "Alamat", "Barang", "Petugas"]],
    body: rows.map((x, i) => [i + 1, waktu(x.tanggal), luar ? samar(x.nik) : sensor(x.nik), x.nama, x.alamat, namaBarang(x), x.petugas]),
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
  pdf.save("laporan-sipas-" + (luar ? "pihak-luar-" : "") + hari(new Date()) + ".pdf");
}
$("b-pdf").onclick = () => buatPdf(false);
tombolLuar.onclick = () => buatPdf(true);
