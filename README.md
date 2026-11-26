# Sweet Crumbs — ordering system

Pre-order shop and owner back office for a home bakery. Installable as a phone app (PWA), with Supabase as the backend.

- **Customer shop:** `index.html` — menu, checkout, order tracking
- **Admin (owners only):** `admin/` — orders, products, reports, settings, backups

## Setup
1. Supabase → SQL Editor → run `supabase-schema.sql`.
2. Supabase → Authentication → add the owner users (auto-confirm), and turn off "Allow new users to sign up".
3. In `script.js` → `CONFIG`: set `useSupabase: true`, `supabaseUrl` and `supabaseAnonKey` (the anon / publishable key — never the service_role key).
4. Product photos go in `images/` (square JPG, ~1000 px), referenced in Admin → Products as `images/name.jpg`.
5. Notifications: see `SETUP-NOTIFICATIONS.md`.

The anon key is meant to be public; the database rules in `supabase-schema.sql` decide what it can do.
