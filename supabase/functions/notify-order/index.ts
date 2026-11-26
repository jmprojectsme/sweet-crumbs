// =========================================================
// notify-order — Supabase Edge Function
// Sends a Telegram message for every new order.
// Called by a Database Webhook on INSERT into public.orders.
//
// Secrets to set (Edge Functions → Secrets):
//   TELEGRAM_BOT_TOKEN  token from @BotFather
//   TELEGRAM_CHAT_ID    your group's chat id (e.g. -1001234567890)
//   WEBHOOK_SECRET      any long random text; the webhook sends it in the
//                       "x-webhook-secret" header so nobody else can trigger messages
//   ADMIN_URL           (optional) link to your admin page, added to each message
// =========================================================

const BOT = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const CHAT = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
const SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const ADMIN_URL = Deno.env.get("ADMIN_URL") ?? "";
const TELEGRAM_API = Deno.env.get("TELEGRAM_API") ?? "https://api.telegram.org"; // only changed for testing

// Customer text goes into an HTML message, so escape it
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!)).slice(0, 500);
const peso = (n: unknown) =>
  "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HANDOFF: Record<string, string> = { office: "Office delivery", pickup: "Pickup", delivery: "Delivery" };

function day(d: unknown) {
  const s = String(d ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "No date";
  const dt = new Date(s + "T00:00:00Z");
  return dt.toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

// Constant-time comparison for the shared secret
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Item = { qty?: unknown; name?: unknown; price?: unknown };
type Order = {
  code?: unknown; customer_name?: unknown; phone?: unknown; items?: unknown; total?: unknown;
  payment_method?: unknown; paid?: unknown; fulfillment?: unknown; schedule_date?: unknown;
  schedule_time?: unknown; address?: unknown; notes?: unknown; manual?: unknown;
};

function message(o: Order) {
  const items: Item[] = Array.isArray(o.items) ? o.items : [];
  const lines = [
    `<b>New order ${esc(o.code)}</b>${o.manual ? " (entered in admin)" : ""}`,
    "",
    `<b>${esc(o.customer_name)}</b>${o.phone ? " · " + esc(o.phone) : ""}`,
    ...items.slice(0, 30).map((i) => `${esc(i.qty)} × ${esc(i.name)} — ${peso(Number(i.price) * Number(i.qty))}`),
    `<b>Total: ${peso(o.total)}</b> · ${o.payment_method === "cash" ? "Cash" : "GCash"}${o.paid ? " · paid" : ""}`,
    `${esc(HANDOFF[String(o.fulfillment)] ?? o.fulfillment)}: ${day(o.schedule_date)}${o.schedule_time ? ", " + esc(o.schedule_time) : ""}`,
  ];
  if (o.address) lines.push(`Address: ${esc(o.address)}`);
  if (o.notes) lines.push(`Notes: ${esc(o.notes)}`);
  if (ADMIN_URL) lines.push("", `<a href="${esc(ADMIN_URL)}">Open admin</a>`);
  return lines.join("\n");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!sameSecret(req.headers.get("x-webhook-secret") ?? "", SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!BOT || !CHAT) return new Response("Telegram secrets are not set", { status: 500 });

  let body: { type?: string; table?: string; record?: Order };
  try { body = await req.json(); } catch { return new Response("Bad request", { status: 400 }); }
  if (body?.type !== "INSERT" || body?.table !== "orders" || !body?.record) {
    return new Response("Ignored", { status: 200 });
  }

  const res = await fetch(`${TELEGRAM_API}/bot${BOT}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: CHAT,
      text: message(body.record as Order),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    console.error("Telegram error", res.status, await res.text());
    return new Response("Telegram error", { status: 502 });
  }
  return new Response("ok", { status: 200 });
});
