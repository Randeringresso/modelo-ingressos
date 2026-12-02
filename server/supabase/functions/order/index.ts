// Edge Function "order": catálogo (preços do back-end), criação do pedido, webhook do gateway e status.
// O Purchase pelo servidor SÓ sai quando o webhook confirma o pagamento (status approved), para:
//   Meta (API de Conversões) · TikTok (Events API) · GA4 (Measurement Protocol)
// Regra de valor: value = soma de price × quantity dos ingressos (já com desconto), SEM a taxa de serviço.
//
// >>> No seu site: troque CATALOG pela leitura do seu banco e a ação "webhook" pelo endpoint
//     que o seu gateway (Mercado Pago, Pagar.me, Asaas, Stripe, PagSeguro...) chama ao aprovar.
//
// Deploy:  supabase functions deploy order --no-verify-jwt
// Segredos: META_PIXEL_ID, META_CAPI_TOKEN, [META_TEST_EVENT_CODE]
//           [TIKTOK_PIXEL_ID, TIKTOK_ACCESS_TOKEN, TIKTOK_TEST_EVENT_CODE]
//           [GA4_MEASUREMENT_ID, GA4_API_SECRET]
//           [WEBHOOK_SECRET]  — se definido, o webhook exige o cabeçalho x-webhook-secret
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const META_PIXEL = Deno.env.get("META_PIXEL_ID") ?? "";
const META_TEST = Deno.env.get("META_TEST_EVENT_CODE") ?? ""; // REMOVA em produção
const ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";
const SITE = Deno.env.get("SITE_NAME") ?? "Ingresso Certo";
const FEE_RATE = 0.10;

// ---------------------------------------------------------------------------
// CATÁLOGO DE DEMONSTRAÇÃO — evento → setores → lotes → ingressos
// Campos opcionais suportados no ingresso: session_date (vários dias), seat_id (lugar marcado)
// ---------------------------------------------------------------------------
const CATALOG: Record<string, any> = {
  "noite-de-verao-2027": {
    event_id: "noite-de-verao-2027", event_code: "SHOW_2027_001", event_name: "Festival Noite de Verão 2027", event_date: "2027-02-20", event_time: "18:00",
    venue: "Arena Lago Sul", city: "Brasília", state: "DF", country: "BR", organizer: "Ingresso Certo Produções", producer_id: "PROD_001", category: "Festival",
    sectors: [
      { sector_id: "pista", sector_name: "Pista", batches: [
        { batch_id: "pista-l2", batch_name: "2º lote", tickets: [
          { item_id: "nv27-pista-l2-inteira", ticket_type: "Inteira", price: 80.0 },
          { item_id: "nv27-pista-l2-meia", ticket_type: "Meia-entrada", price: 40.0 } ] } ] },
      { sector_id: "camarote", sector_name: "Camarote Open Bar", batches: [
        { batch_id: "camarote-l1", batch_name: "1º lote", tickets: [
          { item_id: "nv27-camarote-l1-inteira", ticket_type: "Inteira", price: 180.0 },
          { item_id: "nv27-camarote-l1-meia", ticket_type: "Meia-entrada", price: 90.0 } ] } ] } ] },
  "samba-do-cerrado": {
    event_id: "samba-do-cerrado", event_code: "SHOW_2027_002", event_name: "Samba do Cerrado", event_date: "2027-03-14", event_time: "16:00",
    venue: "Clube do Choro", city: "Brasília", state: "DF", country: "BR", organizer: "Ingresso Certo Produções", producer_id: "PROD_001", category: "Show",
    sectors: [{ sector_id: "geral", sector_name: "Geral", batches: [{ batch_id: "geral-l1", batch_name: "1º lote", tickets: [
      { item_id: "sc-geral-l1-inteira", ticket_type: "Inteira", price: 50.0 }, { item_id: "sc-geral-l1-meia", ticket_type: "Meia-entrada", price: 25.0 } ] }] }] },
  "rock-na-praca": {
    event_id: "rock-na-praca", event_code: "SHOW_2027_003", event_name: "Rock na Praça", event_date: "2027-04-10", event_time: "20:00",
    venue: "Praça Cívica", city: "Goiânia", state: "GO", country: "BR", organizer: "Ingresso Certo Produções", producer_id: "PROD_001", category: "Show",
    sectors: [{ sector_id: "geral", sector_name: "Geral", batches: [{ batch_id: "geral-l1", batch_name: "1º lote", tickets: [
      { item_id: "rp-geral-l1-inteira", ticket_type: "Inteira", price: 60.0 }, { item_id: "rp-geral-l1-meia", ticket_type: "Meia-entrada", price: 30.0 } ] }] }] },
};
function findTicket(ev: any, id: string) {
  for (const s of ev.sectors) for (const b of s.batches) for (const t of b.tickets)
    if (t.item_id === id) return { ...t, sector_id: s.sector_id, sector_name: s.sector_name, batch_id: b.batch_id, batch_name: b.batch_name };
  return null;
}

// ---------------------------------------------------------------------------
const r2 = (n: number) => Math.round(n * 100) / 100;
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, x-webhook-secret" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
async function sha256(v: string) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const strip = (v: string) => v.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const phoneE164 = (v: string) => { let d = (v || "").replace(/\D/g, ""); if (d && !d.startsWith("55")) d = "55" + d; return d; };
const ITEM_KEYS = ["item_id", "item_name", "item_brand", "item_category", "item_category2", "item_category3", "item_category4", "item_category5", "item_variant", "affiliation", "price", "quantity"];
const cleanItem = (i: any) => Object.fromEntries(ITEM_KEYS.filter((k) => i[k] !== undefined && i[k] !== null).map((k) => [k, i[k]]));

function publicOrder(o: any) {
  return { order_id: o.id, status: o.status, event_slug: o.event_slug, items: o.items.map(cleanItem), subtotal: Number(o.subtotal), fee: Number(o.fee), value: Number(o.value),
    currency: o.currency, payment_type: o.payment_type, coupon: o.coupon, purchase_event_id: o.purchase_event_id, created_at: o.created_at, paid_at: o.paid_at,
    event: (({ sectors, ...rest }) => rest)(CATALOG[o.event_slug]) };
}

// ---------------------------------------------------------------------------
// Envios do Purchase pelo servidor
// ---------------------------------------------------------------------------
async function sendMeta(o: any) {
  const token = Deno.env.get("META_CAPI_TOKEN"); if (!token || !META_PIXEL) return { skipped: "sem META_PIXEL_ID/META_CAPI_TOKEN" };
  const b = o.buyer, a = o.attribution || {};
  const ud: Record<string, unknown> = { country: [await sha256("br")] };
  if (b.email) ud.em = [await sha256(b.email.trim().toLowerCase())];
  if (b.phone) ud.ph = [await sha256(phoneE164(b.phone))];
  if (b.first_name) ud.fn = [await sha256(strip(b.first_name))];
  if (b.last_name) ud.ln = [await sha256(strip(b.last_name))];
  if (b.postal_code) ud.zp = [await sha256(b.postal_code.replace(/\D/g, ""))];
  if (b.city) ud.ct = [await sha256(strip(b.city).replace(/[^a-z]/g, ""))];
  if (b.state) ud.st = [await sha256(b.state.trim().toLowerCase())];
  if (a.external_id) ud.external_id = [await sha256(a.external_id)];
  if (a.fbp) ud.fbp = a.fbp; if (a.fbc) ud.fbc = a.fbc;
  if (a.ip) ud.client_ip_address = a.ip; if (a.user_agent) ud.client_user_agent = a.user_agent;
  const ev = CATALOG[o.event_slug];
  const sectors = [...new Set(o.items.map((i: any) => i.item_category2).filter(Boolean))];
  const batches = [...new Set(o.items.map((i: any) => i.item_variant).filter(Boolean))];
  const body: any = { data: [{ event_name: "Purchase", event_time: Math.floor(Date.now() / 1000), event_id: o.purchase_event_id, action_source: "website",
    event_source_url: a.page_url, user_data: ud,
    custom_data: { currency: o.currency, value: Number(o.subtotal), order_id: o.id, content_type: "product", content_name: ev.event_name,
      content_ids: o.items.map((i: any) => i.item_id), contents: o.items.map((i: any) => ({ id: i.item_id, quantity: i.quantity, item_price: i.price })),
      num_items: o.items.reduce((s: number, i: any) => s + i.quantity, 0), payment_type: o.payment_type,
      sector_name: sectors.join(" | "), batch_name: batches.join(" | "), event_code: ev.event_code, event_city: ev.city, event_date: ev.event_date,
      ...(o.coupon ? { coupon: o.coupon } : {}) } }] };
  if (META_TEST) body.test_event_code = META_TEST;
  const r = await fetch(`https://graph.facebook.com/v23.0/${META_PIXEL}/events?access_token=${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return await r.json().catch(() => ({ status: r.status }));
}
async function sendTikTok(o: any) {
  const pixel = Deno.env.get("TIKTOK_PIXEL_ID"), token = Deno.env.get("TIKTOK_ACCESS_TOKEN");
  if (!pixel || !token) return { skipped: "sem TIKTOK_PIXEL_ID/TIKTOK_ACCESS_TOKEN" };
  const b = o.buyer, a = o.attribution || {};
  const user: any = { ip: a.ip, user_agent: a.user_agent };
  if (a.ttclid) user.ttclid = a.ttclid; if (a.ttp) user.ttp = a.ttp;
  if (b.email) user.email = await sha256(b.email.trim().toLowerCase());
  if (b.phone) user.phone = await sha256("+" + phoneE164(b.phone));
  if (a.external_id) user.external_id = await sha256(a.external_id);
  const body: any = { event_source: "web", event_source_id: pixel, data: [{ event: "Purchase", event_time: Math.floor(Date.now() / 1000), event_id: o.purchase_event_id, user,
    page: { url: a.page_url }, properties: { currency: o.currency, value: Number(o.subtotal), order_id: o.id, content_type: "product",
      contents: o.items.map((i: any) => ({ content_id: i.item_id, content_name: i.item_name, price: i.price, quantity: i.quantity })) } }] };
  const tc = Deno.env.get("TIKTOK_TEST_EVENT_CODE"); if (tc) body.test_event_code = tc;
  const r = await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/", { method: "POST", headers: { "Content-Type": "application/json", "Access-Token": token }, body: JSON.stringify(body) });
  return await r.json().catch(() => ({ status: r.status }));
}
async function sendGA4(o: any, name = "purchase") {
  const mid = Deno.env.get("GA4_MEASUREMENT_ID"), secret = Deno.env.get("GA4_API_SECRET");
  if (!mid || !secret) return { skipped: "sem GA4_MEASUREMENT_ID/GA4_API_SECRET" };
  const a = o.attribution || {};
  if (!a.ga_client_id) return { skipped: "sem client_id do GA4 no pedido" };
  const body = { client_id: a.ga_client_id, events: [{ name, params: { transaction_id: o.id, value: Number(o.subtotal), currency: o.currency,
    tax: 0, shipping: 0, payment_type: o.payment_type, ...(o.coupon ? { coupon: o.coupon } : {}), items: o.items.map(cleanItem) } }] };
  const r = await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${mid}&api_secret=${secret}`, { method: "POST", body: JSON.stringify(body) });
  return { status: r.status };
}

// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url); const action = url.searchParams.get("action");
  if (action === "catalog") {
    const slug = url.searchParams.get("event");
    if (slug) return CATALOG[slug] ? json(CATALOG[slug]) : json({ error: "evento não encontrado" }, 404);
    return json(Object.values(CATALOG));
  }
  if (action === "get") {
    const { data, error } = await db.from("orders").select("*").eq("id", url.searchParams.get("id")).maybeSingle();
    if (error || !data) return json({ error: "pedido não encontrado" }, 404);
    return json(publicOrder(data));
  }
  if (req.method !== "POST") return json({ error: "método" }, 405);
  let b: any; try { b = await req.json(); } catch { return json({ error: "json inválido" }, 400); }

  // 1) Criação do pedido (PIX gerado = pedido pendente; ainda NÃO é compra)
  if (action === "create") {
    const ev = CATALOG[b.event_slug]; if (!ev) return json({ error: "evento inválido" }, 400);
    const items = [];
    for (const it of b.items || []) {
      const t = findTicket(ev, it.item_id); const q = Math.max(0, Math.min(8, parseInt(it.quantity, 10) || 0));
      if (!t || !q) continue;
      items.push({ item_id: t.item_id, item_name: `${ev.event_name} - ${t.sector_name} - ${t.ticket_type}`, item_brand: ev.organizer, item_category: "Ingresso",
        item_category2: t.sector_name, item_category3: t.ticket_type, item_category4: t.session_date, item_category5: t.seat_id,
        item_variant: t.batch_name, affiliation: SITE, price: t.price, quantity: q });
    }
    if (!items.length) return json({ error: "carrinho vazio" }, 400);
    const subtotal = r2(items.reduce((s, i) => s + i.price * i.quantity, 0)); const fee = r2(subtotal * FEE_RATE);
    const id = "PED-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();
    // Guarde a atribuição NO PEDIDO: é dela que o webhook tira fbp/fbc/ttclid/client_id/IP/UA horas depois
    const attribution = { ...(b.attribution || {}), ip: (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim(), user_agent: b.attribution?.user_agent || req.headers.get("user-agent") };
    const row = { id, status: "pending", event_slug: ev.event_id, items, subtotal, fee, value: r2(subtotal + fee), currency: "BRL", payment_type: b.payment_type || "pix",
      coupon: b.coupon || null, buyer: b.buyer || {}, attribution, purchase_event_id: "purchase_" + id };
    const { data, error } = await db.from("orders").insert(row).select().single();
    if (error) return json({ error: error.message }, 500);
    const pix = "00020126580014BR.GOV.BCB.PIX0136" + id + "-TESTE-SEM-VALOR5204000053039865802BR5913INGRESSOCERTO6008BRASILIA6304ABCD";
    return json({ ...publicOrder(data), pix_code: pix, pix_expires_at: new Date(Date.now() + 15 * 60000).toISOString() });
  }

  // 2) Webhook do gateway: pagamento aprovado → Purchase pelo servidor (idempotente)
  if (action === "webhook") {
    const secret = Deno.env.get("WEBHOOK_SECRET");
    if (secret && req.headers.get("x-webhook-secret") !== secret) return json({ error: "não autorizado" }, 401);
    const { data: o } = await db.from("orders").select("*").eq("id", b.order_id).maybeSingle();
    if (!o) return json({ error: "pedido não encontrado" }, 404);
    if (o.status === "approved") return json({ already: true, ...publicOrder(o), server_results: o.server_results }); // gateway reenviou: não duplica
    const [meta, tiktok, ga4] = await Promise.all([sendMeta(o), sendTikTok(o), sendGA4(o)]);
    const server_results = { meta, tiktok, ga4 };
    const { data } = await db.from("orders").update({ status: "approved", paid_at: new Date().toISOString(), server_results }).eq("id", o.id).select().single();
    return json({ ...publicOrder(data), server_results });
  }

  // 3) Opcional: estorno/cancelamento → refund no GA4 (Meta e TikTok não têm evento de estorno)
  if (action === "refund") {
    const secret = Deno.env.get("WEBHOOK_SECRET");
    if (secret && req.headers.get("x-webhook-secret") !== secret) return json({ error: "não autorizado" }, 401);
    const { data: o } = await db.from("orders").select("*").eq("id", b.order_id).maybeSingle();
    if (!o) return json({ error: "pedido não encontrado" }, 404);
    if (o.status === "refunded") return json({ already: true });
    const ga4 = await sendGA4(o, "refund");
    await db.from("orders").update({ status: "refunded" }).eq("id", o.id);
    return json({ ok: true, ga4 });
  }
  return json({ error: "ação desconhecida" }, 400);
});
