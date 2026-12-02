// Edge Function "capi": eventos do FUNIL (navegador -> servidor).
//  - Meta: API de Conversões (obrigatório: META_PIXEL_ID + META_CAPI_TOKEN)
//  - TikTok: Events API (opcional: TIKTOK_PIXEL_ID + TIKTOK_ACCESS_TOKEN)
// O navegador já manda os dados pessoais em SHA-256; aqui só criptografamos o que chegar em texto (fallback).
// O Purchase NÃO passa aqui: sai da função "order" quando o webhook do gateway confirma o pagamento.
//
// Deploy:  supabase functions deploy capi --no-verify-jwt
// Segredos: supabase secrets set META_PIXEL_ID=... META_CAPI_TOKEN=... [META_TEST_EVENT_CODE=TEST123]
//                                 [TIKTOK_PIXEL_ID=... TIKTOK_ACCESS_TOKEN=... TIKTOK_TEST_EVENT_CODE=...]
//                                 [ALLOWED_ORIGIN=https://www.seusite.com.br]
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PIXEL_ID = Deno.env.get("META_PIXEL_ID") ?? "";
const TEST_EVENT_CODE = Deno.env.get("META_TEST_EVENT_CODE") ?? ""; // REMOVA em produção
const ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";
const ALLOWED = new Set([
  "PageView", "ViewContent", "Search", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Lead", "CompleteRegistration",
  "SelectEventDate", "SelectSector", "SelectTicketBatch", "SelectSeat", "RemoveFromCart", "ApplyCoupon", "Login",
  "JoinWaitlist", "PixGenerated", "BoletoGenerated", "PaymentFailed",
]);
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const isHash = (v: string) => /^[a-f0-9]{64}$/.test(v);
async function sha256(v: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const strip = (v: string) => v.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const norm: Record<string, (v: string) => string> = {
  em: (v) => v.trim().toLowerCase(),
  ph: (v) => { let d = v.replace(/\D/g, ""); if (d && !d.startsWith("55")) d = "55" + d; return d; },
  fn: strip, ln: strip, ct: (v) => strip(v).replace(/[^a-z]/g, ""), st: (v) => v.trim().toLowerCase().slice(0, 2),
  zp: (v) => v.replace(/\D/g, ""), country: (v) => v.trim().toLowerCase().slice(0, 2), external_id: (v) => v.trim(),
};

async function sendTikTok(b: any, ip: string, ua: string, ud: Record<string, unknown>) {
  const pixel = Deno.env.get("TIKTOK_PIXEL_ID"), token = Deno.env.get("TIKTOK_ACCESS_TOKEN");
  if (!pixel || !token) return { skipped: "sem TIKTOK_PIXEL_ID/TIKTOK_ACCESS_TOKEN" };
  if (!b.tiktok_event) return { skipped: "evento sem equivalente no TikTok" };
  const user: Record<string, unknown> = { ip, user_agent: ua };
  if (b.ttclid) user.ttclid = b.ttclid; if (b.ttp) user.ttp = b.ttp;
  if (ud.em) user.email = (ud.em as string[])[0];
  if (b.user_data?.ph_e164 && isHash(b.user_data.ph_e164)) user.phone = b.user_data.ph_e164;
  if (ud.external_id) user.external_id = (ud.external_id as string[])[0];
  const body: any = { event_source: "web", event_source_id: pixel, data: [{ event: b.tiktok_event, event_time: Math.floor(Date.now() / 1000),
    event_id: b.event_id, user, page: { url: b.event_source_url }, properties: b.tiktok_properties ?? {} }] };
  const tc = Deno.env.get("TIKTOK_TEST_EVENT_CODE"); if (tc) body.test_event_code = tc;
  const r = await fetch("https://business-api.tiktok.com/open_api/v1.3/event/track/", { method: "POST", headers: { "Content-Type": "application/json", "Access-Token": token }, body: JSON.stringify(body) });
  return await r.json().catch(() => ({ status: r.status }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const token = Deno.env.get("META_CAPI_TOKEN");
  if (!token || !PIXEL_ID) return json({ error: "META_PIXEL_ID / META_CAPI_TOKEN não configurados" }, 500);
  let b: any; try { b = await req.json(); } catch { return json({ error: "json inválido" }, 400); }
  if (!ALLOWED.has(b.event_name) || typeof b.event_id !== "string") return json({ error: "evento não permitido" }, 400);

  const ud: Record<string, unknown> = {}; const raw = b.user_data ?? {};
  for (const k of Object.keys(norm)) if (raw[k]) {
    const v = String(raw[k]);
    if (isHash(v)) ud[k] = [v]; else { const n = norm[k](v); if (n) ud[k] = [await sha256(n)]; }
  }
  if (b.fbp) ud.fbp = String(b.fbp); if (b.fbc) ud.fbc = String(b.fbc);
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim(); if (ip) ud.client_ip_address = ip;
  const ua = b.user_agent || req.headers.get("user-agent") || ""; ud.client_user_agent = ua;

  const event = { event_name: b.event_name, event_time: Math.floor(Date.now() / 1000), event_id: b.event_id, event_source_url: b.event_source_url,
    action_source: "website", user_data: ud, custom_data: b.custom_data ?? {} };
  const payload: Record<string, unknown> = { data: [event] };
  if (TEST_EVENT_CODE) payload.test_event_code = TEST_EVENT_CODE;
  const [metaRes, tiktok] = await Promise.all([
    fetch(`https://graph.facebook.com/v23.0/${PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    sendTikTok(b, ip, ua, ud).catch((e) => ({ error: String(e) })),
  ]);
  const meta = await metaRes.json().catch(() => ({}));
  return json({ ok: metaRes.ok, status: metaRes.status, meta, tiktok, sent: event, test_event_code: payload.test_event_code ?? null });
});
