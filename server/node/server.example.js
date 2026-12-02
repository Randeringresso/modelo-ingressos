// Exemplo de integração com Express. Rode: npm i express && node server.example.js
// Mostra os 3 pontos que o seu back-end precisa ter:
//   POST /capi              ← eventos do funil vindos do navegador
//   POST /orders            ← cria o pedido e GUARDA a atribuição (fbp, fbc, ttclid, client_id, IP, UA)
//   POST /webhooks/gateway  ← pagamento aprovado → Purchase pelo servidor (1 vez só)
"use strict";
const express = require("express");
const { handleFunnelEvent, sendPurchase, sendRefund } = require("./tracking");

const app = express();
app.set("trust proxy", true);           // para req.ip vir do X-Forwarded-For atrás de proxy/CDN
app.use(express.json({ limit: "200kb" }));
app.use((req, res, next) => {          // CORS só para o seu domínio
  res.set("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN || "*");
  res.set("Access-Control-Allow-Headers", "content-type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const orders = new Map();               // >>> troque pelo seu banco

app.post("/capi", async (req, res) => {
  const r = await handleFunnelEvent({ body: req.body, ip: req.ip, userAgent: req.get("user-agent") });
  res.status(r.status).json(r.body);
});

app.post("/orders", (req, res) => {
  const { items, buyer, attribution, payment_type, coupon, event } = req.body;
  // >>> RECALCULE preços no servidor a partir do seu catálogo; nunca confie no preço do navegador
  const subtotal = Math.round(items.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
  const id = "PED-" + Date.now().toString(36).toUpperCase();
  const order = { id, status: "pending", items, subtotal, currency: "BRL", payment_type, coupon, buyer, event,
    attribution: { ...attribution, ip: req.ip, user_agent: attribution?.user_agent || req.get("user-agent") },
    purchase_event_id: "purchase_" + id };
  orders.set(id, order);
  res.json({ order_id: id, status: order.status, purchase_event_id: order.purchase_event_id, subtotal, fee: 0, items, currency: "BRL" });
});

app.post("/webhooks/gateway", async (req, res) => {
  // >>> VALIDE a assinatura do gateway aqui (cada gateway tem a sua)
  const { order_id, status } = req.body;
  const o = orders.get(order_id);
  if (!o) return res.sendStatus(404);
  if (status === "approved" && o.status !== "approved") {      // idempotente: gateway reenvia webhooks
    o.status = "approved"; o.paid_at = new Date().toISOString();
    o.server_results = await sendPurchase(o);
  }
  if (status === "refunded" && o.status === "approved") { o.status = "refunded"; await sendRefund(o); }
  res.json({ ok: true, server_results: o.server_results || null });
});

app.get("/orders/:id", (req, res) => {    // a página de obrigado consulta o status antes de disparar o Purchase do navegador
  const o = orders.get(req.params.id); if (!o) return res.sendStatus(404);
  res.json({ order_id: o.id, status: o.status, purchase_event_id: o.purchase_event_id, subtotal: o.subtotal, items: o.items, currency: o.currency, payment_type: o.payment_type, coupon: o.coupon });
});

app.listen(process.env.PORT || 3000, () => console.log("tracking server on", process.env.PORT || 3000));
