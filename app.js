// GS-INCASSI. I permessi veri stanno nel database: qui si decide solo cosa mostrare.
{
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (i) => document.getElementById(i);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt() + ";");
const eur = (c) => (c / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const FUORI_DOPO = 180000;           // il modulo si fa sentire ogni 60 s
const PASSWORD_RETE = "gettoniera";  // uguale ad AP_PASSWORD nel firmware
const RETE = (id) => "GETTONIERA-" + id.replace(/^GETT-/, "");
const cod = (c) => c.slice(0, 4) + "-" + c.slice(4);

let utente = null, admin = false, recupero = false;

// ---------- memoria del telefono (codice letto dal QR) ----------
const mem = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { } },
};
const soloCodice = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
let codiceQr = soloCodice(mem.get("gs-codice"));
// Guida WiFi: fin dove e' arrivato il cliente, per ogni codice ("-" = entrato senza QR)
const P_ACCENDI = 2, P_FATTO = 4;    // passo 3 "Accendi la macchina"; dal passo 5 in poi il WiFi e' in mano al modulo
const leggiJson = (k, v) => { try { return JSON.parse(mem.get(k)) ?? v; } catch { return v; } };
const passoGuida = () => { const g = leggiJson("gs-guida", {}); return g.c === "-" || g.c === (codiceQr || "-") ? g.p || 0 : 0; };
function leggiQr() {
  const m = location.hash.match(/^#c=([\w-]+)/);
  if (!m) return false;
  codiceQr = soloCodice(m[1]); mem.set("gs-codice", codiceQr);
  history.replaceState(null, "", location.pathname);
  return true;
}
leggiQr();

let tToast;
function avviso(t) { $("toast").textContent = t; $("toast").hidden = false; clearTimeout(tToast); tToast = setTimeout(() => $("toast").hidden = true, 5000); }
const ERR = {
  invalid_credentials: "Email o password non corretti.", user_already_exists: "Esiste già un account con questa email. Prova ad accedere.",
  email_exists: "Esiste già un account con questa email. Prova ad accedere.", weak_password: "Password troppo semplice: usane una più lunga.",
  email_address_invalid: "Questa email non è valida.", email_not_confirmed: "Prima conferma la tua email: apri il link che ti abbiamo mandato.",
  signup_disabled: "Le registrazioni sono chiuse in questo momento.", over_request_rate_limit: "Troppi tentativi. Riprova tra qualche minuto.",
  over_email_send_rate_limit: "Troppe email inviate. Riprova tra un'ora.", same_password: "Scegli una password diversa da quella di prima.",
};
const errore = (e) => ERR[e?.code] || (/fetch|network/i.test(e?.message || "") ? "Manca la connessione a internet. Riprova." : "Qualcosa non ha funzionato. Riprova.");
// blocca il tasto mentre il modulo viene inviato, per non inviarlo due volte
function invio(form, err, fn) {
  $(form).onsubmit = async (ev) => {
    ev.preventDefault();
    const b = $(form).querySelector("button.pri"); if (b.disabled) return;
    $(err).textContent = ""; b.disabled = true;
    try { await fn(); } catch (e) { if (!e.testo && !ERR[e.code]) console.error(e); $(err).className = "err"; $(err).textContent = e.testo || errore(e); }
    b.disabled = false;
  };
}
const ok = (r) => { if (r.error) throw r.error; return r.data; };
const no = (testo) => { throw Object.assign(new Error(testo), { testo }); };

// ---------- schermate ----------
const DENTRO = ["incassi", "gestione"], VISTE = ["benvenuto", "tutorial", "registrati", "accedi", "password", "nuova-password", ...DENTRO];
let vista = "";
function mostra() {
  let v = location.hash.slice(1);
  if (!VISTE.includes(v)) v = "benvenuto";
  if (recupero) v = "nuova-password";
  else if (v === "nuova-password") v = "benvenuto";
  else if (utente) { if (v === "gestione" && !admin) v = "incassi"; else if (!DENTRO.includes(v) && v !== "tutorial") v = admin ? "gestione" : "incassi"; }
  else if (DENTRO.includes(v)) v = "accedi";
  const cambiata = v !== vista; vista = v;
  document.querySelectorAll("[data-v]").forEach((s) => s.hidden = s.id !== v);
  $("barra").hidden = !utente || recupero; $("menu").hidden = !admin; $("tend").hidden = !!utente; $("tdentro").hidden = !utente || admin;
  document.querySelectorAll("#menu a").forEach((a) => a.hash === "#" + v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  document.querySelectorAll("[data-qr]").forEach((p) => p.hidden = !codiceQr);
  window.GS_DENTRO = !!utente; dispatchEvent(new Event("gs-stato"));
  if (cambiata) { scrollTo(0, 0); if (v === "incassi") carica(); if (v === "gestione") cerca(); }
}
addEventListener("hashchange", () => { if (leggiQr()) { mostra(); usaQr(); } else mostra(); });
document.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) e.target.closest("dialog").close(); });

// ---------- accesso ----------
invio("facc", "aerr", async () => { ok(await sb.auth.signInWithPassword({ email: $("ae").value.trim(), password: $("ap").value })); $("ap").value = ""; });
invio("freg", "rerr", async () => {
  const d = ok(await sb.auth.signUp({ email: $("re").value.trim(), password: $("rp").value, options: { data: { nome: $("rn").value.trim() }, emailRedirectTo: location.origin + location.pathname } }));
  $("rp").value = "";
  if (!d.session) { $("rerr").className = "ok"; $("rerr").textContent = "Ti abbiamo mandato una email: apri il link per confermare, poi accedi."; }
});
invio("fpwd", "perr", async () => {
  ok(await sb.auth.resetPasswordForEmail($("pe").value.trim(), { redirectTo: location.origin + location.pathname }));
  $("perr").className = "ok"; $("perr").textContent = "Se esiste un account con questa email, tra poco arriva il link. Controlla anche nello spam.";
});
invio("fnew", "nerr", async () => { ok(await sb.auth.updateUser({ password: $("np").value })); $("np").value = ""; recupero = false; avviso("Password cambiata"); mostra(); });
$("esci").onclick = async () => { codiceQr = ""; mem.set("gs-codice", ""); history.replaceState(null, "", location.pathname); await sb.auth.signOut({ scope: "local" }); };

async function entra(sessione) {
  const nuovo = sessione?.user || null;
  if (nuovo?.id === utente?.id && vista) { mostra(); return; }
  if (canale) { sb.removeChannel(canale); canale = null; }
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  G = []; sel = ""; tx = []; $("gs").innerHTML = $("tb").innerHTML = $("ad").innerHTML = ""; $("pieno").hidden = $("vuoto").hidden = true;
  admin = false; vista = ""; let senza = false;
  if (nuovo) {
    const r = await sb.from("amministratori").select("user_id").eq("user_id", nuovo.id).maybeSingle();
    if (r.error) { utente = null; $("carica").firstChild.innerHTML = '<p>Il sito non risponde. Controlla la connessione.</p><p style="margin-top:14px"><button id="rip">Riprova</button></p>'; document.querySelectorAll("[data-v]").forEach((s) => s.hidden = s.id !== "carica"); $("rip").onclick = () => location.reload(); return; }
    admin = !!r.data;
    if (!admin) { const g = await sb.from("dispositivi").select("device_id").limit(1); senza = !g.error && !g.data.length; const c = await sb.from("clienti").select("nome").eq("user_id", nuovo.id).maybeSingle(); $("chi").textContent = c.data?.nome || nuovo.email; }
  }
  utente = nuovo;
  if (admin) $("chi").textContent = "Tutti i clienti";
  $("add").hidden = admin; $("mie").hidden = admin;
  mostra(); if (utente) { ascolta(); if (senza && !codiceQr && !admin && !recupero && passoGuida() < P_FATTO) apriGuida(); else usaQr(); }
}
function usaQr() {
  if (!utente || !codiceQr) return;
  const c = codiceQr;
  if (admin) { codiceQr = ""; mem.set("gs-codice", ""); $("q").value = c; location.hash = "gestione"; mostra(); cerca(); return; }
  if (recupero) return;
  if (leggiJson("gs-mie", []).includes(c)) { codiceQr = ""; mem.set("gs-codice", ""); location.hash = "incassi"; mostra(); return; } // gia' aggiunta da questo telefono
  if (passoGuida() < P_FATTO) return apriGuida(); // prima il WiFi, poi la gettoniera
  vaiAggiungi();
}
function apriGuida(da = Math.max(P_ACCENDI, passoGuida())) { mem.set("gs-codice", codiceQr); location.hash = "tutorial"; mostra(); GS_PASSO(da); }
function vaiAggiungi() { location.hash = "incassi"; mostra(); apriAggiungi(codiceQr); }
addEventListener("gs-passo", (e) => { if (utente && !admin && vista === "tutorial" && e.detail > passoGuida()) mem.set("gs-guida", JSON.stringify({ c: codiceQr || "-", p: e.detail })); });
addEventListener("gs-aggiungi", () => admin ? (location.hash = "gestione") : vaiAggiungi());
$("gia").onclick = () => { mem.set("gs-guida", JSON.stringify({ c: codiceQr || "-", p: P_FATTO })); vaiAggiungi(); };
$("dguida").onclick = (e) => { e.preventDefault(); codiceQr = soloCodice($("dc").value) || codiceQr; $("dlg").close(); apriGuida(P_ACCENDI); };
let codaEntra = Promise.resolve();
sb.auth.onAuthStateChange((ev, s) => {
  if (ev === "PASSWORD_RECOVERY") recupero = true;
  if (ev === "SIGNED_OUT") recupero = false;
  if (["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT", "PASSWORD_RECOVERY"].includes(ev)) setTimeout(() => { codaEntra = codaEntra.then(() => entra(s)).catch(console.error); }, 0); // fuori dal lucchetto di supabase-js, uno alla volta
});

// ---------- stato in linea ----------
const quando = (s) => { const t = new Date(s), g = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toDateString() === t.toDateString(); };
  return (g(0) ? "oggi" : g(1) ? "ieri" : "il " + t.toLocaleDateString("it-IT", { day: "numeric", month: "long" })) + " alle " + t.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); };
const inLinea = (d) => !!d.last_seen && Date.now() - new Date(d.last_seen) < FUORI_DOPO;
const tacche = (r) => r == null ? 1 : r >= -60 ? 4 : r >= -70 ? 3 : r >= -80 ? 2 : 1;
const stato = (d) => inLinea(d)
  ? `<div class="st"><span>In linea</span><svg viewBox="0 0 28 22" role="img" aria-label="Segnale WiFi: ${tacche(d.rssi)} tacche su 4">${[0, 1, 2, 3].map((i) => `<rect class="${i < tacche(d.rssi) ? "p" : ""}" x="${i * 7}" y="${15 - i * 5}" width="5" height="${7 + i * 5}" rx="1.5"/>`).join("")}</svg></div>`
  : `<div class="st no"><span>Non in linea</span><button data-q="${esc(d.last_seen || "")}" aria-label="Perché non è in linea?"><span aria-hidden="true">?</span></button></div>`;
document.addEventListener("click", (e) => { const b = e.target.closest("[data-q]"); if (b) { $("iu").textContent = b.dataset.q ? "Ultimo contatto: " + quando(b.dataset.q) + "." : ""; $("inf").showModal(); } });

// ---------- incassi ----------
let G = [], tx = [], nomi = {}, per = "7", sel = "", selNome = "", canale = null, giro = 0;
const RIGHE = 20;
const giorno = (n, da = new Date()) => { const d = new Date(da); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
const ymd = (d) => d.toLocaleDateString("sv");
function periodo() {
  const fine = new Date(+giorno(1) - 1);
  if (per === "0") return [giorno(0), fine];
  if (per === "1") return [giorno(-1), new Date(+giorno(0) - 1)];
  if (per === "m") { const d = giorno(0); d.setDate(1); return [d, fine]; }
  if (per === "x" && $("d1").value && $("d2").value) { const [a, b] = [$("d1").value, $("d2").value].sort(); return [new Date(a + "T00:00:00"), new Date(b + "T23:59:59.999")]; }
  return [giorno(-6), fine];
}
const nomeG = (id) => G.find((g) => g.device_id === id)?.nome || nomi[id] || RETE(id);
const qTx = (da, a) => { let q = sb.from("transazioni").select("id,device_id,ts,ts_from_device,pulses,amount_cents").gte("ts", da.toISOString()).lte("ts", a.toISOString()).order("ts", { ascending: false }).order("id", { ascending: false }); return sel ? q.eq("device_id", sel) : q; };
async function nomiMancanti(righe) { // l'amministratore non carica tutte le gettoniere: solo i nomi che servono
  const ids = [...new Set(righe.map((t) => t.device_id))].filter((i) => !(i in nomi) && !G.some((g) => g.device_id === i));
  for (let i = 0; i < ids.length; i += 100) ok(await sb.from("dispositivi").select("device_id,nome").in("device_id", ids.slice(i, i + 100))).forEach((d) => nomi[d.device_id] = d.nome);
}
async function carica(quante = Math.max(RIGHE, tx.length)) {
  if (!utente) return;
  const mio = ++giro, [da, a] = periodo(), I = da.toISOString(), F = a.toISOString();
  // grafico: i giorni del periodo se sono tra 7 e 31, altrimenti gli ultimi 7 (o 31) del periodo
  const giorni = Math.round((a - da) / 864e5), n = Math.min(31, Math.max(7, giorni)), gi = giorno(1 - n, a);
  try {
    const [dev, rie, tot, gra, righe] = await Promise.all([
      admin ? [] : sb.from("dispositivi").select("device_id,nome,cents_per_pulse,group_timeout_ms,last_seen,rssi,associata_il").order("associata_il").then(ok),
      admin ? [] : sb.rpc("riepilogo", { p_from: I, p_to: F }).then(ok),
      sb.rpc("riepilogo_giorni", { p_from: I, p_to: F, p_device_id: sel || null }).then(ok),
      sb.rpc("riepilogo_giorni", { p_from: gi.toISOString(), p_to: F, p_device_id: sel || null }).then(ok),
      qTx(da, a).limit(quante + 1).then(ok),
    ]);
    if (mio !== giro) return;
    if (!admin) { G = dev; if (sel && !G.some((g) => g.device_id === sel)) { sel = ""; return carica(); } }
    await nomiMancanti(righe); if (mio !== giro) return;
    const altre = righe.length > quante; tx = righe.slice(0, quante);
    $("errd").textContent = "";
    disegna({ rie: Object.fromEntries(rie.map((r) => [r.device_id, r])), tot, gra: Object.fromEntries(gra.map((r) => [r.giorno, r])), gi, n, altre });
  } catch (e) { if (mio !== giro) return; console.error(e); $("errd").textContent = errore(e); }
}
function disegna({ rie, tot, gra, gi, n, altre }) {
  const vuoto = !admin && !G.length;
  $("vuoto").hidden = !vuoto; $("pieno").hidden = vuoto; $("add").hidden = admin || vuoto; if (vuoto) return;
  $("titolo").textContent = admin ? (sel ? "Incassi di " + (selNome || nomeG(sel)) : "Tutti gli incassi") : "I tuoi incassi";
  $("per").innerHTML = [["0", "Oggi"], ["1", "Ieri"], ["7", "7 giorni"], ["m", "Questo mese"], ["x", "Scegli date"]].map((p) => `<button data-p="${p[0]}" aria-pressed="${p[0] === per}">${p[1]}</button>`).join("") + (admin && sel ? '<button data-p="tutte">Tutte le gettoniere</button>' : "");
  $("date").hidden = per !== "x";
  const S = (k) => tot.reduce((s, r) => s + Number(r[k]), 0), nome = sel && !admin ? nomeG(sel) : "";
  $("nums").innerHTML = `<div><span>Incasso${nome ? ", " + esc(nome) : ""}</span><div class="big x">${eur(S("cents"))}</div></div><div><span>Impulsi</span><div class="big">${S("impulsi").toLocaleString("it-IT")}</div></div><div><span>Monete</span><div class="big">${S("n").toLocaleString("it-IT")}</div></div>`;
  const D = Array.from({ length: n }, (_, i) => { const g = giorno(i, gi); return [g, Number(gra[ymd(g)]?.cents || 0)]; }), mx = Math.max(1, ...D.map((d) => d[1])), molti = n > 7;
  $("cht").textContent = D[0][0].toLocaleDateString("it-IT", { day: "numeric", month: "long" }) + " - " + D[n - 1][0].toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  $("ch").className = "ch" + (molti ? " many" : "");
  $("ch").setAttribute("aria-label", "Incasso per giorno: " + D.map((d) => d[0].toLocaleDateString("it-IT", { day: "numeric", month: "numeric" }) + " " + eur(d[1])).join(", "));
  $("ch").innerHTML = D.map((d, i) => `<div title="${d[0].toLocaleDateString("it-IT")}: ${eur(d[1])}"><span>${Math.round(d[1] / 100).toLocaleString("it-IT")} €</span><i style="height:${d[1] / mx * 100}px"></i><span>${molti ? (i % 5 ? "&nbsp;" : d[0].getDate()) : d[0].toLocaleDateString("it-IT", { weekday: "short" })}</span></div>`).join("");
  if (!admin) {
    const fuori = G.filter((g) => !inLinea(g)).length;
    $("al").textContent = !fuori ? "Tutte in linea." : fuori === 1 ? "1 gettoniera non in linea." : fuori + " gettoniere non in linea.";
    $("gs").innerHTML = G.map((g) => { const r = rie[g.device_id] || { cents: 0, impulsi: 0 }, i = esc(g.device_id), s = sel === g.device_id;
      return `<article class="${s ? "on" : ""}"><button class="sel" data-g="${i}" aria-pressed="${s}"><b>${esc(nomeG(g.device_id))}</b><span class="big">${eur(Number(r.cents))}</span><span>${Number(r.impulsi).toLocaleString("it-IT")} impulsi</span></button><div class="row">${stato(g)}<button class="set" data-s="${i}" aria-label="Impostazioni di ${esc(nomeG(g.device_id))}">Impostazioni</button></div></article>`; }).join("");
  }
  $("lt").textContent = "Ultime monete" + (nome ? ", " + nome : "");
  $("tb").innerHTML = tx.map((x) => `<tr><td>${new Date(x.ts).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${x.ts_from_device ? "" : "*"}</td><td>${esc(nomeG(x.device_id))}</td><td>${x.pulses}</td><td>${eur(x.amount_cents)}</td></tr>`).join("") || '<tr><td colspan="4">Nessuna moneta in questo periodo</td></tr>';
  $("nora").hidden = tx.every((x) => x.ts_from_device); $("altre").hidden = !altre; $("csv").disabled = !tx.length;
}
$("per").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.p === "tutte") sel = ""; else { if (b.dataset.p === "x") { const [a, z] = periodo(); $("d1").value = ymd(a); $("d2").value = ymd(z); } per = b.dataset.p; } carica(RIGHE); };
$("d1").onchange = $("d2").onchange = () => { if ($("d1").value && $("d2").value) carica(RIGHE); };
$("altre").onclick = () => carica(tx.length + 100);
$("gs").onclick = (e) => { const s = e.target.closest("[data-s]"), b = e.target.closest(".sel"); if (s) return apriSet(G.find((g) => g.device_id === s.dataset.s)); if (b) { sel = sel === b.dataset.g ? "" : b.dataset.g; carica(RIGHE); } };
$("csv").onclick = async () => {
  $("csv").disabled = true;
  try {
    const [da, a] = periodo(), R = [];
    for (let o = 0; ; o += 1000) { const d = ok(await qTx(da, a).range(o, o + 999)); R.push(...d); if (d.length < 1000) break; }
    await nomiMancanti(R);
    const c = (s) => { s = String(s ?? ""); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; // niente formule in Excel
    const t = "data_ora;gettoniera;modulo;impulsi;importo_eur\n" + R.reverse().map((r) => [new Date(r.ts).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "medium" }), c(nomeG(r.device_id)), r.device_id, r.pulses, (r.amount_cents / 100).toFixed(2).replace(".", ",")].join(";")).join("\n");
    const l = document.createElement("a"); l.href = URL.createObjectURL(new Blob(["\uFEFF" + t], { type: "text/csv;charset=utf-8" })); l.download = `incassi_${ymd(da)}_${ymd(a)}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 9e3);
  } catch (e) { console.error(e); avviso(errore(e)); }
  $("csv").disabled = false;
};
// monete in tempo reale; lo stato in linea si aggiorna ogni minuto
let tRt;
const aggiorna = () => { if (!utente || document.hidden) return; if (vista === "incassi") carica(); else if (vista === "gestione" && !document.querySelector("#ad details[open]")) cerca(true); };
function ascolta() {
  canale = sb.channel("incassi-" + utente.id).on("postgres_changes", { event: "INSERT", schema: "public", table: "transazioni" }, () => { clearTimeout(tRt); tRt = setTimeout(() => { if (vista === "incassi") aggiorna(); }, 1200); }).subscribe();
}
setInterval(aggiorna, 60000);
document.addEventListener("visibilitychange", aggiorna);

// ---------- aggiungi gettoniera ----------
function apriAggiungi(c = "") { if ($("dlg").open) $("dlg").close(); $("dc").value = c.length === 8 ? cod(c) : c; $("dn").value = ""; $("derr").textContent = ""; $("dlg").showModal(); $(c ? "dn" : "dc").focus(); }
$("add").onclick = $("add2").onclick = () => apriAggiungi(codiceQr);
$("dlg").addEventListener("close", () => { if (vista !== "tutorial") mem.set("gs-codice", ""); }); // Annulla: il codice resta solo finche' la pagina e' aperta
invio("df", "derr", async () => {
  const r = ok(await sb.rpc("associa_gettoniera", { p_codice: $("dc").value, p_nome: $("dn").value }));
  if (!r.ok) no({ codice_sbagliato: "Codice non trovato. Controlla le lettere e i numeri sul cartoncino.", gia_associata: "Questa gettoniera è già collegata a un altro account.", troppi_tentativi: "Troppi tentativi. Riprova tra un'ora." }[r.errore]);
  mem.set("gs-mie", JSON.stringify([...leggiJson("gs-mie", []), soloCodice($("dc").value)].slice(-200))); mem.set("gs-guida", ""); codiceQr = "";
  $("dlg").close(); avviso("Gettoniera aggiunta"); sel = ""; carica(RIGHE);
});

// ---------- impostazioni: gli impulsi si sbloccano solo dopo l'avviso ----------
let cg = null, wf = "zv";
const val = () => Math.round(parseFloat($("zv").value.replace(",", ".")) * 100);
const conv = () => { const v = val(); $("zc").innerHTML = v > 0 ? [50, 100, 200].map((c) => `<span>${eur(c)} = <b>${c % v ? "non esatto" : c / v + (c === v ? " impulso" : " impulsi")}</b></span>`).join("") : "Scrivi un valore, per esempio 0,10"; };
const blocca = (x) => { $("zv").readOnly = $("zm").readOnly = x; };
function apriSet(g) {
  cg = g; $("zn").textContent = RETE(g.device_id); $("znome").value = g.nome || ""; $("zv").value = (g.cents_per_pulse / 100).toFixed(2).replace(".", ","); $("zm").value = g.group_timeout_ms;
  $("ze").textContent = ""; $("zw").disabled = !inLinea(g); blocca(true); conv(); $("set").showModal();
}
for (const i of ["zv", "zm"]) {
  const chiedi = () => { if ($(i).readOnly) { wf = i; $("warn").showModal(); $("wn").focus(); } };
  $(i).onclick = chiedi;
  $(i).onkeydown = (e) => { if ($(i).readOnly && !["Tab", "Escape", "Shift"].includes(e.key)) { e.preventDefault(); chiedi(); } };
}
$("zv").oninput = conv;
$("wy").onclick = () => { $("warn").close(); blocca(false); $(wf).focus(); $(wf).select(); };
const cambia = async (id, dati) => { if (!ok(await sb.from("dispositivi").update(dati).eq("device_id", id).select("device_id")).length) no("Questa gettoniera non è più collegata al tuo account."); };
invio("zf", "ze", async () => {
  const d = { nome: $("znome").value.trim() || null };
  if (!$("zv").readOnly) {
    const v = val(), t = $("zm").value.trim();
    if (!(v >= 1 && v <= 100000)) no("Il valore di un impulso deve essere almeno 0,01 €.");
    if (!/^\d+$/.test(t) || +t > 5000) no("La pausa deve essere un numero tra 0 e 5000.");
    d.cents_per_pulse = v; d.group_timeout_ms = +t;
  }
  await cambia(cg.device_id, d); $("set").close(); avviso("Salvato"); ricarica();
});
const ricarica = () => vista === "gestione" ? cerca(true) : carica();
$("zw").onclick = () => { const g = cg; $("set").close(); chiedi("Cambiare il WiFi del modulo?", "Il modulo dimentica il WiFi attuale e crea di nuovo la rete " + RETE(g.device_id) + ". Fallo solo se sei vicino alla gettoniera: dovrai ripetere il tutorial dal passo 4.", "Cambia WiFi", async () => { await cambia(g.device_id, { wifi_reset: true }); avviso("Richiesta inviata: il modulo la riceve entro 1 minuto"); }); };
let azione = null;
function chiedi(t, x, b, fn) { $("at").textContent = t; $("ax").textContent = x; $("ay").textContent = b; $("aerr2").textContent = ""; azione = fn; $("ask").showModal(); }
invio("af", "aerr2", async () => { await azione(); $("ask").close(); ricarica(); });

// ---------- gestione (solo amministratore) ----------
let M = [], fs = "", tq, gq = 0;
const PAG = 30;
async function cerca(stesse = false, altre = false) {
  if (!admin) return;
  const mio = ++gq, limite = stesse ? Math.min(100, Math.max(PAG, M.length)) : PAG, salta = altre ? M.length : 0;
  try {
    const r = ok(await sb.rpc("cerca_gettoniere", { p_cerca: $("q").value, p_stato: fs, p_limite: limite, p_salta: salta }));
    if (mio !== gq) return;
    M = altre ? [...M, ...r] : r;
    const tot = Number(r[0]?.totale ?? (altre ? M.length : 0));
    $("qn").textContent = tot === 1 ? "1 gettoniera" : tot.toLocaleString("it-IT") + " gettoniere"; $("piu").hidden = M.length >= tot;
    $("ad").innerHTML = M.map(scheda).join("") || (($("q").value || fs) ? "<p>Nessuna gettoniera trovata</p>" : "<p>Ancora nessuna gettoniera. Accendi un modulo e collegalo al WiFi: compare qui da solo.</p>");
  } catch (e) { if (mio !== gq) return; console.error(e); $("qn").textContent = errore(e); }
}
const chiE = (m) => m.dest_nome || m.cliente_nome || m.cliente_email;
function scheda(m, i) {
  const nome = chiE(m), b = (a, t, c = "s") => `<button class="${c}" data-a="${a}" data-i="${i}">${t}</button>`;
  const riga = [m.dest_citta, m.dest_telefono, m.associata && m.cliente_nome !== nome ? "Account: " + (m.cliente_nome || "") : "", m.cliente_email, m.dest_note].filter(Boolean).map(esc).join("<br>");
  return `<article><div><p class="tag ${m.associata ? "" : "free"}">${m.associata ? "Associata al cliente" : m.dest_nome ? "Il cliente non l'ha ancora aggiunta" : "Da spedire"}</p><h2 style="margin-top:4px;overflow-wrap:anywhere">${esc(nome ? nome + (m.dest_locale ? ", " + m.dest_locale : "") : m.gettoniera || "Modulo nuovo")}</h2></div>
  ${riga ? `<address style="overflow-wrap:anywhere">${riga}</address>` : ""}<div class="cod"><span class="mut" style="font-size:14px">Codice di attivazione</span><span class="big">${esc(cod(m.codice))}</span></div>
  <p class="mut" style="font-size:15px">${nome && m.gettoniera ? esc(m.gettoniera) + ", " : ""}${esc(RETE(m.device_id))}<br>1 impulso = ${eur(m.cents_per_pulse)}${m.cents_per_pulse === 10 ? "" : ", modificato"}</p>${stato(m)}
  <div class="b">${m.associata || m.dest_nome ? "" : b("ship", "Scrivi a chi la mandi", "pri")}${b("card", "Cartoncino e QR", m.associata || m.dest_nome ? "pri" : "s")}${b("inc", "Incassi")}</div>
  <details><summary>Altre azioni</summary><div class="b">${m.associata || m.dest_nome ? b("ship", "Modifica destinatario") : ""}${b("set", "Impostazioni")}${b("new", "Crea nuovo codice")}${m.associata ? b("off", "Scollega dal cliente") : b("del", "Elimina", "s dan")}</div></details></article>`;
}
$("q").oninput = () => { clearTimeout(tq); tq = setTimeout(() => cerca(), 250); };
$("piu").onclick = () => cerca(false, true);
$("fl").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; fs = b.dataset.f; [...$("fl").children].forEach((x) => x.setAttribute("aria-pressed", x === b)); cerca(); };
const DEST = ["nome", "locale", "citta", "telefono", "note"];
let dest = null;
$("ad").onclick = (e) => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const m = M[b.dataset.i], id = m.device_id, n = m.gettoniera || RETE(id);
  ({
    ship() { dest = m; DEST.forEach((x) => $("s-" + x).value = m["dest_" + x] || ""); $("serr").textContent = ""; const z = !m.associata && inLinea(m); $("szl").hidden = !z; $("sz").checked = z && !m.dest_nome; $("sp").showModal(); },
    card() { $("foglio").innerHTML = cartoncino(m); $("car").showModal(); },
    inc() { sel = id; selNome = (chiE(m) ? chiE(m) + ", " : "") + n; tx = []; location.hash = "incassi"; },
    set() { apriSet({ ...m, nome: m.gettoniera }); },
    new() { chiedi("Creare un nuovo codice?", "Il cartoncino e l'adesivo stampati prima non funzioneranno più: dovrai stamparli di nuovo.", "Crea nuovo codice", async () => { ok(await sb.rpc("nuovo_codice", { p_device_id: id })); }); },
    off() { chiedi("Scollegare dal cliente?", `${chiE(m) || "Il cliente"} non vedrà più ${n} e i suoi incassi. Il codice cambia, quindi serve un cartoncino nuovo.`, "Scollega", async () => { ok(await sb.rpc("scollega_gettoniera", { p_device_id: id })); }); },
    del() { chiedi("Eliminare la gettoniera?", `Vengono cancellati per sempre ${n} e tutti i suoi incassi. Se il modulo è ancora acceso, ricompare come nuovo.`, "Elimina per sempre", async () => { if (!ok(await sb.from("dispositivi").delete().eq("device_id", id).select("device_id")).length) no("Non è stato possibile eliminarla."); }); },
  })[b.dataset.a]();
};
invio("sf", "serr", async () => {
  if (!ok(await sb.from("schede").update(Object.fromEntries(DEST.map((x) => [x, $("s-" + x).value.trim() || null]))).eq("device_id", dest.device_id).select("device_id")).length) no("Gettoniera non trovata.");
  if (!$("szl").hidden && $("sz").checked) await cambia(dest.device_id, { wifi_reset: true });
  $("sp").close(); avviso("Salvato"); cerca(true);
});

// ---------- cartoncino e adesivo ----------
function qr(testo) {
  const q = qrcode(0, "M"); q.addData(testo); q.make();
  const n = q.getModuleCount(); let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg class="qr" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR della gettoniera"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#000" d="${d}"/></svg>`;
}
function cartoncino(m) {
  const q = qr(location.origin + location.pathname + "#c=" + m.codice), r = esc(RETE(m.device_id)), c = esc(cod(m.codice));
  const dl = (t) => `<dl><div><dt>Rete</dt><dd>${r}</dd></div><div><dt>Password</dt><dd>${PASSWORD_RETE}</dd></div><div><dt>${t}</dt><dd>${c}</dd></div></dl>`;
  return `<div class="card"><header><span>GS-INCASSI</span><b>Inquadra il codice e vedi i tuoi incassi</b></header>${q}<p>${esc(location.host + location.pathname.replace(/\/$/, ""))}</p>${dl("Codice di riserva")}</div><div class="ades">${q}${dl("Codice")}</div>`;
}
$("cst").onclick = () => { $("stampa").innerHTML = $("foglio").innerHTML; document.body.classList.add("st"); print(); };
addEventListener("afterprint", () => { document.body.classList.remove("st"); $("stampa").innerHTML = ""; });
}
