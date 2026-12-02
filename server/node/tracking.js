// tracking.js — envios pelo servidor (Node 18+, sem dependências)
//   Meta: API de Conversões · TikTok: Events API · GA4: Measurement Protocol
// Use em qualquer back-end Node (Express, Fastify, Next.js API routes, NestJS...).
"use strict";
const crypto = require("crypto");

const ENV = process.env;
const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const isHash = (v) => /^[a-f0-9]{64}$/.test(String(v));
const strip = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const phoneDigits = (v) => { let d = String(v || "").replace(/\D/g, ""); if (d && !d.startsWith("55")) d = "55" + d; return d; };
const norm = {
  em: (v) => String(v).trim().toLowerCase(), ph: phoneDigits, fn: strip, ln: strip,
  ct: (v) => strip(v).replace(/[^a-z]/g, ""), st: (v) => String(v).trim().toLowerCase().slice(0, 2),
  zp: (v) => String(v).replace(/\D/g, ""), country: (v) => String(v).trim().toLowerCase().slice(0, 2), external_id: (v) => String(v).trim(),
};
const now = () => Math.floor(Date.now() / 1000);

/** Normaliza + hash (aceita valores já em SHA-256). Devolve user_data no formato da Meta. */
function metaUserData(raw = {}, extra = {}) {
  const ud = {};
  for (const k of Object.keys(norm)) if (raw[k]) {
    const v = String(raw[k]);
    if (isHash(v)) ud[k] = [v]; else { const n = norm[k](v); if (n) ud[k] = [sha256(n)]; }
  }
  if (extra.fbp) ud.fbp = extra.fbp; if (extra.fbc) ud.fbc = extra.fbc;
  if (extra.ip) ud.client_ip_address = extra.ip; if (extra.user_agent) ud.client_user_agent = extra.user_agent;
  return ud;
}
/** Converte o comprador (texto) para as chaves da Meta. */
function buyerToRaw(b = {}, a = {}) {
  return { em: b.email, ph: b.phone, fn: b.first_name, ln: b.last_name, zp: b.postal_code, ct: b.city, st: b.state, country: b.country || "br", external_id: a.external_id };
}

async function sendMeta({ event_name, event_id, event_source_url, user_data, custom_data }) {
  if (!ENV.META_PIXEL_ID || !ENV.META_CAPI_TOKEN) return { skipped: "sem META_PIXEL_ID/META_CAPI_TOKEN" };
  const payload = { data: [{ event_name, event_time: now(), event_id, event_source_url, action_source: "website", user_data, custom_data: custom_data || {} }] };
  if (ENV.META_TEST_EVENT_CODE) payload.test_event_code = ENV.META_TEST_EVENT_CODE;
  const r = await fetch(`https://graph.facebook.com/v23.0/${ENV.META_PIXEL_ID}/events?access_token=${encodeURIComponent(ENV.META_CAPI_TOKEN)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  return r.json().catch(() => ({ status: r.status }));
}

async function sendTikTok({ event, event_id, url, user, properties }) {
  if (!ENV.TIKTOK_PIXEL_ID || !ENV.TIKTOK_ACCESS_TOKEN) return { skipped: "sem TIKTOK_PIXEL_ID/TIKTOK_ACCESS_TOKEN" };
  if (!event) return { skipped: "sem equivalente no TikTok" };
  const body = { event_source: "web", event_source_id: ENV.TIKTOK_PIXEL_ID, data: [{ event, event_time: now(), event_id, user, page: { url }, properties: properties || {} }] };
  if (ENV.TIKTOK_TEST_EVENT_CODE) body.test_event_code = ENV.TIKTOK_TEST_EVENT_CODE;
  const r = await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/",
    { method: "POST", headers: { "Content-Type": "application/json", "Access-Token": ENV.TIKTOK_ACCESS_TOKEN }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ status: r.status }));
}

async function sendGA4({ client_id, name, params }) {
  if (!ENV.GA4_MEASUREMENT_ID || !ENV.GA4_API_SECRET) return { skipped: "sem GA4_MEASUREMENT_ID/GA4_API_SECRET" };
  if (!client_id) return { skipped: "sem client_id do GA4" };
  const r = await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${ENV.GA4_MEASUREMENT_ID}&api_secret=${ENV.GA4_API_SECRET}`,
    { method: "POST", body: JSON.stringify({ client_id, events: [{ name, params }] }) });
  return { status: r.status };
}

/**
 * Evento do funil vindo do navegador (corpo enviado por lib/ingresso-tracking.js).
 * req = { body, ip, userAgent }
 */
const FUNNEL_ALLOWED = new Set(["PageView", "ViewContent", "Search", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Lead", "CompleteRegistration",
  "SelectEventDate", "SelectSector", "SelectTicketBatch", "SelectSeat", "RemoveFromCart", "ApplyCoupon", "Login", "JoinWaitlist",
  "PixGenerated", "BoletoGenerated", "PaymentFailed"]);
async function handleFunnelEvent({ body: b, ip, userAgent }) {
  if (!b || !FUNNEL_ALLOWED.has(b.event_name) || typeof b.event_id !== "string") return { status: 400, body: { error: "evento não permitido" } };
  const ua = b.user_agent || userAgent || "";
  const ud = metaUserData(b.user_data, { fbp: b.fbp, fbc: b.fbc, ip, user_agent: ua });
  const user = { ip, user_agent: ua };
  if (b.ttclid) user.ttclid = b.ttclid; if (b.ttp) user.ttp = b.ttp;
  if (ud.em) user.email = ud.em[0]; if (ud.external_id) user.external_id = ud.external_id[0];
  if (b.user_data && isHash(b.user_data.ph_e164 || "")) user.phone = b.user_data.ph_e164;
  const [meta, tiktok] = await Promise.all([
    sendMeta({ event_name: b.event_name, event_id: b.event_id, event_source_url: b.event_source_url, user_data: ud, custom_data: b.custom_data }),
    sendTikTok({ event: b.tiktok_event, event_id: b.event_id, url: b.event_source_url, user, properties: b.tiktok_properties }).catch((e) => ({ error: String(e) })),
  ]);
  return { status: 200, body: { meta, tiktok } };
}

/**
 * Purchase pelo servidor — chame no WEBHOOK do gateway quando o pagamento for APROVADO.
 * order = { id, items[GA4], subtotal, currency, payment_type, coupon, purchase_event_id,
 *           buyer:{email,phone,first_name,last_name,postal_code,city,state},
 *           attribution:{external_id,fbp,fbc,ttclid,ttp,ga_client_id,ip,user_agent,page_url},
 *           event:{event_name,event_code,city,event_date} }
 * Idempotência é responsabilidade sua: só chame se o pedido ainda NÃO estava aprovado.
 */
async function sendPurchase(order) {
  const o = order, a = o.attribution || {}, b = o.buyer || {};
  const value = Number(o.subtotal);
  const ud = metaUserData(buyerToRaw(b, a), { fbp: a.fbp, fbc: a.fbc, ip: a.ip, user_agent: a.user_agent });
  const uniq = (k) => [...new Set(o.items.map((i) => i[k]).filter(Boolean))].join(" | ");
  const custom_data = { currency: o.currency, value, order_id: o.id, content_type: "product", content_name: o.event && o.event.event_name,
    content_ids: o.items.map((i) => i.item_id), contents: o.items.map((i) => ({ id: i.item_id, quantity: i.quantity, item_price: i.price })),
    num_items: o.items.reduce((s, i) => s + i.quantity, 0), payment_type: o.payment_type,
    sector_name: uniq("item_category2"), batch_name: uniq("item_variant"), ...(o.coupon ? { coupon: o.coupon } : {}) };
  const user = { ip: a.ip, user_agent: a.user_agent };
  if (a.ttclid) user.ttclid = a.ttclid; if (a.ttp) user.ttp = a.ttp;
  if (b.email) user.email = sha256(String(b.email).trim().toLowerCase());
  if (b.phone) user.phone = sha256("+" + phoneDigits(b.phone));
  if (a.external_id) user.external_id = sha256(a.external_id);
  const [meta, tiktok, ga4] = await Promise.all([
    sendMeta({ event_name: "Purchase", event_id: o.purchase_event_id, event_source_url: a.page_url, user_data: ud, custom_data }),
    sendTikTok({ event: "Purchase", event_id: o.purchase_event_id, url: a.page_url, user,
      properties: { currency: o.currency, value, order_id: o.id, content_type: "product",
        contents: o.items.map((i) => ({ content_id: i.item_id, content_name: i.item_name, price: i.price, quantity: i.quantity })) } }),
    sendGA4({ client_id: a.ga_client_id, name: "purchase", params: { transaction_id: o.id, value, currency: o.currency, tax: 0, shipping: 0,
      payment_type: o.payment_type, ...(o.coupon ? { coupon: o.coupon } : {}), items: o.items } }),
  ].map((p) => p.catch((e) => ({ error: String(e) }))));
  return { meta, tiktok, ga4 };
}

/** Estorno → refund no GA4 (Meta/TikTok não têm evento de estorno). */
function sendRefund(order) {
  return sendGA4({ client_id: (order.attribution || {}).ga_client_id, name: "refund",
    params: { transaction_id: order.id, value: Number(order.subtotal), currency: order.currency, items: order.items } });
}

module.exports = { sha256, metaUserData, buyerToRaw, sendMeta, sendTikTok, sendGA4, handleFunnelEvent, sendPurchase, sendRefund };
