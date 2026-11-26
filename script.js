/* =========================================================
   BAKESHOP ORDERING SYSTEM
   - Works fully offline in MOCK mode (data saved in localStorage)
   - Flip CONFIG.useSupabase = true and add your keys to go live
   ========================================================= */

/* ============ 1. CONFIG — edit these ============ */
const CONFIG = {
  shopName: 'Sweet Crumbs',
  currency: '₱',
  // Delivery is booked by you through a courier app. The rider fee is paid by the
  // customer directly to the rider, so the shop's own delivery fee is 0.
  courierName: 'Lalamove',
  deliveryFee: 0,                  // keep in sync with the SQL trigger
  deliveryNote: 'We book the rider for you. The rider fee depends on distance and is paid directly to the rider.',
  gcashName: 'Your Name',
  gcashNumber: '0917 000 0000',
  timeSlots: ['9:00 AM', '11:00 AM', '1:00 PM', '3:00 PM', '5:00 PM'],
  orderPrefix: 'SC',
  officeLabel: 'Office delivery',  // you bring the order to work (no delivery fee)

  useSupabase: true,               // live: data is saved in Supabase
  supabaseUrl: 'https://sscvzyscoolcyimdpvlw.supabase.co',
  supabaseAnonKey: 'sb_publishable_V3pm0C9JZOw6njno7AVRuQ_X7LAslni',  // public key; the database rules protect your data

  // Defaults for the Settings page (the owner changes these in Admin → Settings)
  accepting: true,
  closedMessage: "We're not taking orders right now. Please check back soon.",
  leadDays: 1,                     // 1 = orders are for tomorrow onwards
  cutoffTime: '',                  // e.g. '18:00' = after 6 PM, the earliest date moves one more day
  contactUrl: '',                  // Messenger / Viber link shown to customers
  officeEnabled: true,
  pickupEnabled: true,
  deliveryEnabled: true,

  // Demo-mode owner logins (ignored when using Supabase Auth — create real users in Supabase)
  mockAdmins: [
    { email: 'admin@bakery.com', password: 'admin123' },
    { email: 'partner@bakery.com', password: 'partner123' }
  ]
};

// Which page is this? index.html = customer shop, admin/index.html = owner back office
const APP = document.body.dataset.app === 'admin' ? 'admin' : 'shop';
const BASE = APP === 'admin' ? '../' : '';   // admin lives one folder down

// Data version: updates never delete your orders. Edit products in Admin → Products.
const DATA_VERSION = 6;

const STATUSES = [
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'baking', label: 'Baking' },
  { key: 'ready', label: 'Ready for pickup' },
  { key: 'out_for_delivery', label: 'Handed to rider' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' }
];
const statusLabel = k => (STATUSES.find(s => s.key === k) || { label: esc(k) }).label; // unknown values are escaped

/* ============ 2. SAMPLE MENU (mock seed) ============ */
// No starting menu: add your own products, prices, costs and photos in Admin → Products.
const SEED_PRODUCTS = [];

/* ============ 3. HELPERS ============ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => CONFIG.currency + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = n => (isFinite(n) ? (n * 100).toFixed(1) : '0.0') + '%';
const sum = (arr, fn) => arr.reduce((s, x) => s + Number(fn(x) || 0), 0);
const delay = (ms = 250) => new Promise(r => setTimeout(r, ms));
const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  // For real data: throw if the phone refused to save (storage full or blocked)
  save(k, v) { if (!this.set(k, v)) throw new Error('Could not save on this device (storage full or blocked). Make a backup now.'); }
};

function dateStr(d) { // local YYYY-MM-DD
  d = new Date(d);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function fmtDate(s) { return new Date(s + (s.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' }); }
function fmtDateTime(s) { return new Date(s).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
function timeAgo(s) {
  const m = Math.round((Date.now() - new Date(s)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.round(h / 24) + 'd ago';
}
function safeUrl(u) { // only allow real web links
  try { const x = new URL(String(u || '').trim()); return ['http:', 'https:'].includes(x.protocol) ? x.href : null; }
  catch { return null; }
}
// Product photos: allow full https links OR a file in your project folder (e.g. images/brownies.jpg)
function safeImageUrl(u) {
  const v = String(u || '').trim();
  if (/^[A-Za-z0-9_\-]+(\/[A-Za-z0-9_\-]+)*\.(jpe?g|png|webp|avif)$/i.test(v)) return v; // local file, no "..", no ":"
  return safeUrl(v);
}
const FULFILL_KEYS = ['office', 'pickup', 'delivery'];
const FULFILL = { get office() { return CONFIG.officeLabel; }, get pickup() { return 'Pickup'; }, get delivery() { return 'Delivery'; } };
const fulfillEnabled = k => !!CONFIG[k + 'Enabled'];
const fulfillLabel = o => esc(FULFILL_KEYS.includes(o.fulfillment) ? FULFILL[o.fulfillment] : o.fulfillment);
const whenText = o => `${o.schedule_date ? fmtDate(o.schedule_date) : 'No date'}${o.schedule_time ? ', ' + esc(o.schedule_time) : ''}`;
const isDateStr = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v));
const round2 = n => Math.round(Number(n) * 100) / 100;
/* ---- Settings (Admin → Settings). Saved in Supabase or on this phone in demo mode ---- */
const SETTING_KEYS = ['shopName', 'contactUrl', 'gcashName', 'gcashNumber', 'accepting', 'closedMessage',
  'timeSlots', 'leadDays', 'cutoffTime', 'officeEnabled', 'officeLabel', 'pickupEnabled', 'deliveryEnabled',
  'courierName', 'deliveryNote'];
const DEFAULT_SETTINGS = Object.fromEntries(SETTING_KEYS.map(k => [k, JSON.parse(JSON.stringify(CONFIG[k]))]));
// Only known keys, right types, sensible lengths — never trust stored data blindly
function cleanSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_SETTINGS;
  const str = (v, max, def) => (typeof v === 'string' ? v.trim().slice(0, max) : def);
  const bool = (v, def) => (typeof v === 'boolean' ? v : def);
  const slots = Array.isArray(r.timeSlots)
    ? r.timeSlots.map(t => String(t).trim().slice(0, 20)).filter(Boolean).slice(0, 12) : d.timeSlots;
  const lead = parseInt(r.leadDays, 10);
  return {
    shopName: str(r.shopName, 40, d.shopName) || d.shopName,
    contactUrl: safeUrl(r.contactUrl) || '',
    gcashName: str(r.gcashName, 60, d.gcashName),
    gcashNumber: str(r.gcashNumber, 20, d.gcashNumber),
    accepting: bool(r.accepting, d.accepting),
    closedMessage: str(r.closedMessage, 200, d.closedMessage),
    timeSlots: slots.length ? slots : d.timeSlots,
    leadDays: lead >= 0 && lead <= 30 ? lead : d.leadDays,
    cutoffTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(r.cutoffTime || '') ? r.cutoffTime : '',
    officeEnabled: bool(r.officeEnabled, d.officeEnabled),
    officeLabel: str(r.officeLabel, 30, d.officeLabel) || d.officeLabel,
    pickupEnabled: bool(r.pickupEnabled, d.pickupEnabled),
    deliveryEnabled: bool(r.deliveryEnabled, d.deliveryEnabled),
    courierName: str(r.courierName, 30, d.courierName) || d.courierName,
    deliveryNote: str(r.deliveryNote, 300, d.deliveryNote)
  };
}
function applySettings(raw) {
  Object.assign(CONFIG, cleanSettings(raw));
  const brand = $('#shopName');
  if (brand) brand.textContent = CONFIG.shopName;
  const mark = $('#brandMark');
  if (mark) mark.textContent = CONFIG.shopName.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.title = APP === 'admin' ? `${CONFIG.shopName} Admin` : `${CONFIG.shopName} · Order online`;
}
// Earliest date a customer may choose (lead days, plus one more day after the cutoff time)
function earliestDate() {
  const now = new Date();
  let lead = CONFIG.leadDays;
  if (CONFIG.cutoffTime) {
    const [h, m] = CONFIG.cutoffTime.split(':').map(Number);
    if (now.getHours() * 60 + now.getMinutes() >= h * 60 + m) lead += 1;
  }
  return dateStr(addDays(now, lead));
}
const shopOpen = () => CONFIG.accepting && FULFILL_KEYS.some(fulfillEnabled);

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return `${CONFIG.orderPrefix}-${c}`;
}

/* ============ 4. DATA LAYER — MOCK ============ */
const MockAPI = {
  async init() {
    // Ask the browser not to clear this site's data when the phone is low on space
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* not supported */ }
    // One-time fresh start (version 6): clears the old demo menu and test orders.
    // A copy is kept in 'bk_archive_v5' on this phone in case anything is needed later.
    if (!store.get('bk_fresh_v6')) {
      const old = { products: store.get('bk_products', []), orders: store.get('bk_orders', []), saved_at: new Date().toISOString() };
      if (old.products.length || old.orders.length) store.set('bk_archive_v5', old);
      ['bk_products', 'bk_orders', 'bk_cart', 'bk_my_orders', 'bk_customer', 'bk_last_backup'].forEach(k => {
        try { localStorage.removeItem(k); } catch { /* storage unavailable */ }
      });
      state.cart = {};
      store.set('bk_fresh_v6', true);
    }
    if (!store.get('bk_products')) {
      // Fresh install: starting menu, NO sample orders
      store.save('bk_products', SEED_PRODUCTS.map(p => ({ id: uid(), image_url: null, ...p, created_at: new Date().toISOString() })));
      store.set('bk_version', DATA_VERSION);
    } else if (store.get('bk_version') !== DATA_VERSION) {
      migrateProducts(); // safe update: only touches untouched demo placeholders, never orders
      store.set('bk_version', DATA_VERSION);
    }
    if (!Array.isArray(store.get('bk_orders'))) store.save('bk_orders', []);
  },
  async getProducts() { await delay(); return store.get('bk_products', []); },
  async saveProduct(p) {
    await delay();
    const list = store.get('bk_products', []);
    let saved;
    if (p.id) {
      const i = list.findIndex(x => x.id === p.id);
      saved = list[i] = { ...list[i], ...p };
    } else {
      saved = { ...p, id: uid(), created_at: new Date().toISOString() };
      list.push(saved);
    }
    store.save('bk_products', list);
    return saved;
  },
  async deleteProduct(id) {
    await delay();
    store.save('bk_products', store.get('bk_products', []).filter(p => p.id !== id));
  },
  // opts.manual = entered by the owner (any product, custom price per line, any date)
  async createOrder(o, opts = {}) {
    await delay(300);
    const manual = !!opts.manual;
    // Re-price from the product list (mirrors the Supabase trigger)
    const products = store.get('bk_products', []);
    const items = o.items.map(it => {
      const p = products.find(x => x.id === it.product_id && (manual || x.is_available));
      if (!p) throw new Error('An item in your cart is no longer available');
      const qty = parseInt(it.qty, 10);
      if (!(qty >= 1 && qty <= 99)) throw new Error('Invalid quantity');
      const price = manual && it.price !== undefined ? round2(it.price) : Number(p.price);
      if (!(price >= 0 && price <= 100000)) throw new Error('Invalid price');
      return { product_id: p.id, name: p.name, price, cost: Number(p.cost) || 0, qty };
    });
    const subtotal = round2(sum(items, i => i.price * i.qty));
    const delivery_fee = o.fulfillment === 'delivery' ? CONFIG.deliveryFee : 0;
    const list = store.get('bk_orders', []);
    let code = o.code;
    while (list.some(x => x.code === code)) code = makeCode(); // codes stay unique
    const status = manual && STATUSES.some(s => s.key === o.status) ? o.status : 'pending';
    const row = {
      ...o, code, id: uid(), items, subtotal, delivery_fee,
      total: round2(subtotal + delivery_fee),
      total_cost: round2(sum(items, i => i.cost * i.qty)),
      status, paid: !!o.paid, manual, created_at: new Date().toISOString()
    };
    list.unshift(row);
    store.save('bk_orders', list);
    return row;
  },
  async deleteOrder(id) { return this.deleteOrders([id]); },
  async deleteOrders(ids) {
    await delay(150);
    const gone = new Set(ids);
    store.save('bk_orders', store.get('bk_orders', []).filter(o => !gone.has(o.id)));
  },
  // Backup / restore (demo mode keeps data only on this phone)
  async exportAll() {
    return { app: 'sweet-crumbs-orders', data_version: DATA_VERSION, exported_at: new Date().toISOString(),
             products: store.get('bk_products', []), orders: store.get('bk_orders', []) };
  },
  async importAll(products, orders) {
    store.save('bk_products', products);
    store.save('bk_orders', orders);
    store.set('bk_version', DATA_VERSION);
  },
  async getOrders() { await delay(); return store.get('bk_orders', []); },
  async trackOrder(code) {
    await delay(400);
    return store.get('bk_orders', []).find(o => o.code === code.trim().toUpperCase()) || null;
  },
  async updateOrder(id, fields) {
    await delay(150);
    const list = store.get('bk_orders', []);
    const o = list.find(x => x.id === id);
    if (o) Object.assign(o, fields);
    store.save('bk_orders', list);
  },
  // Demo: another tab on this phone (e.g. the shop) saving an order counts as "live"
  subscribeOrders(cb) {
    this.unsubscribeOrders();
    this._onStorage = e => {
      if (e.key !== 'bk_orders' || !e.newValue) return;
      let before = [], after = [];
      try { before = JSON.parse(e.oldValue || '[]'); after = JSON.parse(e.newValue); } catch { return; }
      const old = new Set(before.map(o => o.id));
      after.filter(o => !old.has(o.id)).forEach(cb);
    };
    window.addEventListener('storage', this._onStorage);
  },
  unsubscribeOrders() { if (this._onStorage) window.removeEventListener('storage', this._onStorage); this._onStorage = null; },
  async getSettings() { return store.get('bk_settings', {}); },
  async saveSettings(s) { await delay(200); store.save('bk_settings', s); },
  // Demo logins: passwords changed in Settings are kept on this phone only
  _password(email) { const a = CONFIG.mockAdmins.find(x => x.email === email); return a ? store.get('bk_pw_' + email, a.password) : null; },
  async login(email, password) {
    await delay(400);
    email = email.trim().toLowerCase();
    const pw = this._password(email);
    if (pw !== null && password === pw) {
      store.set('bk_admin', true);
      store.set('bk_admin_email', email);
      return true;
    }
    throw new Error('Wrong email or password');
  },
  async logout() { store.set('bk_admin', false); store.set('bk_admin_email', null); },
  async isLoggedIn() { return store.get('bk_admin', false); },
  async currentEmail() { return store.get('bk_admin_email', null); },
  async resetPassword() { throw new Error('Password reset emails work once Supabase is connected.'); },
  async changePassword(current, next) {
    await delay(300);
    const email = store.get('bk_admin_email', null);
    if (!email || this._password(email) !== current) throw new Error('Current password is wrong');
    store.save('bk_pw_' + email, next);
  },
  async setNewPassword() { throw new Error('Password reset works once Supabase is connected.'); }
};

function migrateProducts() { /* nothing to change: your products and orders stay as they are */ }
// Sample orders made by the earlier demo were all created when its menu was set up,
// before you could place a real order. Real orders are always created later.
function sampleOrderIds(orders, products) {
  if (CONFIG.useSupabase) return [];
  const times = products.map(p => Date.parse(p.created_at)).filter(isFinite);
  if (!times.length) return [];
  const seededAt = Math.min(...times) + 5000;
  return orders.filter(o => !o.manual && Date.parse(o.created_at) <= seededAt).map(o => o.id);
}

/* ============ 5. DATA LAYER — SUPABASE ============ */
// Same function names as MockAPI, so the rest of the app doesn't change.
const PUBLIC_PRODUCT_COLS = 'id,name,category,description,price,image_url,is_available,created_at';

const SupabaseAPI = {
  db: null,
  async init() {
    if (!window.supabase) throw new Error('Supabase library did not load. Check your internet connection.');
    this.db = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
    // Reset-password emails bring the owner back here; Supabase then fires PASSWORD_RECOVERY
    this.db.auth.onAuthStateChange(event => {
      if (APP !== 'admin') return;
      if (event === 'PASSWORD_RECOVERY') showRecovery();
      if (event === 'SIGNED_OUT' && state.isAdmin) showAdmin();
    });
  },
  // Live new orders (needs Realtime on the orders table — see the SQL file). Owners only:
  // Realtime follows the same rules as reading, so customers never receive order data.
  subscribeOrders(cb) {
    this.unsubscribeOrders();
    this._chan = this.db.channel('orders-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, payload => cb(payload.new))
      .subscribe();
  },
  unsubscribeOrders() { if (this._chan) { this.db.removeChannel(this._chan); this._chan = null; } },
  async getSettings() {
    const { data, error } = await this.db.from('settings').select('data').eq('id', 1).maybeSingle();
    if (error) throw error;
    return (data && data.data) || {};
  },
  async saveSettings(s) {
    const { error } = await this.db.from('settings').upsert({ id: 1, data: s, updated_at: new Date().toISOString() });
    if (error) throw error;
  },
  async currentEmail() {
    const { data } = await this.db.auth.getSession();
    return (data && data.session && data.session.user.email) || null;
  },
  async resetPassword(email) {
    const { error } = await this.db.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  },
  async changePassword(current, next) {
    const email = await this.currentEmail();
    if (!email) throw new Error('Please log in again');
    const check = await this.db.auth.signInWithPassword({ email, password: current });
    if (check.error) throw new Error('Current password is wrong');
    const { error } = await this.db.auth.updateUser({ password: next });
    if (error) throw error;
  },
  async setNewPassword(next) {
    const { error } = await this.db.auth.updateUser({ password: next });
    if (error) throw error;
  },
  async getProducts() {
    // Customers only get public columns (cost is hidden); the owner gets everything
    const cols = (await this.isLoggedIn()) ? '*' : PUBLIC_PRODUCT_COLS;
    const { data, error } = await this.db.from('products').select(cols).order('category').order('name');
    if (error) throw error;
    return data;
  },
  async saveProduct(p) {
    const { id, created_at, ...fields } = p;
    const q = id
      ? this.db.from('products').update(fields).eq('id', id)
      : this.db.from('products').insert(fields);
    const { data, error } = await q.select().single();
    if (error) throw error;
    return data;
  },
  async deleteProduct(id) {
    const { error } = await this.db.from('products').delete().eq('id', id);
    if (error) throw error;
  },
  async createOrder(o, opts = {}) {
    // Totals and costs are recalculated by the database trigger.
    if (opts.manual) { // the logged-in owner may read the saved row back
      const { data, error } = await this.db.from('orders').insert({ ...o, manual: true }).select().single();
      if (error) throw error;
      return data;
    }
    const { error } = await this.db.from('orders').insert(o); // customers can't read orders, only insert
    if (error) throw error;
    return { ...o, created_at: new Date().toISOString() };
  },
  async getOrders() {
    const { data, error } = await this.db.from('orders').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  },
  async trackOrder(code) {
    const { data, error } = await this.db.rpc('track_order', { p_code: code.trim().toUpperCase() });
    if (error) throw error;
    return (data && data[0]) || null;
  },
  async deleteOrder(id) { return this.deleteOrders([id]); },
  async deleteOrders(ids) {
    const { error } = await this.db.from('orders').delete().in('id', ids);
    if (error) throw error;
  },
  async exportAll() {
    return { app: 'sweet-crumbs-orders', data_version: DATA_VERSION, exported_at: new Date().toISOString(),
             products: await this.getProducts(), orders: await this.getOrders() };
  },
  async importAll() { throw new Error('Restore is for demo mode. With Supabase, use its own backups.'); },
  async updateOrder(id, fields) { // e.g. { status } or { tracking_url }
    const { error } = await this.db.from('orders').update(fields).eq('id', id);
    if (error) throw error;
  },
  async login(email, password) {
    const { error } = await this.db.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return true;
  },
  async logout() { await this.db.auth.signOut(); },
  async isLoggedIn() {
    const { data } = await this.db.auth.getSession();
    return !!(data && data.session);
  }
};

const api = CONFIG.useSupabase ? SupabaseAPI : MockAPI;

/* ============ 6. APP STATE ============ */
const now = new Date();
const state = {
  products: [],
  orders: [],
  cart: store.get('bk_cart', {}),       // { productId: qty }
  category: 'All',
  search: '',
  view: 'shop',
  isAdmin: false,
  adminTab: 'dashboard',
  orderFilter: 'active',
  report: { from: dateStr(new Date(now.getFullYear(), now.getMonth(), 1)), to: dateStr(now) }
};

const loaderHTML = () => '<div class="loader"></div>';
const errorHTML = e => `<div class="error-box">${navigator.onLine === false
  ? 'You are offline. Connect to the internet and try again.' : esc(e.message || e)}</div>`;

/* ============ 7. UI UTILITIES ============ */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

let sheetMode = null, sheetTimer;
function openSheet(html, mode) {
  clearTimeout(sheetTimer);
  sheetMode = mode;
  $('#sheetContent').innerHTML = html;
  const s = $('#sheet');
  s.hidden = false;
  requestAnimationFrame(() => s.classList.add('open'));
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  $('#sheet').classList.remove('open');
  document.body.style.overflow = '';
  sheetMode = null;
  sheetTimer = setTimeout(() => { $('#sheet').hidden = true; }, 220);
}

function showView(name) {
  state.view = name;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  renderCartBar();
  updateBadge();
  window.scrollTo({ top: 0 });
  if (name === 'track') renderRecentOrders();
  if (name === 'shop') loadProducts();
}

/* ---- Top-right badge: customer name on shop side, "Admin" on admin side ---- */
function updateBadge() {
  const badge = $('#modeBadge');
  let text, cls;
  if (!badge) return;
  if (APP === 'admin') {
    text = state.isAdmin ? 'Admin' : 'Owner login';
    cls = state.isAdmin ? 'admin' : '';
  } else {
    const first = String(store.get('bk_customer', {}).name || '').trim().split(/\s+/)[0];
    text = first ? `Hi, ${first.slice(0, 16)}` : 'Guest';
    cls = first ? 'customer' : '';
  }
  badge.textContent = text;
  badge.className = 'mode-badge ' + cls;
  badge.title = CONFIG.useSupabase ? 'Live' : 'Demo mode: data is saved on this device only';
}

/* ============ 8. SHOP ============ */
async function loadProducts() {
  if (APP !== 'shop') { state.products = await api.getProducts(); return; }
  if (!state.products.length) $('#productGrid').innerHTML = loaderHTML();
  try {
    state.products = await api.getProducts();
    renderShop();
    renderCartBar();
  } catch (e) {
    $('#productGrid').innerHTML = errorHTML(e);
  }
}

const ICON = {
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>'
};
function toneClass(cat) {
  const c = String(cat || '').toLowerCase();
  return c.includes('savory') ? 't-savory' : c.includes('muffin') ? 't-muffins' : c.includes('sweet') ? 't-sweets' : 't-other';
}
// Elegant monogram tile used until you add real product photos (image_url)
function productThumb(p) {
  let img = safeImageUrl(p.image_url);
  if (img && !/^https?:/i.test(img)) img = BASE + img; // images/… lives next to the shop page
  return img
    ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="mono ${toneClass(p.category)}">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</span>`;
}
function stepper(id, qty) {
  return `<div class="stepper">
    <button data-dec="${esc(id)}" aria-label="Decrease">−</button>
    <span>${esc(qty)}</span>
    <button data-inc="${esc(id)}" aria-label="Increase">+</button>
  </div>`;
}
function productCard(p) {
  const qty = state.cart[p.id] || 0;
  return `<article class="product">
    <div class="thumb">${productThumb(p)}</div>
    <div class="product-body">
      <span class="tag">${esc(p.category)}</span>
      <h3>${esc(p.name)}</h3>
      <p class="desc">${esc(p.description)}</p>
      <div class="product-foot">
        <strong>${money(p.price)}</strong>
        ${!shopOpen() ? '' : qty ? stepper(p.id, qty) : `<button class="btn primary sm" data-add="${esc(p.id)}">Add</button>`}
      </div>
    </div>
  </article>`;
}

function renderShopHeader() {
  const notice = $('#shopNotice');
  if (notice) notice.innerHTML = shopOpen() ? '' :
    `<div class="notice closed-notice"><b>Online ordering is closed.</b> ${esc(CONFIG.closedMessage)}</div>`;
  const hero = $('#heroText');
  if (hero) {
    const first = earliestDate();
    const ways = FULFILL_KEYS.filter(fulfillEnabled).map(k => FULFILL[k].toLowerCase());
    hero.textContent = shopOpen()
      ? `Order now for ${first === dateStr(new Date()) ? 'today' : fmtDate(first)} onwards · ${ways.join(', ')}.`
      : 'The menu is open for browsing.';
  }
  const contact = $('#contactLink');
  if (contact) { contact.hidden = !CONFIG.contactUrl; if (CONFIG.contactUrl) contact.href = CONFIG.contactUrl; }
}
function renderShop() {
  if (!$('#productGrid')) return;
  renderShopHeader();
  const avail = state.products.filter(p => p.is_available);
  const cats = ['All', ...new Set(avail.map(p => p.category))];
  if (!cats.includes(state.category)) state.category = 'All';
  $('#categoryChips').innerHTML = cats.map(c =>
    `<button class="chip ${c === state.category ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  const q = state.search.trim().toLowerCase();
  const list = avail.filter(p =>
    (state.category === 'All' || p.category === state.category) &&
    (!q || `${p.name} ${p.description}`.toLowerCase().includes(q)));
  $('#productGrid').innerHTML = list.length ? list.map(productCard).join('')
    : `<p class="empty">${avail.length ? 'Nothing matches your search.' : 'The menu is being prepared. Please check back soon.'}</p>`;
}

/* ============ 9. CART ============ */
function cartLines() {
  return Object.entries(state.cart).map(([id, qty]) => {
    const p = state.products.find(x => x.id === id && x.is_available);
    return p ? { ...p, qty } : null;
  }).filter(Boolean);
}
const cartSubtotal = () => sum(cartLines(), l => l.price * l.qty);
const cartCount = () => sum(cartLines(), l => l.qty);

function changeQty(id, d) {
  const q = (state.cart[id] || 0) + d;
  if (q <= 0) delete state.cart[id]; else state.cart[id] = Math.min(q, 99);
  store.set('bk_cart', state.cart);
  renderShop();
  renderCartBar();
  if (sheetMode === 'cart') openCart();
}
function renderCartBar() {
  if (!$('#cartBar')) return;
  const n = shopOpen() ? cartCount() : 0;
  $('#cartBar').hidden = !(n > 0 && state.view === 'shop');
  $('#cartCount').textContent = n;
  $('#cartTotal').textContent = money(cartSubtotal());
}

function openCart() {
  const lines = cartLines();
  if (!lines.length) { closeSheet(); return; }
  openSheet(`
    <div class="sheet-head"><h2>Your order</h2><button class="icon-btn" data-action="close" aria-label="Close">${ICON.close}</button></div>
    <ul class="cart-list">
      ${lines.map(l => `<li>
        <div class="cart-thumb">${productThumb(l)}</div>
        <div class="cart-info"><b>${esc(l.name)}</b><small>${money(l.price)} each</small></div>
        ${stepper(l.id, l.qty)}
        <b class="line-total">${money(l.price * l.qty)}</b>
      </li>`).join('')}
    </ul>
    <div class="summary"><div class="summary-row total" style="border:0;margin:0;padding:0"><span>Subtotal</span><b>${money(cartSubtotal())}</b></div></div>
    <button class="btn primary block" data-action="checkout">Continue to checkout</button>`, 'cart');
}

/* ============ 10. CHECKOUT ============ */
function openCheckout() {
  const lines = cartLines();
  if (!lines.length) return toast('Your cart is empty');
  if (!shopOpen()) { closeSheet(); return toast("Sorry, we're not taking orders right now"); }
  const ways = FULFILL_KEYS.filter(fulfillEnabled);
  const sub = { office: 'Brought to work · free', pickup: 'Free', delivery: `via ${esc(CONFIG.courierName)} · rider fee separate` };
  const saved = store.get('bk_customer', {});
  const minDate = earliestDate();
  openSheet(`
    <div class="sheet-head"><h2>Checkout</h2><button class="icon-btn" data-action="close" aria-label="Close">${ICON.close}</button></div>
    <form id="checkoutForm" novalidate>
      <h3 class="form-section">Your details</h3>
      <label>Full name<input name="name" required maxlength="80" value="${esc(saved.name || '')}" placeholder="Juan Dela Cruz"></label>
      <label>Mobile number<input name="phone" type="tel" inputmode="tel" required maxlength="16" value="${esc(saved.phone || '')}" placeholder="09XX XXX XXXX"></label>

      <h3 class="form-section">How to get it</h3>
      <div class="radio-cards ${ways.length === 3 ? 'three' : ''}">
        ${ways.map((k, i) => `<label class="radio-card"><input type="radio" name="fulfillment" value="${k}" ${i === 0 ? 'checked' : ''}><span>${esc(FULFILL[k])}<small>${sub[k]}</small></span></label>`).join('')}
      </div>
      <div id="addressField" hidden>
        <div class="notice" style="margin-top:0">${esc(CONFIG.deliveryNote)}</div>
        <label>Delivery address<textarea name="address" maxlength="300" placeholder="House no., street, barangay, city, landmark">${esc(saved.address || '')}</textarea></label>
      </div>
      <div class="row">
        <label>Date<input name="date" type="date" min="${minDate}" value="${minDate}" required></label>
        <label>Time<select name="time">${CONFIG.timeSlots.map(t => `<option>${esc(t)}</option>`).join('')}</select></label>
      </div>

      <h3 class="form-section">Payment</h3>
      <div class="radio-cards">
        <label class="radio-card"><input type="radio" name="payment" value="gcash" checked><span>GCash<small>Send after ordering</small></span></label>
        <label class="radio-card"><input type="radio" name="payment" value="cash"><span>Cash<small>Pay on pickup/delivery</small></span></label>
      </div>
      <label>Notes (optional)<textarea name="notes" maxlength="500" placeholder="Allergies, dedication message, gate code…"></textarea></label>

      <div class="summary">
        <div class="summary-items">${lines.map(l => `${esc(l.qty)}× ${esc(l.name)}`).join('<br>')}</div>
        <div class="summary-row"><span>Subtotal</span><span>${money(cartSubtotal())}</span></div>
        <div class="summary-row"><span>Delivery</span><span id="feeOut">${money(0)}</span></div>
        <div class="summary-row total"><span>Total</span><b id="totalOut">${money(cartSubtotal())}</b></div>
      </div>
      <button class="btn primary block" type="submit" id="placeBtn">Place order</button>
    </form>`, 'checkout');
}

function updateCheckoutTotals() {
  const f = $('#checkoutForm');
  if (!f) return;
  const isDelivery = f.fulfillment.value === 'delivery';
  const fee = isDelivery ? CONFIG.deliveryFee : 0;
  $('#addressField').hidden = !isDelivery;
  $('#feeOut').textContent = isDelivery && !fee ? 'Paid to rider' : money(fee);
  $('#totalOut').textContent = money(cartSubtotal() + fee);
}

async function placeOrder(form) {
  const fd = new FormData(form);
  const name = (fd.get('name') || '').trim();
  const phone = (fd.get('phone') || '').replace(/[\s-]/g, '');
  const fulfillment = fd.get('fulfillment');
  const address = (fd.get('address') || '').trim();
  const date = fd.get('date');
  const lines = cartLines();
  if (!shopOpen()) return toast("Sorry, we're not taking orders right now");
  if (!FULFILL_KEYS.includes(fulfillment) || !fulfillEnabled(fulfillment)) return toast('Please choose how to get your order');

  if (!lines.length) return toast('Your cart is empty');
  if (name.length < 2 || name.length > 80) return toast('Please enter your name (2–80 characters)');
  if (address.length > 300) return toast('Address is too long');
  if ((fd.get('notes') || '').length > 500) return toast('Notes are too long (max 500 characters)');
  if (!CONFIG.timeSlots.includes(fd.get('time'))) return toast('Please choose a time slot');
  if (!/^(09|\+639)\d{9}$/.test(phone)) return toast('Enter a valid PH mobile number (09XXXXXXXXX)');
  if (fulfillment === 'delivery' && address.length < 8) return toast('Please enter your full delivery address');
  if (!isDateStr(date) || date < earliestDate()) return toast(`Please choose ${fmtDate(earliestDate())} or later`);

  const subtotal = cartSubtotal();
  const fee = fulfillment === 'delivery' ? CONFIG.deliveryFee : 0;
  const order = {
    code: makeCode(),
    customer_name: name,
    phone,
    address: fulfillment === 'delivery' ? address : null,
    fulfillment,
    schedule_date: date,
    schedule_time: fd.get('time'),
    payment_method: fd.get('payment'),
    notes: (fd.get('notes') || '').trim() || null,
    items: lines.map(l => ({ product_id: l.id, name: l.name, price: l.price, qty: l.qty })),
    subtotal,
    delivery_fee: fee,
    total: subtotal + fee,
    status: 'pending'
  };

  const btn = $('#placeBtn');
  btn.disabled = true;
  btn.textContent = 'Placing order…';
  try {
    const saved = await api.createOrder(order);
    store.set('bk_customer', { name, phone, address });
    updateBadge();
    const mine = store.get('bk_my_orders', []);
    store.set('bk_my_orders', [saved.code, ...mine.filter(c => c !== saved.code)].slice(0, 5));
    state.cart = {};
    store.set('bk_cart', {});
    renderShop();
    renderCartBar();
    openSuccess(saved);
  } catch (e) {
    toast('Could not place order: ' + (e.message || e));
    btn.disabled = false;
    btn.textContent = 'Place order';
  }
}

function openSuccess(o) {
  openSheet(`
    <div class="success">
      <div class="big-check">${ICON.check}</div>
      <h2>Thank you</h2>
      <p class="muted">Your order has been received, ${esc(o.customer_name.split(' ')[0])}. Keep this code to track it:</p>
      <div class="order-code">${esc(o.code)} <button class="icon-btn" data-action="copy-code" data-code="${esc(o.code)}" aria-label="Copy">${ICON.copy}</button></div>
      <p class="muted">${fulfillLabel(o)}: <b>${whenText(o)}</b></p>
      ${o.payment_method === 'gcash' ? `
        <div class="notice"><b>GCash payment.</b> Please send <b>${money(o.total)}</b> to <b>${esc(CONFIG.gcashName)}</b> (${esc(CONFIG.gcashNumber)}) and put <b>${esc(o.code)}</b> in the message. We'll confirm your order once payment is received.</div>`
        : `<div class="notice">Please prepare <b>${money(o.total)}</b> when you receive your order.</div>`}
      ${o.fulfillment === 'delivery' ? `<div class="notice">We'll book a ${esc(CONFIG.courierName)} rider for your schedule. Once your order is handed to the rider, a live tracking link will appear when you track this order. The rider fee is paid directly to the rider.</div>` : ''}
      <div class="btn-row">
        <button class="btn ghost" data-action="close">Keep shopping</button>
        <button class="btn primary" data-action="track-code" data-code="${esc(o.code)}">Track order</button>
      </div>
    </div>`, 'success');
}

/* ============ 11. TRACKING ============ */
function renderRecentOrders() {
  const mine = store.get('bk_my_orders', []);
  $('#recentOrders').innerHTML = mine.length
    ? `<div class="recent">Your recent orders: ${mine.map(c => `<button class="chip" data-action="track-code" data-code="${esc(c)}">${esc(c)}</button>`).join('')}</div>`
    : '';
}

async function trackOrder(code) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return;
  if (!/^[A-Z]{1,5}-[A-Z0-9]{6}$/.test(code)) {
    $('#trackResult').innerHTML = `<div class="card"><b>That doesn't look like an order code.</b><p class="muted">It should look like ${esc(CONFIG.orderPrefix)}-XXXXXX.</p></div>`;
    return;
  }
  $('#trackCode').value = code;
  $('#trackResult').innerHTML = loaderHTML();
  try {
    const o = await api.trackOrder(code);
    renderTracking(o);
  } catch (e) {
    $('#trackResult').innerHTML = errorHTML(e);
  }
}

function renderTracking(o) {
  if (!o) {
    $('#trackResult').innerHTML = `<div class="card"><b>No order found.</b><p class="muted">Double-check the code — it looks like ${esc(CONFIG.orderPrefix)}-XXXXXX.</p></div>`;
    return;
  }
  const steps = o.fulfillment === 'delivery'
    ? ['pending', 'confirmed', 'baking', 'out_for_delivery', 'completed']
    : ['pending', 'confirmed', 'baking', 'ready', 'completed'];
  const idx = steps.indexOf(o.status);
  const timeline = o.status === 'cancelled'
    ? `<div class="notice bad">This order was cancelled. Please message us if you have questions.</div>`
    : `<ol class="timeline">${steps.map((s, i) =>
        `<li class="${i < idx || (i === idx && s === 'completed') ? 'done' : i === idx ? 'current' : ''}">${statusLabel(s)}</li>`).join('')}</ol>`;

  $('#trackResult').innerHTML = `
    <div class="card">
      <div class="section-head" style="margin:0">
        <h3 style="font-family:monospace">${esc(o.code)}</h3>
        <span class="pill s-${esc(o.status)}">${statusLabel(o.status)}</span>
      </div>
      ${timeline}
      <dl class="kv">
        <dt>Name</dt><dd>${esc(o.customer_name)}</dd>
        <dt>${fulfillLabel(o)}</dt><dd>${whenText(o)}</dd>
        <dt>Total</dt><dd>${money(o.total)}</dd>
        <dt>Ordered</dt><dd>${fmtDateTime(o.created_at)}</dd>
      </dl>
      ${riderBlock(o)}
      ${o.items ? `<ul class="order-items" style="margin-top:12px">${o.items.map(i => `<li><span>${esc(i.qty)}× ${esc(i.name)}</span><span>${money(i.price * i.qty)}</span></li>`).join('')}</ul>` : ''}
    </div>`;
}

function riderBlock(o) {
  if (o.fulfillment !== 'delivery' || o.status === 'cancelled') return '';
  const url = safeUrl(o.tracking_url);
  if (url) {
    return `<a class="btn primary block track-rider" href="${esc(url)}" target="_blank" rel="noopener">${ICON.pin} Track rider on ${esc(CONFIG.courierName)}</a>`;
  }
  if (o.status === 'completed') return '';
  return `<p class="rider-wait">Your rider will be booked through ${esc(CONFIG.courierName)} on your scheduled time. The live tracking link will appear here.</p>`;
}

/* ============ 12. ADMIN ============ */
async function showAdmin() {
  if (APP !== 'admin' || state.recovering) return;
  $('#loginHint').innerHTML = CONFIG.useSupabase
    ? 'Use the owner account created in Supabase → Authentication → Users.'
    : `Demo mode logins: <b>${esc(CONFIG.mockAdmins[0].email)}</b> / <b>${esc(CONFIG.mockAdmins[0].password)}</b> or <b>${esc(CONFIG.mockAdmins[1].email)}</b> / <b>${esc(CONFIG.mockAdmins[1].password)}</b>`;
  let logged = false;
  try { logged = await api.isLoggedIn(); } catch (e) { showAdminError(e); }
  state.isAdmin = !!logged;
  state.adminEmail = logged ? await api.currentEmail().catch(() => null) : null;
  updateBadge();
  $('#recoveryCard').hidden = true;
  $('#adminLogin').hidden = logged;
  $('#adminPanel').hidden = !logged;
  if (!logged) stopLiveOrders();
  if (logged) {
    $('#adminContent').innerHTML = loaderHTML();
    try {
      await refreshAdminData();
      renderAdminTab();
      startLiveOrders();
    } catch (e) {
      $('#adminContent').innerHTML = errorHTML(e);
    }
  }
}
// Startup problems on the admin page are shown on the login card (the panel is hidden then)
function showAdminError(e) {
  const card = $('#adminLogin');
  if (!card) return;
  card.hidden = false;
  let box = $('#adminError');
  if (!box) { box = document.createElement('div'); box.id = 'adminError'; card.prepend(box); }
  box.innerHTML = `<div class="error-box" style="margin-bottom:14px">Can't connect: ${esc(e && e.message ? e.message : e)}</div>`;
}
// Opened from a password-reset email
function showRecovery() {
  state.recovering = true;
  $('#adminLogin').hidden = true;
  $('#adminPanel').hidden = true;
  $('#recoveryCard').hidden = false;
}
// Simple brute-force brake on this device (Supabase also rate-limits logins)
const loginGuard = {
  check() {
    const until = store.get('bk_login_lock', 0);
    if (Date.now() < until) throw new Error(`Too many attempts. Try again in ${Math.ceil((until - Date.now()) / 1000)} seconds.`);
  },
  fail() {
    const n = store.get('bk_login_fails', 0) + 1;
    store.set('bk_login_fails', n);
    if (n >= 5) { store.set('bk_login_lock', Date.now() + 60000 * Math.min(10, n - 4)); }
  },
  ok() { store.set('bk_login_fails', 0); store.set('bk_login_lock', 0); }
};
async function refreshAdminData() {
  const [orders, products] = await Promise.all([api.getOrders(), api.getProducts()]);
  state.orders = orders;
  state.products = products;
}
function renderAdminTab() {
  $$('.tab[data-tab]').forEach(t => t.classList.toggle('active', t.dataset.tab === state.adminTab));
  const r = { dashboard: renderDashboard, orders: renderOrders, products: renderProducts, reports: renderReports, settings: renderSettings, data: renderData }[state.adminTab];
  $('#adminContent').innerHTML = r();
}

/* ---- Accounting helpers ---- */
const validOrders = list => list.filter(o => o.status !== 'cancelled');
const isOpen = o => !['completed', 'cancelled'].includes(o.status);
// A sale belongs to the day it is handed over (delivery/pickup date), like revenue recognition
const saleDate = o => o.schedule_date || dateStr(o.created_at);
const unpaidOrders = list => validOrders(list).filter(o => !o.paid);
const costMissing = () => state.products.some(p => p.is_available && !(Number(p.cost) > 0));
function bakingList() {
  const today = dateStr(new Date());
  const byDate = {};
  state.orders.filter(o => isOpen(o) && o.schedule_date).forEach(o => {
    const d = byDate[o.schedule_date] || (byDate[o.schedule_date] = { orders: 0, items: {} });
    d.orders++;
    (o.items || []).forEach(i => { d.items[i.name] = (d.items[i.name] || 0) + Number(i.qty); });
  });
  return Object.keys(byDate).sort().map(date => ({ date, overdue: date < today, ...byDate[date] }));
}
function productBreakdown(orders) {
  const map = {};
  orders.forEach(o => (o.items || []).forEach(i => {
    const k = i.product_id || i.name;
    const row = map[k] || (map[k] = { name: i.name, qty: 0, sales: 0, cogs: 0 });
    row.qty += Number(i.qty);
    row.sales += Number(i.price) * Number(i.qty);
    row.cogs += Number(i.cost || 0) * Number(i.qty);
  }));
  return Object.values(map).sort((a, b) => b.sales - a.sales);
}

/* ---- Dashboard ---- */
function renderDashboard() {
  const today = dateStr(new Date());
  const month = today.slice(0, 7);
  const all = state.orders;
  const open = all.filter(isOpen);
  const unpaid = unpaidOrders(all);
  const monthValid = validOrders(all).filter(o => saleDate(o).slice(0, 7) === month);
  const sales = sum(monthValid, o => o.subtotal);
  const cogs = sum(monthValid, o => o.total_cost);
  const gp = sales - cogs;
  const top = productBreakdown(monthValid).slice(0, 5);
  const bake = bakingList();
  const samples = sampleOrderIds(all, state.products).length;
  const last = store.get('bk_last_backup', null);
  const backupDue = !CONFIG.useSupabase && all.length && (!last || Date.now() - Date.parse(last) > 7 * 864e5);

  return `
    ${samples ? `<div class="notice bad">This phone still has <b>${samples} sample orders</b> from the earlier demo. Remove them in <button class="link-btn" data-tab="data">Data</button> so your reports only show real orders.</div>` : ''}
    ${backupDue ? `<div class="notice">${last ? 'Your last backup was over a week ago.' : 'You have no backup yet.'} Your orders are saved only on this phone. <button class="link-btn" data-action="backup">Download a backup</button></div>` : ''}
    ${shopOpen() ? '' : `<div class="notice bad">Online ordering is <b>OFF</b>. Customers can browse but not order. <button class="link-btn" data-tab="settings">Change in Settings</button></div>`}
    <div class="section-head" style="margin-top:0"><h3>Overview</h3><button class="btn primary sm" data-action="new-order">${ICON.plus} New order</button></div>
    <div class="stats">
      <div class="stat"><small>Open orders</small><b>${open.length}</b></div>
      <div class="stat"><small>Unpaid</small><b>${money(sum(unpaid, o => o.total))}</b><em class="${unpaid.length ? 'warn' : ''}">${unpaid.length} order${unpaid.length === 1 ? '' : 's'}</em></div>
      <div class="stat"><small>Sales this month</small><b>${money(sales)}</b></div>
      <div class="stat dark"><small>Gross profit</small><b>${money(gp)}</b><em>${pct(sales ? gp / sales : 0)} margin</em></div>
    </div>
    ${costMissing() ? `<p class="hint" style="margin:-8px 0 18px">Some products have no unit cost yet, so gross profit is overstated. Set costs in <button class="link-btn" data-tab="products">Products</button>.</p>` : ''}

    <div class="section-head"><h3>Baking list</h3><button class="btn ghost sm" data-tab="orders">All orders</button></div>
    <div class="list" style="margin-bottom:18px">
      ${bake.length ? bake.map(d => `
        <div class="bake-day ${d.overdue ? 'overdue' : ''}">
          <div class="bake-head"><b>${d.date === today ? 'Today' : fmtDate(d.date)}</b><small>${d.orders} order${d.orders === 1 ? '' : 's'}${d.overdue ? ' · past date, still open' : ''}</small></div>
          <ul>${Object.entries(d.items).map(([n, q]) => `<li><span class="bake-qty">${esc(q)}</span> ${esc(n)}</li>`).join('')}</ul>
        </div>`).join('') : '<p class="muted">Nothing to bake. Open orders will show here, grouped by date.</p>'}
    </div>

    <div class="section-head"><h3>Best sellers this month</h3></div>
    <div class="list">
      ${top.length ? top.map((p, i) => `
        <div class="list-row">
          <span class="rank">${i + 1}</span>
          <div class="grow"><b>${esc(p.name)}</b><small>${p.qty} sold · GP ${pct(p.sales ? (p.sales - p.cogs) / p.sales : 0)}</small></div>
          <b>${money(p.sales)}</b>
        </div>`).join('') : '<p class="muted">No sales yet this month.</p>'}
    </div>`;
}

/* ---- Orders ---- */
function renderOrders() {
  const filters = [['active', 'Active'], ['unpaid', 'Unpaid'], ...STATUSES.map(s => [s.key, s.label]), ['all', 'All']];
  const f = state.orderFilter;
  const match = (o, k) => k === 'all' ? true : k === 'active' ? isOpen(o) : k === 'unpaid' ? (o.status !== 'cancelled' && !o.paid) : o.status === k;
  const list = state.orders.filter(o => match(o, f))
    .sort((a, b) => (saleDate(a) + (a.schedule_time || '')).localeCompare(saleDate(b) + (b.schedule_time || '')) * (f === 'all' || f === 'completed' ? -1 : 1));
  const count = k => state.orders.filter(o => match(o, k)).length;

  return `
    <div class="section-head" style="margin-top:0"><h3>${list.length} order${list.length === 1 ? '' : 's'}</h3><button class="btn primary sm" data-action="new-order">${ICON.plus} New order</button></div>
    <div class="chips" style="padding-top:0">
      ${filters.map(([k, l]) => `<button class="chip ${k === f ? 'active' : ''}" data-filter="${k}">${l} (${count(k)})</button>`).join('')}
    </div>
    <div class="list orders-grid">
      ${list.length ? list.map(orderCard).join('') : '<p class="muted">No orders here.</p>'}
    </div>`;
}
function orderCard(o) {
  return `
    <div class="order-card">
      <div class="order-top">
        <div><span class="code">${esc(o.code)}</span><small>${o.manual ? 'Entered by you' : 'Online order'} · ${timeAgo(o.created_at)}</small></div>
        <span class="pill s-${esc(o.status)}">${statusLabel(o.status)}</span>
      </div>
      <div class="order-meta">
        <div><b>${esc(o.customer_name)}</b>${o.phone ? ` · <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>` : ''}</div>
        <div><span>${fulfillLabel(o)}</span> ${whenText(o)}</div>
        ${o.address ? `<div><span>Address</span> ${esc(o.address)}</div>` : ''}
        <div><span>Payment</span> ${o.payment_method === 'gcash' ? 'GCash' : 'Cash'}
          <button class="paid-pill ${o.paid ? 'paid' : 'unpaid'}" data-action="toggle-paid" data-id="${esc(o.id)}" ${o.status === 'cancelled' ? 'disabled' : ''}>${o.paid ? 'Paid' : 'Unpaid · tap when paid'}</button></div>
        ${o.notes ? `<div><span>Notes</span> ${esc(o.notes)}</div>` : ''}
      </div>
      <ul class="order-items">
        ${(o.items || []).map(i => `<li><span>${esc(i.qty)}× ${esc(i.name)}</span><span>${money(i.price * i.qty)}</span></li>`).join('')}
        ${Number(o.delivery_fee) ? `<li><span class="muted">Delivery fee</span><span>${money(o.delivery_fee)}</span></li>` : ''}
      </ul>
      ${o.fulfillment === 'delivery' && o.status !== 'cancelled' ? `
      <div class="rider-box">
        <label class="field">${esc(CONFIG.courierName)} tracking link
          <input type="url" inputmode="url" data-track-input="${esc(o.id)}" maxlength="500" value="${esc(o.tracking_url || '')}" placeholder="Paste the rider share link">
        </label>
        <div class="btn-row">
          <button class="btn ghost sm" data-action="copy-booking" data-id="${esc(o.id)}">${ICON.copy} Copy for booking</button>
          <button class="btn primary sm" data-action="save-tracking" data-id="${esc(o.id)}">${ICON.link} Save link</button>
        </div>
      </div>` : ''}
      <div class="order-foot">
        <b>${money(o.total)}</b>
        <div class="foot-actions">
          <button class="icon-btn" data-action="delete-order" data-id="${esc(o.id)}" aria-label="Delete order" title="Delete order">${ICON.trash}</button>
          <select data-status-for="${esc(o.id)}" aria-label="Order status">
            ${STATUSES.map(s => `<option value="${s.key}" ${s.key === o.status ? 'selected' : ''}>${s.label}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>`;
}

/* ---- Products ---- */
function renderProducts() {
  const list = [...state.products].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return `
    <div class="section-head">
      <h3>${list.length} products</h3>
      <button class="btn primary sm" data-action="add-product">${ICON.plus} Add product</button>
    </div>
    <div class="list">
      ${list.map(p => {
        const m = p.price ? (p.price - (p.cost || 0)) / p.price : 0;
        return `
        <div class="list-row prod-row ${p.is_available ? '' : 'off'}">
          <div class="thumb-sm">${productThumb(p)}</div>
          <div class="grow">
            <b>${esc(p.name)}</b>
            <small>${esc(p.category)} · ${money(p.price)} · ${Number(p.cost) > 0 ? `cost ${money(p.cost)} · <span class="${m >= .4 ? 'margin-good' : 'margin-low'}">${pct(m)}</span>` : '<span class="margin-low">cost not set</span>'}</small>
          </div>
          <div class="prod-actions">
            <label class="switch" title="Available"><input type="checkbox" data-avail="${esc(p.id)}" ${p.is_available ? 'checked' : ''}><span></span></label>
            <button class="icon-btn" data-action="edit-product" data-id="${esc(p.id)}" aria-label="Edit">${ICON.edit}</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

function openProductForm(id) {
  const p = state.products.find(x => x.id === id) || { name: '', category: '', description: '', price: '', cost: '', image_url: '', is_available: true };
  const cats = [...new Set(state.products.map(x => x.category))];
  openSheet(`
    <div class="sheet-head"><h2>${id ? 'Edit product' : 'New product'}</h2><button class="icon-btn" data-action="close" aria-label="Close">${ICON.close}</button></div>
    <form id="productForm" data-id="${esc(id || '')}">
      <label>Name<input name="name" required maxlength="80" value="${esc(p.name)}" placeholder="e.g. Ube Cheese Muffins"></label>
      <label>Category<input name="category" list="catList" required maxlength="40" value="${esc(p.category)}" placeholder="Savory, Muffins, Sweets…"></label>
      <datalist id="catList">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Description<textarea name="description" maxlength="400">${esc(p.description || '')}</textarea></label>
      <div class="row">
        <label>Selling price (${CONFIG.currency})<input name="price" type="number" min="0" step="0.01" required value="${esc(p.price)}"></label>
        <label>Unit cost (${CONFIG.currency})<input name="cost" type="number" min="0" step="0.01" required value="${esc(p.cost)}"></label>
      </div>
      <div class="margin-box" id="marginOut"></div>
      <label>Photo (optional)<input name="image_url" type="text" maxlength="500" value="${esc(p.image_url || '')}" placeholder="images/brownies.jpg or https://…"></label>
      <label class="check"><input type="checkbox" name="is_available" ${p.is_available ? 'checked' : ''}> Available for ordering</label>
      <div class="btn-row" style="margin-top:14px">
        ${id ? `<button type="button" class="btn danger" data-action="delete-product" data-id="${esc(id)}">Delete</button>` : ''}
        <button type="submit" class="btn primary">Save product</button>
      </div>
    </form>`, 'product');
  updateMarginPreview();
}
function updateMarginPreview() {
  const f = $('#productForm');
  if (!f) return;
  const price = Number(f.price.value) || 0;
  const cost = Number(f.cost.value) || 0;
  const gp = price - cost;
  const m = price ? gp / price : 0;
  const markup = cost ? gp / cost : 0;
  $('#marginOut').innerHTML = `Gross profit per unit: <b>${money(gp)}</b><br>
    Margin: <b class="${m >= .4 ? 'margin-good' : 'margin-low'}">${pct(m)}</b> · Markup on cost: <b>${pct(markup)}</b>`;
}
async function saveProductForm(form) {
  const fd = new FormData(form);
  const p = {
    name: fd.get('name').trim(),
    category: fd.get('category').trim(),
    description: fd.get('description').trim(),
    price: Number(fd.get('price')),
    cost: Number(fd.get('cost')),
    image_url: fd.get('image_url').trim() || null,
    is_available: form.is_available.checked
  };
  if (form.dataset.id) p.id = form.dataset.id;
  if (!p.name || !p.category) return toast('Name and category are required');
  if (p.image_url && !safeImageUrl(p.image_url)) return toast('Use an https:// link or a file like images/brownies.jpg');
  if (!isFinite(p.price) || !isFinite(p.cost)) return toast('Enter valid numbers for price and cost');
  if (p.price < 0 || p.cost < 0) return toast('Price and cost must be positive');
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    await api.saveProduct(p);
    await refreshAdminData();
    renderAdminTab();
    closeSheet();
    toast('Product saved');
  } catch (e) {
    toast('Save failed: ' + (e.message || e));
    btn.disabled = false;
  }
}

/* ---- Reports ---- */
function reportOrders() {
  const { from, to } = state.report;
  return validOrders(state.orders).filter(o => {
    const d = saleDate(o);
    return d >= from && d <= to;
  });
}
function renderReports() {
  const orders = reportOrders();
  const sales = sum(orders, o => o.subtotal);
  const delivery = sum(orders, o => o.delivery_fee);
  const cogs = sum(orders, o => o.total_cost);
  const gp = sales - cogs;
  const rows = productBreakdown(orders);
  const byPay = ['gcash', 'cash'].map(k => ({ k, n: orders.filter(o => o.payment_method === k).length, amt: sum(orders.filter(o => o.payment_method === k), o => o.total) }));
  const cancelled = state.orders.filter(o => o.status === 'cancelled' && saleDate(o) >= state.report.from && saleDate(o) <= state.report.to).length;
  const unpaid = orders.filter(o => !o.paid);
  const nf = k => orders.filter(o => o.fulfillment === k).length;

  return `
    <div class="card">
      <div class="row">
        <label class="field">From<input type="date" data-report="from" value="${esc(state.report.from)}"></label>
        <label class="field">To<input type="date" data-report="to" value="${esc(state.report.to)}"></label>
      </div>
      <div class="btn-row">
        <button class="btn ghost sm" data-range="month">This month</button>
        <button class="btn ghost sm" data-range="last">Last month</button>
        <button class="btn ghost sm" data-range="7">Last 7 days</button>
      </div>
    </div>

    <div class="card pnl">
      <h3 style="margin-bottom:10px">Income summary</h3>
      <div class="summary-row"><span>Product sales</span><b>${money(sales)}</b></div>
      <div class="summary-row"><span>Less: Cost of goods sold</span><span>(${money(cogs)})</span></div>
      <div class="summary-row total"><span>Gross profit</span><b>${money(gp)}</b></div>
      <div class="summary-row sub"><span>Gross margin</span><span>${pct(sales ? gp / sales : 0)}</span></div>
      ${delivery ? `<div class="summary-row" style="margin-top:8px"><span>Delivery fees collected</span><span>${money(delivery)}</span></div>` : ''}
      <div class="summary-row"${delivery ? '' : ' style="margin-top:8px"'}><span>Office / pickup / delivery</span><span>${nf('office')} / ${nf('pickup')} / ${nf('delivery')}</span></div>
      <div class="summary-row"><span>Orders (excl. cancelled)</span><span>${orders.length}</span></div>
      <div class="summary-row"><span>Average order value</span><span>${money(orders.length ? (sales + delivery) / orders.length : 0)}</span></div>
      <div class="summary-row"><span>Cancelled orders</span><span>${cancelled}</span></div>
      ${byPay.map(p => `<div class="summary-row sub"><span>${p.k === 'gcash' ? 'GCash' : 'Cash'} (${p.n})</span><span>${money(p.amt)}</span></div>`).join('')}
      <div class="summary-row"><span>Still unpaid (${unpaid.length})</span><span class="${unpaid.length ? 'margin-low' : ''}">${money(sum(unpaid, o => o.total))}</span></div>
      <p class="hint" style="margin-top:12px">Orders are counted on their pickup/delivery date.${costMissing() ? ' Some products have no unit cost yet, so COGS is understated.' : ''}</p>
    </div>

    <div class="section-head"><h3>Sales by product</h3><button class="btn primary sm" data-action="export-csv">${ICON.download} Export CSV</button></div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Product</th><th>Qty</th><th>Sales</th><th>COGS</th><th>Gross profit</th><th>Margin</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map(r => `<tr>
            <td>${esc(r.name)}</td><td>${r.qty}</td><td>${money(r.sales)}</td><td>${money(r.cogs)}</td>
            <td>${money(r.sales - r.cogs)}</td><td>${pct(r.sales ? (r.sales - r.cogs) / r.sales : 0)}</td></tr>`).join('')
            : '<tr><td colspan="6" style="text-align:center">No sales in this period</td></tr>'}
        </tbody>
        <tfoot><tr><td>Total</td><td>${sum(rows, r => r.qty)}</td><td>${money(sales)}</td><td>${money(cogs)}</td><td>${money(gp)}</td><td>${pct(sales ? gp / sales : 0)}</td></tr></tfoot>
      </table>
    </div>`;
}
function setRange(kind) {
  const d = new Date();
  if (kind === 'month') state.report = { from: dateStr(new Date(d.getFullYear(), d.getMonth(), 1)), to: dateStr(d) };
  if (kind === 'last') state.report = { from: dateStr(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: dateStr(new Date(d.getFullYear(), d.getMonth(), 0)) };
  if (kind === '7') state.report = { from: dateStr(addDays(d, -6)), to: dateStr(d) };
  renderAdminTab();
}
function exportCSV() {
  const orders = reportOrders();
  if (!orders.length) return toast('No orders in this period');
  const head = ['Order code', 'Sale date', 'Time', 'Customer', 'Phone', 'Fulfillment', 'Payment', 'Paid', 'Status', 'Items', 'Product sales', 'Delivery fee', 'Total', 'COGS', 'Gross profit', 'Entered', 'Rider tracking link'];
  const rows = orders.map(o => [
    o.code, saleDate(o), o.schedule_time || '', o.customer_name, o.phone || '', o.fulfillment,
    o.payment_method, o.paid ? 'Yes' : 'No', o.status,
    (o.items || []).map(i => `${i.qty}x ${i.name} @ ${i.price}`).join('; '),
    o.subtotal, o.delivery_fee, o.total, o.total_cost, round2(Number(o.subtotal) - Number(o.total_cost)),
    fmtDateTime(o.created_at), o.tracking_url || ''
  ]);
  const cell = v => {
    let t = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; // block spreadsheet formula injection
    return `"${t.replace(/"/g, '""')}"`;
  };
  const csv = [head, ...rows].map(r => r.map(cell).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sales_${state.report.from}_to_${state.report.to}.csv`.replace(/[^\w.-]/g, '_');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---- Manual order entry (Viber / in person) ---- */
function openManualOrder() {
  const prods = [...state.products].sort((a, b) => (b.is_available - a.is_available) || a.name.localeCompare(b.name));
  if (!prods.length) return toast('Add a product first');
  const tomorrow = dateStr(addDays(new Date(), 1));
  openSheet(`
    <div class="sheet-head"><h2>New order</h2><button class="icon-btn" data-action="close" aria-label="Close">${ICON.close}</button></div>
    <form id="manualForm" novalidate>
      <h3 class="form-section">Customer</h3>
      <label>Name<input name="name" required maxlength="80" placeholder="e.g. Ana from Accounting"></label>
      <label>Mobile (optional)<input name="phone" type="tel" inputmode="tel" maxlength="16" placeholder="09XX XXX XXXX"></label>

      <h3 class="form-section">Items</h3>
      <div class="mi-head"><span>Product</span><span>Qty</span><span>Price each</span></div>
      ${prods.map(p => `
        <div class="mi-row">
          <div class="mi-name"><b>${esc(p.name)}</b>${p.is_available ? '' : '<small>Hidden from menu</small>'}</div>
          <input type="number" name="qty_${esc(p.id)}" data-mi-qty="${esc(p.id)}" min="0" max="99" step="1" inputmode="numeric" placeholder="0" aria-label="Quantity of ${esc(p.name)}">
          <input type="number" name="price_${esc(p.id)}" data-mi-price="${esc(p.id)}" min="0" max="100000" step="0.01" inputmode="decimal" value="${esc(p.price)}" aria-label="Price of ${esc(p.name)}">
        </div>`).join('')}
      <div class="summary"><div class="summary-row total" style="border:0;margin:0;padding:0"><span>Total</span><b id="manualTotal">${money(0)}</b></div></div>

      <h3 class="form-section">Handoff</h3>
      <div class="radio-cards three">
        <label class="radio-card"><input type="radio" name="fulfillment" value="office" checked><span>${esc(CONFIG.officeLabel)}<small>Free</small></span></label>
        <label class="radio-card"><input type="radio" name="fulfillment" value="pickup"><span>Pickup<small>Free</small></span></label>
        <label class="radio-card"><input type="radio" name="fulfillment" value="delivery"><span>Delivery<small>${esc(CONFIG.courierName)}</small></span></label>
      </div>
      <label id="manualAddress" hidden>Delivery address<textarea name="address" maxlength="300"></textarea></label>
      <div class="row">
        <label>Date<input name="date" type="date" value="${tomorrow}" required></label>
        <label>Time<select name="time"><option value="">Any time</option>${CONFIG.timeSlots.map(t => `<option>${esc(t)}</option>`).join('')}</select></label>
      </div>

      <h3 class="form-section">Payment & status</h3>
      <div class="radio-cards">
        <label class="radio-card"><input type="radio" name="payment" value="gcash" checked><span>GCash</span></label>
        <label class="radio-card"><input type="radio" name="payment" value="cash"><span>Cash</span></label>
      </div>
      <label class="check"><input type="checkbox" name="paid"> Already paid</label>
      <label>Status<select name="status">${STATUSES.filter(x => x.key !== 'cancelled').map(x => `<option value="${x.key}" ${x.key === 'confirmed' ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label>
      <label>Notes (optional)<textarea name="notes" maxlength="500" placeholder="e.g. less mayo, deliver to 5th floor"></textarea></label>
      <button class="btn primary block" type="submit" id="manualSave">Save order</button>
    </form>`, 'manual');
}
function manualLines(form) {
  return state.products.map(p => ({
    p, qty: parseInt(form.querySelector(`[data-mi-qty="${CSS.escape(p.id)}"]`)?.value, 10) || 0,
    price: Number(form.querySelector(`[data-mi-price="${CSS.escape(p.id)}"]`)?.value)
  })).filter(l => l.qty > 0);
}
function updateManualTotal() {
  const f = $('#manualForm');
  if (!f) return;
  $('#manualTotal').textContent = money(sum(manualLines(f), l => (isFinite(l.price) ? l.price : 0) * l.qty));
  $('#manualAddress').hidden = f.fulfillment.value !== 'delivery';
}
async function saveManualOrder(form) {
  const fd = new FormData(form);
  const name = (fd.get('name') || '').trim();
  const phone = (fd.get('phone') || '').replace(/[\s-]/g, '');
  const fulfillment = fd.get('fulfillment');
  const address = (fd.get('address') || '').trim();
  const date = fd.get('date');
  const lines = manualLines(form);
  if (!name || name.length > 80) return toast('Please enter the customer name');
  if (phone && !/^\+?\d{7,15}$/.test(phone)) return toast('Mobile number looks wrong (or leave it empty)');
  if (!lines.length) return toast('Enter a quantity for at least one item');
  if (lines.some(l => !(l.qty >= 1 && l.qty <= 99))) return toast('Quantity must be 1 to 99');
  if (lines.some(l => !(isFinite(l.price) && l.price >= 0 && l.price <= 100000))) return toast('Check the prices');
  if (!FULFILL_KEYS.includes(fulfillment)) return toast('Choose a handoff option');
  if (fulfillment === 'delivery' && address.length < 5) return toast('Enter the delivery address');
  if (!isDateStr(date)) return toast('Choose a valid date');
  const time = fd.get('time') || '';
  if (time && !CONFIG.timeSlots.includes(time)) return toast('Choose a time');
  const status = fd.get('status');
  if (!STATUSES.some(x => x.key === status)) return toast('Choose a status');
  if ((fd.get('notes') || '').length > 500) return toast('Notes are too long');

  const order = {
    code: makeCode(), customer_name: name, phone: phone || null,
    address: fulfillment === 'delivery' ? address : null, fulfillment,
    schedule_date: date, schedule_time: time, payment_method: fd.get('payment') === 'cash' ? 'cash' : 'gcash',
    notes: (fd.get('notes') || '').trim() || null, paid: form.paid.checked, status,
    items: lines.map(l => ({ product_id: l.p.id, name: l.p.name, price: round2(l.price), qty: l.qty }))
  };
  const btn = $('#manualSave');
  btn.disabled = true;
  live.mine.add(order.code); // don't alert yourself about your own entry
  try {
    const saved = await api.createOrder(order, { manual: true });
    live.mine.add(saved.code);
    live.seen.add(saved.id);
    await refreshAdminData();
    renderAdminTab();
    closeSheet();
    toast(`Saved ${saved.code} · ${money(saved.total)}`);
  } catch (e) {
    toast('Could not save: ' + (e.message || e));
    btn.disabled = false;
  }
}

/* ---- Live new-order alerts (admin) ---- */
const live = { mine: new Set(), seen: new Set(), unseen: 0, audio: null, on: false };
function startLiveOrders() {
  if (live.on) return;
  live.on = true;
  state.orders.forEach(o => live.seen.add(o.id));
  api.subscribeOrders(row => onNewOrders([row]));
}
function stopLiveOrders() { live.on = false; api.unsubscribeOrders(); live.unseen = 0; updateAlertTitle(); }
// Sound needs one tap on the page first (browser rule); any tap unlocks it
function unlockSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    live.audio = live.audio || new Ctx();
    if (live.audio.state === 'suspended') live.audio.resume();
  } catch { /* no sound on this device */ }
}
function chime() {
  try {
    const ctx = live.audio;
    if (!ctx || ctx.state !== 'running') return;
    [[880, 0], [1175, 0.18]].forEach(([f, t]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.5);
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.55);
    });
  } catch { /* ignore */ }
}
function updateAlertTitle() {
  const base = `${CONFIG.shopName} Admin`;
  document.title = live.unseen ? `(${live.unseen}) New order · ${base}` : base;
}
async function onNewOrders(rows) {
  const fresh = rows.filter(r => r && r.id && !live.seen.has(r.id));
  fresh.forEach(r => live.seen.add(r.id));
  const others = fresh.filter(r => !live.mine.has(r.code)); // skip orders entered on this phone
  if (!others.length) return;
  live.unseen += others.length;
  updateAlertTitle();
  chime();
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { /* not supported */ }
  const r = others[0];
  const text = others.length > 1 ? `${others.length} new orders` : `New order ${r.code} · ${r.customer_name} · ${money(r.total)}`;
  toast(text);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(`${CONFIG.shopName}: new order`, { body: text, icon: BASE + 'icons/admin-192.png', tag: 'new-order' }); } catch { /* ignore */ }
  }
  try {
    await refreshAdminData();
    if (!sheetMode) renderAdminTab();
  } catch { /* list refreshes on the next visit */ }
}
// Catch up after the phone was asleep or the app was in the background
async function catchUpOrders() {
  if (!state.isAdmin) return;
  const before = new Set(state.orders.map(o => o.id));
  try {
    const orders = await api.getOrders();
    const added = orders.filter(o => !before.has(o.id) && !live.seen.has(o.id));
    if (added.length) { await onNewOrders(added); }
  } catch { /* offline */ }
}
async function askNotifyPermission() {
  if (!('Notification' in window)) return toast('This browser does not support notifications');
  const res = await Notification.requestPermission();
  toast(res === 'granted' ? 'Alerts allowed on this phone' : 'Alerts were not allowed');
  if (state.adminTab === 'settings') renderAdminTab();
}

/* ---- Settings ---- */
function renderSettings() {
  const c = CONFIG;
  const chk = v => (v ? 'checked' : '');
  const leadOpts = [[0, 'Same day'], [1, 'Next day'], [2, '2 days ahead'], [3, '3 days ahead'], [7, '1 week ahead']];
  if (!leadOpts.some(([v]) => v === c.leadDays)) leadOpts.push([c.leadDays, `${c.leadDays} days ahead`]);
  return `
    <form id="settingsForm" novalidate>
      <div class="card">
        <h3 class="card-title">Ordering</h3>
        <label class="check big-check-row"><input type="checkbox" name="accepting" ${chk(c.accepting)}> <span>Accepting online orders</span></label>
        <p class="hint">Turn off on weeks you're not baking. Customers can still browse the menu.</p>
        <label>Message when closed<textarea name="closedMessage" maxlength="200">${esc(c.closedMessage)}</textarea></label>
        <div class="row">
          <label>Earliest order<select name="leadDays">${leadOpts.map(([v, l]) => `<option value="${v}" ${v === c.leadDays ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Daily cutoff (optional)<input name="cutoffTime" type="time" value="${esc(c.cutoffTime)}"></label>
        </div>
        <p class="hint">Example: "Next day" with cutoff 18:00 — orders placed after 6 PM are for the day after tomorrow.</p>
        <label>Time slots (one per line)<textarea name="timeSlots" rows="5" maxlength="400">${esc(c.timeSlots.join('\n'))}</textarea></label>
      </div>

      <div class="card">
        <h3 class="card-title">Delivery options</h3>
        <label class="check"><input type="checkbox" name="officeEnabled" ${chk(c.officeEnabled)}> Office delivery</label>
        <label>Office delivery label<input name="officeLabel" maxlength="30" value="${esc(c.officeLabel)}"></label>
        <label class="check"><input type="checkbox" name="pickupEnabled" ${chk(c.pickupEnabled)}> Pickup</label>
        <label class="check"><input type="checkbox" name="deliveryEnabled" ${chk(c.deliveryEnabled)}> Courier delivery</label>
        <div class="row">
          <label>Courier name<input name="courierName" maxlength="30" value="${esc(c.courierName)}"></label>
          <span></span>
        </div>
        <label>Delivery note for customers<textarea name="deliveryNote" maxlength="300">${esc(c.deliveryNote)}</textarea></label>
      </div>

      <div class="card">
        <h3 class="card-title">Shop &amp; payment</h3>
        <label>Shop name<input name="shopName" maxlength="40" required value="${esc(c.shopName)}"></label>
        <label>Contact link (Messenger or Viber, optional)<input name="contactUrl" type="url" maxlength="300" value="${esc(c.contactUrl)}" placeholder="https://m.me/yourpage"></label>
        <div class="row">
          <label>GCash name<input name="gcashName" maxlength="60" value="${esc(c.gcashName)}"></label>
          <label>GCash number<input name="gcashNumber" maxlength="20" inputmode="tel" value="${esc(c.gcashNumber)}"></label>
        </div>
      </div>
      <button class="btn primary block" type="submit" id="settingsSave">Save settings</button>
    </form>

    <div class="card" style="margin-top:18px">
      <h3 class="card-title">New-order alerts</h3>
      <p class="muted">While this admin app is open, new orders play a sound, vibrate and pop up. Telegram messages (set up in Supabase) reach you even when it's closed.</p>
      <p class="hint">Phone notifications on this device: <b>${!('Notification' in window) ? 'not supported' : Notification.permission === 'granted' ? 'allowed' : Notification.permission === 'denied' ? 'blocked in browser settings' : 'not allowed yet'}</b></p>
      <div class="btn-row">
        <button class="btn ghost" data-action="test-alert">Test alert</button>
        ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn primary" data-action="allow-notify">Allow notifications</button>' : ''}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Your account</h3>
      <p class="muted">Logged in as <b>${esc(state.adminEmail || '—')}</b></p>
      <form id="passwordForm" novalidate>
        <label>Current password<input name="current" type="password" maxlength="128" autocomplete="current-password" required></label>
        <label>New password<input name="next" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>
        <label>Repeat new password<input name="confirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>
        <button class="btn ghost block" type="submit">Change password</button>
      </form>
      <button class="btn danger block" style="margin-top:12px" data-action="logout">Log out</button>
      <p class="hint" style="margin-top:12px">${CONFIG.useSupabase
        ? 'Owner logins (yours and your partner\'s) are added or removed in Supabase → Authentication → Users. Keep "Allow new users to sign up" turned off.'
        : 'Demo mode: the two demo logins and their passwords are kept on this phone only.'}</p>
    </div>`;
}
async function saveSettingsForm(form) {
  const fd = new FormData(form);
  const contact = (fd.get('contactUrl') || '').trim();
  if (contact && !safeUrl(contact)) return toast('Contact link must start with https://');
  const cutoff = fd.get('cutoffTime') || '';
  const raw = {
    accepting: form.accepting.checked,
    closedMessage: fd.get('closedMessage'),
    leadDays: parseInt(fd.get('leadDays'), 10),
    cutoffTime: cutoff,
    timeSlots: String(fd.get('timeSlots') || '').split('\n').map(t => t.trim()).filter(Boolean),
    officeEnabled: form.officeEnabled.checked, officeLabel: fd.get('officeLabel'),
    pickupEnabled: form.pickupEnabled.checked,
    deliveryEnabled: form.deliveryEnabled.checked, courierName: fd.get('courierName'), deliveryNote: fd.get('deliveryNote'),
    shopName: fd.get('shopName'), contactUrl: contact, gcashName: fd.get('gcashName'), gcashNumber: fd.get('gcashNumber')
  };
  if (!String(raw.shopName || '').trim()) return toast('Shop name is required');
  if (!raw.timeSlots.length) return toast('Add at least one time slot');
  if (raw.timeSlots.some(t => t.length > 20)) return toast('Each time slot must be 20 characters or less');
  if (raw.accepting && !(raw.officeEnabled || raw.pickupEnabled || raw.deliveryEnabled)) return toast('Turn on at least one delivery option, or stop accepting orders');
  const clean = cleanSettings(raw);
  const btn = $('#settingsSave');
  btn.disabled = true;
  try {
    await api.saveSettings(clean);
    applySettings(clean);
    renderAdminTab();
    toast(clean.accepting ? 'Settings saved' : 'Saved · online ordering is OFF');
  } catch (e) { toast('Save failed: ' + (e.message || e)); btn.disabled = false; }
}
async function changePasswordForm(form) {
  const cur = form.current.value, next = form.next.value, confirmPw = form.confirm.value;
  if (!cur) return toast('Enter your current password');
  if (next.length < 8) return toast('New password must be at least 8 characters');
  if (next !== confirmPw) return toast('New passwords do not match');
  if (next === cur) return toast('Choose a different password');
  try { await api.changePassword(cur, next); form.reset(); toast('Password changed'); }
  catch (e) { toast(e.message || 'Could not change password'); }
}

/* ---- Data: backup, restore, cleanup ---- */
async function downloadBackup(label = 'backup') {
  const data = await api.exportAll();
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sweet-crumbs-${label}-${dateStr(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (label === 'backup') store.set('bk_last_backup', new Date().toISOString());
  return data;
}
// Rebuild every record from known fields only, with type and length limits (never trust a file)
function cleanBackup(obj) {
  if (!obj || obj.app !== 'sweet-crumbs-orders' || !Array.isArray(obj.products) || !Array.isArray(obj.orders)) {
    throw new Error('This is not a Sweet Crumbs backup file');
  }
  const str = (v, max) => String(v ?? '').slice(0, max);
  const num = v => { const n = Number(v); return isFinite(n) ? round2(n) : 0; };
  const okDate = v => isFinite(Date.parse(v)) ? String(v).slice(0, 40) : new Date().toISOString();
  const products = obj.products.filter(p => p && typeof p.id === 'string').slice(0, 500).map(p => ({
    id: str(p.id, 64), name: str(p.name, 80), category: str(p.category, 40), description: str(p.description, 400),
    price: num(p.price), cost: num(p.cost), image_url: safeImageUrl(p.image_url) || null,
    is_available: !!p.is_available, created_at: okDate(p.created_at)
  }));
  const orders = obj.orders.filter(o => o && typeof o.id === 'string' && typeof o.code === 'string').slice(0, 20000).map(o => ({
    id: str(o.id, 64), code: str(o.code, 20), customer_name: str(o.customer_name, 80), phone: o.phone ? str(o.phone, 16) : null,
    address: o.address ? str(o.address, 300) : null, fulfillment: FULFILL_KEYS.includes(o.fulfillment) ? o.fulfillment : 'pickup',
    schedule_date: isDateStr(o.schedule_date) ? o.schedule_date : '', schedule_time: str(o.schedule_time, 20),
    payment_method: o.payment_method === 'cash' ? 'cash' : 'gcash', notes: o.notes ? str(o.notes, 500) : null,
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 30).map(i => ({
      product_id: str(i && i.product_id, 64), name: str(i && i.name, 80), price: num(i && i.price), cost: num(i && i.cost),
      qty: Math.max(0, Math.min(999, parseInt(i && i.qty, 10) || 0))
    })),
    subtotal: num(o.subtotal), delivery_fee: num(o.delivery_fee), total: num(o.total), total_cost: num(o.total_cost),
    status: STATUSES.some(x => x.key === o.status) ? o.status : 'pending', paid: !!o.paid, manual: !!o.manual,
    tracking_url: safeUrl(o.tracking_url), created_at: okDate(o.created_at)
  }));
  return { products, orders };
}
async function restoreBackup(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) return toast('That file is too big to be a backup');
  let clean;
  try { clean = cleanBackup(JSON.parse(await file.text())); }
  catch (e) { return toast(e instanceof SyntaxError ? 'That file is not a valid backup' : e.message); }
  if (!confirm(`Restore ${clean.orders.length} orders and ${clean.products.length} products from this backup?\n\nThis REPLACES the data on this phone. A copy of the current data will download first.`)) return;
  try {
    await downloadBackup('before-restore');
    await api.importAll(clean.products, clean.orders);
    await refreshAdminData();
    loadProducts();
    renderAdminTab();
    toast(`Restored ${clean.orders.length} orders`);
  } catch (e) { toast('Restore failed: ' + (e.message || e)); }
}
function renderData() {
  const last = store.get('bk_last_backup', null);
  const samples = sampleOrderIds(state.orders, state.products).length;
  return `
    ${CONFIG.useSupabase ? '' : `<div class="notice">Demo mode saves orders <b>only on this phone, in this browser</b>. Clearing browser data or switching phones loses them unless you have a backup.</div>`}
    <div class="card">
      <h3 class="card-title">Backup</h3>
      <p class="muted">Download after each batch of orders and keep it in Google Drive or send it to yourself.</p>
      <p class="hint">Last backup: <b>${last ? fmtDateTime(last) : 'never'}</b> · ${state.orders.length} orders, ${state.products.length} products</p>
      <button class="btn primary block" data-action="backup">${ICON.download} Download backup</button>
    </div>
    ${CONFIG.useSupabase ? '' : `
    <div class="card">
      <h3 class="card-title">Restore</h3>
      <p class="muted">Moving to a new phone or browser? Choose a backup file. It replaces the data here; a copy of the current data downloads first.</p>
      <label class="file-pick">Choose backup file<input type="file" id="restoreFile" accept=".json,application/json"></label>
    </div>`}
    ${samples ? `
    <div class="card">
      <h3 class="card-title">Demo sample orders</h3>
      <p class="muted">${samples} sample orders from the earlier demo are mixed in with your data. Your real orders stay; a backup downloads first.</p>
      <button class="btn danger block" data-action="remove-samples">Remove ${samples} sample orders</button>
    </div>` : ''}
    ${CONFIG.useSupabase ? '' : `
    <div class="card">
      <h3 class="card-title">Start fresh</h3>
      <p class="muted">Deletes every order on this phone. Products stay. A backup downloads first.</p>
      <button class="btn danger block" data-action="clear-orders">Delete all orders</button>
    </div>`}`;
}

/* ============ 13. EVENTS ============ */
function bindEvents() {
  if (APP === 'admin') {
    const wake = () => { unlockSound(); if (live.unseen) { live.unseen = 0; updateAlertTitle(); } };
    document.addEventListener('pointerdown', wake, { passive: true });
    document.addEventListener('keydown', wake);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUpOrders(); });
  }
  // A product photo that fails to load (e.g. file not added yet) falls back to the monogram tile
  document.addEventListener('error', e => {
    const img = e.target;
    if (img.tagName !== 'IMG' || !img.closest('.thumb, .cart-thumb, .thumb-sm')) return;
    const span = document.createElement('span');
    span.className = 'mono t-other';
    span.textContent = (img.alt || '?').trim().charAt(0).toUpperCase() || '?';
    img.replaceWith(span);
  }, true);

  const search = $('#search');
  if (search) search.addEventListener('input', e => { state.search = e.target.value; renderShop(); });

  // Close sheet when tapping the dark backdrop
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

  document.addEventListener('click', async e => {
    const t = e.target;

    const qtyBtn = t.closest('[data-add],[data-inc],[data-dec]');
    if (qtyBtn) {
      const id = qtyBtn.dataset.add || qtyBtn.dataset.inc || qtyBtn.dataset.dec;
      changeQty(id, qtyBtn.dataset.dec ? -1 : 1);
      if (qtyBtn.dataset.add) toast('Added to your order');
      return;
    }

    const nav = t.closest('[data-view]');
    if (nav) return showView(nav.dataset.view);

    const cat = t.closest('[data-cat]');
    if (cat) { state.category = cat.dataset.cat; return renderShop(); }

    const tab = t.closest('[data-tab]');
    if (tab) { state.adminTab = tab.dataset.tab; window.scrollTo({ top: 0 }); return renderAdminTab(); }

    const filter = t.closest('[data-filter]');
    if (filter) { state.orderFilter = filter.dataset.filter; return renderAdminTab(); }

    const range = t.closest('[data-range]');
    if (range) return setRange(range.dataset.range);

    const a = t.closest('[data-action]');
    if (!a) return;
    switch (a.dataset.action) {
      case 'open-cart': openCart(); break;
      case 'checkout': openCheckout(); break;
      case 'close': closeSheet(); break;
      case 'copy-code':
        try { await navigator.clipboard.writeText(a.dataset.code); toast('Code copied'); }
        catch { toast('Copy failed — please write it down'); }
        break;
      case 'track-code':
        closeSheet();
        showView('track');
        trackOrder(a.dataset.code);
        break;
      case 'add-product': openProductForm(null); break;
      case 'edit-product': openProductForm(a.dataset.id); break;
      case 'delete-product':
        if (!confirm('Delete this product? Past orders keep their records.')) return;
        try {
          await api.deleteProduct(a.dataset.id);
          await refreshAdminData();
          renderAdminTab();
          closeSheet();
          toast('Product deleted');
        } catch (err) { toast('Delete failed: ' + err.message); }
        break;
      case 'export-csv': exportCSV(); break;
      case 'new-order': openManualOrder(); break;
      case 'test-alert': unlockSound(); setTimeout(() => { chime(); try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { /* */ } toast('This is how a new order alert sounds'); }, 60); break;
      case 'allow-notify': askNotifyPermission(); break;
      case 'backup':
        try { await downloadBackup('backup'); toast('Backup downloaded'); if (state.view === 'admin') renderAdminTab(); }
        catch (err) { toast('Backup failed: ' + err.message); }
        break;
      case 'toggle-paid': {
        const o = state.orders.find(x => x.id === a.dataset.id);
        if (!o) break;
        a.disabled = true;
        try {
          await api.updateOrder(o.id, { paid: !o.paid });
          o.paid = !o.paid;
          renderAdminTab();
          toast(`${o.code} marked ${o.paid ? 'paid' : 'unpaid'}`);
        } catch (err) { toast('Update failed: ' + err.message); a.disabled = false; }
        break;
      }
      case 'delete-order': {
        const o = state.orders.find(x => x.id === a.dataset.id);
        if (!o || !confirm(`Delete order ${o.code} (${o.customer_name}, ${money(o.total)})?\n\nUse this for mistakes. For a real order that fell through, set the status to Cancelled instead, so your records stay complete.`)) break;
        try {
          await api.deleteOrder(o.id);
          await refreshAdminData();
          renderAdminTab();
          toast(`Deleted ${o.code}`);
        } catch (err) { toast('Delete failed: ' + err.message); }
        break;
      }
      case 'remove-samples': {
        const ids = sampleOrderIds(state.orders, state.products);
        if (!ids.length || !confirm(`Remove ${ids.length} demo sample orders? Your real orders stay. A backup downloads first.`)) break;
        try {
          await downloadBackup('before-cleanup');
          await api.deleteOrders(ids);
          await refreshAdminData();
          renderAdminTab();
          toast(`Removed ${ids.length} sample orders`);
        } catch (err) { toast('Cleanup failed: ' + err.message); }
        break;
      }
      case 'clear-orders': {
        if (!state.orders.length) { toast('There are no orders'); break; }
        if (!confirm(`Delete ALL ${state.orders.length} orders on this phone? A backup downloads first.`)) break;
        if (prompt('Type DELETE to confirm') !== 'DELETE') { toast('Nothing was deleted'); break; }
        try {
          await downloadBackup('before-clear');
          await api.importAll(state.products, []);
          await refreshAdminData();
          renderAdminTab();
          toast('All orders deleted');
        } catch (err) { toast('Failed: ' + err.message); }
        break;
      }
      case 'copy-booking': {
        const o = state.orders.find(x => x.id === a.dataset.id);
        if (!o) break;
        const text = [
          `Order ${o.code}`,
          `Recipient: ${o.customer_name}`,
          `Phone: ${o.phone}`,
          `Address: ${o.address || ''}`,
          `Items: ${(o.items || []).map(i => `${esc(i.qty)}x ${i.name}`).join(', ')}`,
          o.notes ? `Notes: ${o.notes}` : '',
          o.payment_method === 'cash' ? `Collect: ${money(o.total)} (cash)` : 'Paid via GCash'
        ].filter(Boolean).join('\n');
        try { await navigator.clipboard.writeText(text); toast('Delivery details copied — paste into ' + CONFIG.courierName); }
        catch { toast('Copy failed'); }
        break;
      }
      case 'save-tracking': {
        const id = a.dataset.id;
        const input = document.querySelector(`[data-track-input="${CSS.escape(id)}"]`);
        const raw = input.value.trim();
        const url = raw ? safeUrl(raw) : null;
        if (raw && !url) { toast('Please paste a valid link starting with https://'); break; }
        const o = state.orders.find(x => x.id === id);
        const fields = { tracking_url: url };
        // Saving a rider link moves the order to "Handed to rider"
        if (url && o && ['pending', 'confirmed', 'baking', 'ready'].includes(o.status)) fields.status = 'out_for_delivery';
        a.disabled = true;
        try {
          await api.updateOrder(id, fields);
          if (o) Object.assign(o, fields);
          renderAdminTab();
          toast(url ? (fields.status ? 'Link saved · marked Handed to rider' : 'Rider link saved') : 'Rider link removed');
        } catch (err) { toast('Save failed: ' + err.message); a.disabled = false; }
        break;
      }
      case 'logout':
        stopLiveOrders();
        await api.logout();
        state.adminTab = 'dashboard';
        state.orders = [];
        await showAdmin();
        toast('Logged out');
        break;
      case 'forgot': {
        const email = ($('#loginForm').email.value || '').trim();
        if (!/^\S+@\S+\.\S+$/.test(email)) { toast('Type your email above first'); break; }
        try { await api.resetPassword(email); toast('If that email is an owner account, a reset link is on its way'); }
        catch (err) { toast(err.message || 'Could not send the reset email'); }
        break;
      }
    }
  });

  document.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'restoreFile') { const f = t.files && t.files[0]; t.value = ''; return restoreBackup(f); }
    if (t.closest('#manualForm')) return updateManualTotal();
    if (t.name === 'fulfillment') return updateCheckoutTotals();

    if (t.dataset.statusFor) {
      const id = t.dataset.statusFor;
      t.disabled = true;
      try {
        await api.updateOrder(id, { status: t.value });
        const o = state.orders.find(x => x.id === id);
        if (o) o.status = t.value;
        toast(`${o ? o.code : 'Order'} → ${statusLabel(t.value)}`);
        renderAdminTab();
      } catch (err) {
        toast('Update failed: ' + err.message);
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.avail) {
      try {
        await api.saveProduct({ id: t.dataset.avail, is_available: t.checked });
        const p = state.products.find(x => x.id === t.dataset.avail);
        if (p) p.is_available = t.checked;
        renderAdminTab();
        toast(t.checked ? 'Now available' : 'Hidden from shop');
      } catch (err) { toast('Update failed: ' + err.message); t.checked = !t.checked; }
      return;
    }

    if (t.dataset.report) {
      state.report[t.dataset.report] = t.value;
      renderAdminTab();
    }
  });

  document.addEventListener('input', e => {
    if (e.target.closest('#productForm') && ['price', 'cost'].includes(e.target.name)) updateMarginPreview();
    if (e.target.closest('#manualForm')) updateManualTotal();
  });

  document.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'checkoutForm') return placeOrder(f);
    if (f.id === 'trackForm') return trackOrder(f.code.value);
    if (f.id === 'productForm') return saveProductForm(f);
    if (f.id === 'manualForm') return saveManualOrder(f);
    if (f.id === 'loginForm') {
      const btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        loginGuard.check();
        await api.login(f.email.value, f.password.value);
        loginGuard.ok();
        f.reset();
        await showAdmin();
        toast('Welcome back');
      } catch (err) {
        const msg = (err && err.message) || '';
        const wrongPw = /invalid login credentials|wrong email or password/i.test(msg);
        if (wrongPw) loginGuard.fail();
        toast(/Too many attempts/.test(msg) ? msg
          : wrongPw ? 'Wrong email or password'
          : /email not confirmed/i.test(msg) ? 'This account is not confirmed. In Supabase, open the user and confirm it (or recreate it with Auto Confirm).'
          : /fetch|network/i.test(msg) ? 'Cannot reach Supabase. Check your internet connection.'
          : 'Login failed: ' + msg);
      }
      btn.disabled = false;
    }
    if (f.id === 'settingsForm') return saveSettingsForm(f);
    if (f.id === 'passwordForm') return changePasswordForm(f);
    if (f.id === 'recoveryForm') {
      if (f.password.value.length < 8) return toast('Password must be at least 8 characters');
      if (f.password.value !== f.confirm.value) return toast('Passwords do not match');
      try { await api.setNewPassword(f.password.value); f.reset(); state.recovering = false; history.replaceState(null, '', location.pathname); await showAdmin(); toast('Password saved'); }
      catch (err) { toast(err.message || 'Could not save the password'); }
    }
  });
}

/* ============ 14. BOOT ============ */
async function boot() {
  const fromResetEmail = /type=recovery/.test(location.hash); // read before Supabase tidies the address bar
  applySettings({});
  bindEvents();
  // Installable app: register the service worker (needs https or localhost; skipped in file previews)
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register(BASE + 'sw.js', { scope: BASE || './' }).catch(() => { /* app still works without it */ });
  }
  window.addEventListener('offline', () => toast('You are offline. Orders need internet to save.'));
  window.addEventListener('online', () => toast('Back online'));
  try {
    await api.init();
    try { applySettings(await api.getSettings()); } catch { /* keep defaults if settings can't load */ }
  } catch (e) {
    if (APP === 'admin') { showAdminError(e); return; }
    const box = $('#productGrid');
    if (box) box.innerHTML = errorHTML(e);
    return;
  }
  if (APP === 'admin') {
    state.view = 'admin';
    if (fromResetEmail) { showRecovery(); return; } // came from a password-reset email
    await showAdmin();
    return;
  }
  updateBadge();
  try { await loadProducts(); } catch (e) { $('#productGrid').innerHTML = errorHTML(e); }
}
boot();
