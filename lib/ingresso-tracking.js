/*!
 * ingresso-tracking.js — camada de rastreamento para sites de venda de ingressos
 * Navegador: dataLayer (GTM → GA4 / Google Ads) + Pixel da Meta + Pixel do TikTok
 * Servidor:  envia cada evento do funil ao seu endpoint /capi com o MESMO event_id (desduplicação)
 *
 * Uso mínimo:
 *   <script src="ingresso-tracking.js"></script>
 *   <script>
 *     IngressoTracking.init({ META_PIXEL_ID:"...", TIKTOK_PIXEL_ID:"...", GA4_ID:"G-...", SERVER_ENDPOINT:"https://seu-back/capi" });
 *     IngressoTracking.track("view_item", { currency:"BRL", value:80, items:[...] });
 *   </script>
 *
 * Coloque o snippet do GTM DEPOIS do init (o init define o Consent Mode padrão).
 * Licença MIT.
 */
(function (w, d) {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Configuração                                                        */
  /* ------------------------------------------------------------------ */
  var CFG = {
    META_PIXEL_ID: "",
    TIKTOK_PIXEL_ID: "",
    GA4_ID: "",               // só informativo: o GA4 roda dentro do GTM
    ADS_ID: "",               // só informativo: o Google Ads roda dentro do GTM
    SERVER_ENDPOINT: "",      // ex.: "https://SEU-PROJETO.supabase.co/functions/v1/capi" — vazio = sem envio pelo servidor
    CURRENCY: "BRL",
    SITE: "",
    COUNTRY: "br",
    DEBUG: false,
    // Eventos que NÃO vão ao /capi pelo navegador (o Purchase sai do webhook de pagamento)
    SERVER_SKIP: ["purchase"]
  };

  /* Mapa de nomes: GA4 (dataLayer) → [Meta, tipo, TikTok]. null = não envia àquela plataforma. */
  var MAP = {
    page_view:           ["PageView", "std", null],
    view_item_list:      ["ViewContent", "std", "ViewContent"],
    view_item:           ["ViewContent", "std", "ViewContent"],
    search:              ["Search", "std", "Search"],
    select_event_date:   ["SelectEventDate", "custom", null],
    select_sector:       ["SelectSector", "custom", "SelectSector"],
    select_ticket_batch: ["SelectTicketBatch", "custom", "SelectTicketBatch"],
    select_seat:         ["SelectSeat", "custom", null],
    add_to_cart:         ["AddToCart", "std", "AddToCart"],
    remove_from_cart:    ["RemoveFromCart", "custom", null],
    apply_coupon:        ["ApplyCoupon", "custom", null],
    begin_checkout:      ["InitiateCheckout", "std", "InitiateCheckout"],
    sign_up:             ["CompleteRegistration", "std", "CompleteRegistration"],
    login:               ["Login", "custom", null],
    generate_lead:       ["Lead", "std", "SubmitForm"],
    join_waitlist:       ["JoinWaitlist", "custom", null],
    add_payment_info:    ["AddPaymentInfo", "std", "AddPaymentInfo"],
    pix_generated:       ["PixGenerated", "custom", "PlaceAnOrder"],
    boleto_generated:    ["BoletoGenerated", "custom", "PlaceAnOrder"],
    payment_failed:      ["PaymentFailed", "custom", null],
    purchase:            ["Purchase", "std", "Purchase"],
    refund:              [null, null, null]   // só GA4 (e de preferência pelo servidor)
  };

  /* ------------------------------------------------------------------ */
  /* Utilitários                                                         */
  /* ------------------------------------------------------------------ */
  w.dataLayer = w.dataLayer || [];
  function gtag() { w.dataLayer.push(arguments); }
  var store = {
    get: function (k, s) { try { return JSON.parse((s || localStorage).getItem(k)); } catch (e) { return null; } },
    set: function (k, v, s) { try { (s || localStorage).setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var ss = { get: function (k) { return store.get(k, sessionStorage); }, set: function (k, v) { store.set(k, v, sessionStorage); } };
  function uuid() { return (w.crypto && crypto.randomUUID) ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2); }
  function getCookie(n) { var m = d.cookie.match("(^|;)\\s*" + n + "=([^;]*)"); return m ? m[2] : ""; }
  function setCookie(n, v, days) { d.cookie = n + "=" + v + ";path=/;max-age=" + days * 86400 + ";SameSite=Lax" + (location.protocol === "https:" ? ";Secure" : ""); }
  function prune(o) { return JSON.parse(JSON.stringify(o)); }   // remove undefined
  function r2(n) { return Math.round(n * 100) / 100; }
  function log() { if (CFG.DEBUG && w.console) console.log.apply(console, ["[tracking]"].concat([].slice.call(arguments))); }
  function sha256(v) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, "0"); }).join("");
    });
  }
  function deaccent(v) { return String(v || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function phoneDigits(v) { var p = String(v || "").replace(/\D/g, ""); if (p && p.indexOf("55") !== 0) p = "55" + p; return p; }

  /* ------------------------------------------------------------------ */
  /* Estado                                                              */
  /* ------------------------------------------------------------------ */
  var S = { consent: store.get("consent"), hash: ss.get("tracking_hash"), eventContext: null, listeners: [] };
  var PENDING = [];
  var anonId = store.get("anon_id"); if (!anonId) { anonId = uuid(); store.set("anon_id", anonId); }

  /* ------------------------------------------------------------------ */
  /* Atribuição: UTMs + click IDs (primeiro e último toque)              */
  /* ------------------------------------------------------------------ */
  var CLICK_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id", "fbclid", "gclid", "gbraid", "wbraid", "ttclid"];
  function captureAttribution() {
    var p = new URLSearchParams(location.search), now = {};
    CLICK_KEYS.forEach(function (k) { if (p.get(k)) now[k] = p.get(k); });
    if (Object.keys(now).length) {
      now.ts = new Date().toISOString(); now.landing_page = location.href.split("#")[0]; now.referrer = d.referrer || null;
      store.set("last_touch", now); if (!store.get("first_touch")) store.set("first_touch", now);
    }
    if (now.fbclid) setCookie("_fbc", "fb.1." + Date.now() + "." + now.fbclid, 90);
    if (now.ttclid) setCookie("ttclid", now.ttclid, 30);
    if (now.gclid) setCookie("gclid_fallback", now.gclid, 90);
  }
  function gaClientId() { var m = getCookie("_ga").match(/GA\d\.\d\.(\d+\.\d+)/); return m ? m[1] : null; }
  /** Objeto a mandar ao back-end junto com a criação do pedido (guarde-o no pedido). */
  function attribution() {
    var lt = store.get("last_touch") || {}, ft = store.get("first_touch") || {};
    return {
      external_id: anonId, fbp: getCookie("_fbp") || null, fbc: getCookie("_fbc") || null,
      ttp: getCookie("_ttp") || null, ttclid: lt.ttclid || getCookie("ttclid") || null,
      gclid: lt.gclid || getCookie("gclid_fallback") || null, gbraid: lt.gbraid || null, wbraid: lt.wbraid || null,
      gcl_aw: getCookie("_gcl_aw") || null, ga_client_id: gaClientId(),
      utm: { source: lt.utm_source || null, medium: lt.utm_medium || null, campaign: lt.utm_campaign || null, content: lt.utm_content || null, term: lt.utm_term || null },
      first_touch: ft, last_touch: lt, page_url: location.href, user_agent: navigator.userAgent
    };
  }

  /* ------------------------------------------------------------------ */
  /* Pixels (carregados só com consentimento)                            */
  /* ------------------------------------------------------------------ */
  function ensureFbp() { if (!getCookie("_fbp")) setCookie("_fbp", "fb.1." + Date.now() + "." + Math.floor(Math.random() * 1e10), 90); }
  function loadMeta() {
    if (w.fbq || !CFG.META_PIXEL_ID) return;
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(w,d,'script','https://connect.facebook.net/en_US/fbevents.js');
    fbq("set", "autoConfig", false, CFG.META_PIXEL_ID);   // sem eventos automáticos: só os desta camada
    fbq("init", CFG.META_PIXEL_ID, metaMatch());
  }
  function loadTikTok() {
    if (w.ttq || !CFG.TIKTOK_PIXEL_ID) return;
    !function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript",o.async=!0,o.src=r+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load(CFG.TIKTOK_PIXEL_ID);ttq.grantConsent&&ttq.grantConsent();}(w,d,"ttq");
  }

  /* ------------------------------------------------------------------ */
  /* Identidade (SHA-256 no navegador — nada em texto puro vai às tags)  */
  /* ------------------------------------------------------------------ */
  /**
   * buyer: { email, phone, first_name, last_name, postal_code, city, state }
   * Chame quando o comprador se identificar (login, cadastro, formulário do checkout).
   */
  function setBuyer(buyer) {
    if (!buyer || !buyer.email) return Promise.resolve(null);
    var p = phoneDigits(buyer.phone), h = {}, jobs = [];
    function put(k, v) { jobs.push(sha256(v).then(function (x) { h[k] = x; })); }
    put("em", String(buyer.email).trim().toLowerCase());
    put("external_id", anonId);
    put("country", CFG.COUNTRY);
    if (p) { put("ph", p); put("ph_e164", "+" + p); }
    if (buyer.first_name) put("fn", deaccent(buyer.first_name));
    if (buyer.last_name) put("ln", deaccent(buyer.last_name));
    if (buyer.postal_code) put("zp", String(buyer.postal_code).replace(/\D/g, ""));
    if (buyer.city) put("ct", deaccent(buyer.city).replace(/[^a-z]/g, ""));
    if (buyer.state) put("st", String(buyer.state).trim().toLowerCase());
    return Promise.all(jobs).then(function () {
      h._city = buyer.city || null; h._state = buyer.state || null;   // texto, só para o endereço do Google
      S.hash = h; ss.set("tracking_hash", h);
      if (w.fbq) fbq("init", CFG.META_PIXEL_ID, metaMatch());
      if (w.ttq) { var idn = { email: h.em, external_id: h.external_id }; if (h.ph_e164) idn.phone_number = h.ph_e164; ttq.identify(idn); }
      return h;
    });
  }
  function metaMatch() {
    var h = S.hash; if (!h) return { external_id: anonId };
    var o = { external_id: h.external_id, em: h.em, country: h.country };
    ["ph", "fn", "ln", "zp", "ct", "st"].forEach(function (k) { if (h[k]) o[k] = h[k]; });
    return o;
  }
  function googleUserData() {   // Enhanced Conversions com campos sha256_*
    var h = S.hash; if (!h) return null;
    var ud = { sha256_email_address: h.em }; if (h.ph_e164) ud.sha256_phone_number = h.ph_e164;
    var a = { country: CFG.COUNTRY.toUpperCase() };
    if (h.fn) a.sha256_first_name = h.fn; if (h.ln) a.sha256_last_name = h.ln;
    if (h._city) a.city = h._city; if (h._state) a.region = h._state;
    ud.address = a; return ud;
  }

  /* ------------------------------------------------------------------ */
  /* Conversores de payload                                              */
  /* ------------------------------------------------------------------ */
  function metaData(ec) {
    if (!ec) return {}; var it = ec.items || [];
    var o = { currency: ec.currency, value: ec.value, content_type: "product",
      content_ids: it.map(function (i) { return i.item_id; }),
      contents: it.map(function (i) { return { id: i.item_id, quantity: i.quantity, item_price: i.price }; }),
      num_items: it.reduce(function (s, i) { return s + (i.quantity || 0); }, 0) };
    var ctx = S.eventContext; if (ctx && ctx.event_name) o.content_name = ctx.event_name;
    ["transaction_id:order_id", "payment_type", "coupon", "sector_id", "sector_name", "batch_id", "batch_name", "session_date", "seat_id", "search_term:search_string", "promoter_id"].forEach(function (pair) {
      var p = pair.split(":"), src = p[0], dst = p[1] || p[0]; if (ec[src] != null) o[dst] = ec[src];
    });
    if (ctx) ["event_code", "event_city", "event_date", "event_genre", "producer_id"].forEach(function (k) { if (ctx[k] != null) o[k] = ctx[k]; });
    return o;
  }
  function ttData(ec) {
    if (!ec) return {};
    var o = { currency: ec.currency, value: ec.value, content_type: "product",
      contents: (ec.items || []).map(function (i) { return { content_id: i.item_id, content_name: i.item_name, price: i.price, quantity: i.quantity }; }) };
    if (ec.transaction_id) o.order_id = ec.transaction_id;
    if (ec.search_term) o.query = ec.search_term;
    return o;
  }

  /**
   * Monta um item GA4 a partir do ingresso. Campos opcionais entram só se existirem.
   * ticket: { item_id, price, sector_id, sector_name, ticket_type, batch_id, batch_name, seat_id, session_date }
   * event:  { event_name, organizer }
   */
  function item(ticket, event, quantity) {
    var t = ticket || {}, e = event || S.eventContext || {};
    return prune({
      item_id: String(t.item_id),
      item_name: [e.event_name, t.sector_name, t.ticket_type].filter(Boolean).join(" - "),
      item_brand: e.organizer || e.producer_name,
      item_category: "Ingresso",
      item_category2: t.sector_name,          // setor
      item_category3: t.ticket_type,          // inteira / meia / promocional
      item_category4: t.session_date,         // opcional: data/sessão (eventos de vários dias)
      item_category5: t.seat_id,              // opcional: assento marcado
      item_variant: t.batch_name,             // lote
      affiliation: CFG.SITE || undefined,
      price: Number(t.price),
      quantity: parseInt(quantity == null ? 1 : quantity, 10)
    });
  }
  function ecommerce(items, extra) {
    var o = { currency: CFG.CURRENCY, value: r2((items || []).reduce(function (s, i) { return s + i.price * i.quantity; }, 0)), items: items || [] };
    for (var k in (extra || {})) o[k] = extra[k];
    return o;
  }

  /* ------------------------------------------------------------------ */
  /* Disparo — 1 chamada → dataLayer + Meta + TikTok (+ servidor)        */
  /* ------------------------------------------------------------------ */
  /**
   * track(nome_ga4, ecommerce?, opts?)
   * opts.event_id  — passe o seu (ex.: "purchase_" + id_do_pedido) para casar com o servidor
   * opts.context   — campos extras para event_context (ex.: { payment_status:"approved" })
   * opts.extra     — campos soltos na raiz do push (ex.: { page_type:"checkout" })
   * opts.server    — false para não enviar ao /capi
   */
  function track(name, ec, opts) {
    opts = opts || {};
    var event_id = opts.event_id || uuid();
    var dl = { event: name, event_id: event_id };
    if (S.eventContext) { dl.event_context = {}; for (var k in S.eventContext) dl.event_context[k] = S.eventContext[k]; }
    if (opts.context) { dl.event_context = dl.event_context || {}; for (var c in opts.context) dl.event_context[c] = opts.context[c]; }
    if (ec) { w.dataLayer.push({ ecommerce: null }); ec = prune(ec); dl.ecommerce = ec; }
    var ud = googleUserData(); if (ud && (name === "purchase" || name === "sign_up" || name === "generate_lead")) dl.user_data = ud;
    if (opts.extra) for (var x in opts.extra) dl[x] = opts.extra[x];
    w.dataLayer.push(prune(dl));
    log(name, event_id, dl);
    var job = { name: name, ec: ec, event_id: event_id, opts: opts };
    if (S.consent !== "granted") PENDING.push(job); else sendPlatforms(job);
    S.listeners.forEach(function (fn) { try { fn(name, event_id, dl); } catch (e) {} });
    return event_id;
  }
  function sendPlatforms(j) {
    var m = MAP[j.name] || [null, null, null], mName = m[0], mType = m[1], tName = m[2];
    if (w.fbq && mName) {
      var md = metaData(j.ec);
      if (mType === "std") fbq("track", mName, md, { eventID: j.event_id }); else fbq("trackCustom", mName, md, { eventID: j.event_id });
    }
    if (w.ttq) {
      if (j.name === "page_view") ttq.page();
      else if (tName) ttq.track(tName, ttData(j.ec), { event_id: j.event_id });
    }
    if (CFG.SERVER_ENDPOINT && mName && j.opts.server !== false && CFG.SERVER_SKIP.indexOf(j.name) < 0) {
      fetch(CFG.SERVER_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ event_name: mName, ga4_name: j.name, event_id: j.event_id, event_source_url: location.href, user_agent: navigator.userAgent,
          fbp: getCookie("_fbp"), fbc: getCookie("_fbc"), ttp: getCookie("_ttp"), ttclid: (store.get("last_touch") || {}).ttclid || getCookie("ttclid") || null,
          user_data: (function (u) { if (S.hash && S.hash.ph_e164) u.ph_e164 = S.hash.ph_e164; return u; })(metaMatch()), custom_data: metaData(j.ec), tiktok_event: tName, tiktok_properties: ttData(j.ec) }) })
        .then(function (r) { return r.json(); }).then(function (r) { log("servidor", j.name, r); })
        .catch(function (e) { log("servidor falhou", j.name, e); });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Consentimento (Consent Mode v2 + fila de eventos pré-aceite)        */
  /* ------------------------------------------------------------------ */
  function grantAll() {
    gtag("consent", "update", { ad_storage: "granted", analytics_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
    ensureFbp(); loadMeta(); loadTikTok();
    while (PENDING.length) sendPlatforms(PENDING.shift());   // mesmo event_id de antes
  }
  function consent(v) {
    S.consent = v; store.set("consent", v);
    w.dataLayer.push({ event: "consent_update", event_id: uuid(), consent_status: v });
    if (v === "granted") grantAll();
    else { PENDING.length = 0; if (w.fbq) fbq("consent", "revoke"); }
  }

  /* ------------------------------------------------------------------ */
  /* Contexto da página / do evento (sem "event" — antes do GTM)         */
  /* ------------------------------------------------------------------ */
  /**
   * setEventContext({ event_code, event_name, artist_name, producer_id, producer_name,
   *                   event_city, event_state, event_date, event_genre, venue_name, organizer })
   * null para limpar (ex.: ao voltar à home).
   */
  function setEventContext(ctx) { S.eventContext = ctx || null; ss.set("tracking_event_ctx", S.eventContext); }
  function pageContext(page_type, extra) {
    var o = { page_type: page_type, site_language: d.documentElement.lang || "pt-BR", currency: CFG.CURRENCY,
      user: { logged_in: !!(extra && extra.logged_in), external_id_hash: S.hash ? S.hash.external_id : null, customer_type: (extra && extra.customer_type) || "new" } };
    if (S.eventContext) o.event_context = S.eventContext;
    w.dataLayer.push(o);
  }
  function pageView(page_type, extra) { pageContext(page_type, extra); return track("page_view", null, { extra: { page_type: page_type }, server: true }); }

  /* ------------------------------------------------------------------ */
  /* init                                                                */
  /* ------------------------------------------------------------------ */
  function init(cfg) {
    for (var k in (cfg || {})) CFG[k] = cfg[k];
    gtag("consent", "default", { ad_storage: "denied", analytics_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
      functionality_storage: "granted", security_storage: "granted", wait_for_update: 500 });
    gtag("set", "url_passthrough", true);
    gtag("set", "ads_data_redaction", true);
    S.eventContext = ss.get("tracking_event_ctx");
    captureAttribution();
    if (S.consent === "granted") grantAll();
    return api;
  }

  var api = {
    init: init, track: track, pageView: pageView, pageContext: pageContext, setEventContext: setEventContext,
    setBuyer: setBuyer, consent: consent,
    /** Cliente logou: use o id da conta como external_id (chame ANTES do setBuyer). */
    setUserId: function (id) { if (id) { anonId = String(id); store.set("anon_id", anonId); } }, attribution: attribution, item: item, ecommerce: ecommerce,
    newEventId: uuid, purchaseEventId: function (orderId) { return "purchase_" + orderId; },
    onTrack: function (fn) { S.listeners.push(fn); },
    get consentStatus() { return S.consent; },
    MAP: MAP, CFG: CFG
  };
  w.IngressoTracking = api;
})(window, document);
