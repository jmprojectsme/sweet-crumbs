# New-order notifications — setup

Two parts:

1. **Live alerts in the admin app** — sound, vibration and a pop-up while the admin page is open.
2. **Telegram messages** — reach you and your partner even when the app is closed.

Do this after the main Supabase setup (tables, owner logins, keys in `script.js`).

---

## Part 1 — Live alerts (2 minutes)

1. Run the latest `supabase-schema.sql` in **SQL Editor**. It turns on Realtime for the
   `orders` table (the "LIVE ALERTS" section near the end).
2. Open the admin page, log in, go to **Settings → New-order alerts**:
   - Tap **Test alert** once. This also unlocks sound on that phone (browsers need one tap first).
   - Tap **Allow notifications** if you want a phone notification while the app is in the background.

Only logged-in owners receive order data; customers never do.

---

## Part 2 — Telegram (about 10 minutes)

### A. Create the bot
1. In Telegram, open **@BotFather** → send `/newbot` → choose a name (e.g. *Sweet Crumbs Orders*)
   and a username ending in `bot`.
2. BotFather replies with a **token** like `123456789:AAH...`. Keep it private.

### B. Create the group and get its chat ID
1. Create a Telegram group (e.g. *Sweet Crumbs Orders*) with you and your partner.
2. Add your bot to the group, then send any message in the group.
3. In a browser, open (replace TOKEN):
   `https://api.telegram.org/botTOKEN/getUpdates`
4. Find `"chat":{"id":-100...` — that negative number is your **chat ID**.
   If the result is empty, send another message in the group and reload.

### C. Deploy the function
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Name it exactly `notify-order`.
3. Replace the sample code with everything in `supabase/functions/notify-order/index.ts`. Deploy.
4. Open the function's settings and turn **off "Enforce JWT verification"**
   (the function checks its own secret instead, see below).

### D. Add the secrets
Edge Functions → **Secrets** → add:

| Name | Value |
|---|---|
| `TELEGRAM_BOT_TOKEN` | the token from BotFather |
| `TELEGRAM_CHAT_ID` | the group chat ID (with the minus sign) |
| `WEBHOOK_SECRET` | any long random text you make up (30+ characters) |
| `ADMIN_URL` | optional: your admin link, e.g. `https://you.github.io/sweet-crumbs/admin/` |

### E. Connect new orders to the function
1. Supabase → **Database → Webhooks** (or **Integrations → Database Webhooks**) → **Create a new hook**.
2. Name: `new-order-telegram` · Table: `orders` · Events: **Insert** only.
3. Type: **Supabase Edge Functions** → choose `notify-order` · Method: POST.
4. **HTTP Headers** → add `x-webhook-secret` with the **same value** as `WEBHOOK_SECRET`.
5. Save.

### F. Test
Place a test order from the customer page. Within a few seconds the group gets:

```
New order SC-7K2P9Q
Ana Cruz · 09171234567
3 × Sushi Bake — ₱450.00
Total: ₱450.00 · GCash
Office delivery: Fri, Nov 27, 9:00 AM
```

Orders you enter yourself in the admin also notify, marked "(entered in admin)", so your
partner sees them too.

### If no message arrives
- Edge Functions → `notify-order` → **Logs**:
  - `401` = the webhook header doesn't match `WEBHOOK_SECRET`
  - `Telegram error 400 chat not found` = wrong chat ID, or the bot isn't in the group
  - `Telegram error 401` = wrong bot token
- Database → Webhooks: check the hook is on the `orders` table with **Insert** ticked.
