const Database = require('better-sqlite3');
const path = require('path');
const databasePath = process.env.INSTA_DB_PATH ||
  (process.env.VERCEL ? path.join('/tmp', 'insta.db') : path.join(__dirname, 'insta.db'));
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');

db.exec(`
-- Core Users
CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT UNIQUE, loyalty_points INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, role TEXT, phone TEXT, commission_rate REAL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- Cleaning Dept
CREATE TABLE IF NOT EXISTS services (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, price INTEGER, category TEXT, description TEXT);
CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT, phone TEXT, service TEXT, quantity INTEGER, estimate INTEGER, address TEXT, staff_id INTEGER, status TEXT DEFAULT 'received', payment_status TEXT DEFAULT 'unpaid', created_at TEXT DEFAULT CURRENT_TIMESTAMP);

-- Car Wash Dept
CREATE TABLE IF NOT EXISTS carwash_services (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, description TEXT, price INTEGER, commission INTEGER DEFAULT 0, image_url TEXT);
CREATE TABLE IF NOT EXISTS carwash_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_number TEXT UNIQUE, tracking_code TEXT UNIQUE, plate TEXT, customer_name TEXT, phone TEXT, car_make TEXT, car_model TEXT, service_name TEXT, amount INTEGER, staff_id INTEGER, estimated_pickup TEXT, status TEXT DEFAULT 'IN_PROGRESS', payment_status TEXT DEFAULT 'UNPAID', created_at TEXT DEFAULT CURRENT_TIMESTAMP);

-- Kitchen Dept
CREATE TABLE IF NOT EXISTS recipes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, description TEXT, price INTEGER, photo_url TEXT, video_url TEXT, available INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT, phone TEXT, address TEXT, total INTEGER, status TEXT DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER, recipe_id INTEGER, recipe_name TEXT, quantity INTEGER, price INTEGER);

-- Water Dept
CREATE TABLE IF NOT EXISTS water_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT, phone TEXT, address TEXT, quantity INTEGER, total INTEGER, status TEXT DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP);

-- Financials
CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, amount INTEGER, method TEXT, reference TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, item_name TEXT, amount INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);

-- Marketing & Stories
CREATE TABLE IF NOT EXISTS offers (id INTEGER PRIMARY KEY AUTOINCREMENT, sector TEXT, title TEXT, description TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT, rating INTEGER, text TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS stories (id INTEGER PRIMARY KEY AUTOINCREMENT, sector TEXT, title TEXT, body TEXT, media_url TEXT, published_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS story_likes (id INTEGER PRIMARY KEY AUTOINCREMENT, story_id INTEGER, user_phone TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS story_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, story_id INTEGER, customer_name TEXT, text TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  permission_confirmed INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- INSTA ECOSYSTEM foundation
CREATE TABLE IF NOT EXISTS company_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS quotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quotation_number TEXT UNIQUE,
  customer_id INTEGER,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  service_category TEXT NOT NULL DEFAULT 'cleaning',
  service_name TEXT NOT NULL,
  location TEXT,
  details TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  valid_until TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(customer_id) REFERENCES customers(id)
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_number TEXT UNIQUE,
  customer_id INTEGER,
  booking_id INTEGER,
  carwash_job_id INTEGER,
  quotation_id INTEGER,
  service_category TEXT NOT NULL,
  service_name TEXT NOT NULL,
  location TEXT,
  staff_id INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled',
  total_amount INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  scheduled_at TEXT,
  completed_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(customer_id) REFERENCES customers(id),
  FOREIGN KEY(staff_id) REFERENCES staff(id),
  FOREIGN KEY(quotation_id) REFERENCES quotations(id)
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT UNIQUE,
  customer_id INTEGER,
  job_id INTEGER,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  amount_paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  due_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(customer_id) REFERENCES customers(id),
  FOREIGN KEY(job_id) REFERENCES jobs(id)
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL,
  line_total INTEGER NOT NULL,
  FOREIGN KEY(invoice_id) REFERENCES invoices(id)
);
CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_number TEXT UNIQUE,
  entry_date TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  description TEXT NOT NULL,
  entity_type TEXT,
  entity_id INTEGER,
  status TEXT NOT NULL DEFAULT 'posted',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  debit INTEGER NOT NULL DEFAULT 0,
  credit INTEGER NOT NULL DEFAULT 0,
  memo TEXT,
  FOREIGN KEY(journal_entry_id) REFERENCES journal_entries(id),
  FOREIGN KEY(account_id) REFERENCES chart_of_accounts(id)
);
`);

const bookingColumns = new Set(db.prepare('PRAGMA table_info(bookings)').all().map(column => column.name));
for (const [name, definition] of [
  ['booking_ref', 'TEXT'],
  ['preferred_date', 'TEXT'],
  ['preferred_time', 'TEXT'],
  ['measurements', 'TEXT'],
  ['special_instructions', 'TEXT']
]) {
  if (!bookingColumns.has(name)) db.exec(`ALTER TABLE bookings ADD COLUMN ${name} ${definition}`);
}
const staffColumns = new Set(db.prepare('PRAGMA table_info(staff)').all().map(column => column.name));
for (const [name, definition] of [
  ['username', 'TEXT'],
  ['password_hash', 'TEXT'],
  ['active', 'INTEGER NOT NULL DEFAULT 1'],
  ['auth_version', 'INTEGER NOT NULL DEFAULT 0']
]) {
  if (!staffColumns.has(name)) db.exec(`ALTER TABLE staff ADD COLUMN ${name} ${definition}`);
}
const customerColumns = new Set(db.prepare('PRAGMA table_info(customers)').all().map(column => column.name));
for (const [name, definition] of [
  ['email', 'TEXT'],
  ['customer_type', "TEXT NOT NULL DEFAULT 'individual'"],
  ['billing_address', 'TEXT'],
  ['notes', 'TEXT'],
  ['updated_at', 'TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP']
]) {
  if (!customerColumns.has(name)) db.exec(`ALTER TABLE customers ADD COLUMN ${name} ${definition}`);
}
const paymentColumns = new Set(db.prepare('PRAGMA table_info(payments)').all().map(column => column.name));
for (const [name, definition] of [
  ['invoice_id', 'INTEGER'],
  ['verification_status', "TEXT NOT NULL DEFAULT 'verified'"],
  ['reconciliation_status', "TEXT NOT NULL DEFAULT 'pending'"]
]) {
  if (!paymentColumns.has(name)) db.exec(`ALTER TABLE payments ADD COLUMN ${name} ${definition}`);
}
const serviceColumns = new Set(db.prepare('PRAGMA table_info(services)').all().map(column => column.name));
for (const [name, definition] of [
  ['active', 'INTEGER NOT NULL DEFAULT 1'],
  ['duration_minutes', 'INTEGER NOT NULL DEFAULT 60'],
  ['pricing_method', "TEXT NOT NULL DEFAULT 'quantity'"]
]) {
  if (!serviceColumns.has(name)) db.exec(`ALTER TABLE services ADD COLUMN ${name} ${definition}`);
}
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_booking_ref ON bookings(booking_ref) WHERE booking_ref IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_username ON staff(username) WHERE username IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_job_events_entity ON job_events(entity_type, entity_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference ON payments(reference) WHERE reference IS NOT NULL AND reference != '';
  CREATE INDEX IF NOT EXISTS idx_jobs_customer ON jobs(customer_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_quotations_customer ON quotations(customer_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id, status);
  CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(journal_entry_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_booking ON jobs(booking_id) WHERE booking_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_carwash ON jobs(carwash_job_id) WHERE carwash_job_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_job ON invoices(job_id) WHERE job_id IS NOT NULL;
`);
const seedAccounts = db.prepare(`
  INSERT OR IGNORE INTO chart_of_accounts (code, name, account_type) VALUES (?, ?, ?)
`);
for (const account of [
  ['1000', 'Cash', 'asset'],
  ['1010', 'M-Pesa Clearing', 'asset'],
  ['1100', 'Accounts Receivable', 'asset'],
  ['2000', 'Accounts Payable', 'liability'],
  ['4000', 'Service Revenue', 'revenue'],
  ['5000', 'Operating Expenses', 'expense'],
  ['6000', 'Staff Commissions', 'expense']
]) {
  seedAccounts.run(...account);
}
const seedSetting = db.prepare(`
  INSERT OR IGNORE INTO company_settings (key, value) VALUES (?, ?)
`);
for (const setting of [
  ['company_name', 'INSTA ECOSYSTEM'],
  ['tagline', 'One Platform. Every Service. Complete Business Visibility.'],
  ['currency', 'KES']
]) {
  seedSetting.run(...setting);
}
db.exec(`
  INSERT OR IGNORE INTO jobs
    (job_number, customer_id, booking_id, service_category, service_name, location, staff_id, status, total_amount, payment_status, scheduled_at)
  SELECT
    'JOB-CLN-' || printf('%06d', b.id),
    c.id,
    b.id,
    'cleaning',
    b.service,
    b.address,
    b.staff_id,
    CASE
      WHEN lower(COALESCE(b.status, '')) IN ('delivered', 'completed') THEN 'completed'
      WHEN lower(COALESCE(b.status, '')) = 'cancelled' THEN 'cancelled'
      ELSE 'scheduled'
    END,
    COALESCE(b.estimate, 0),
    CASE WHEN lower(COALESCE(b.payment_status, '')) = 'paid' THEN 'paid' ELSE 'unpaid' END,
    COALESCE(b.preferred_date || ' ' || b.preferred_time, b.preferred_date)
  FROM bookings b
  LEFT JOIN customers c ON c.phone = b.phone;

  INSERT OR IGNORE INTO jobs
    (job_number, customer_id, carwash_job_id, service_category, service_name, location, staff_id, status, total_amount, payment_status)
  SELECT
    'JOB-CAR-' || printf('%06d', cj.id),
    c.id,
    cj.id,
    'car_wash',
    cj.service_name,
    NULL,
    cj.staff_id,
    CASE
      WHEN upper(COALESCE(cj.status, '')) = 'COMPLETED' THEN 'completed'
      WHEN upper(COALESCE(cj.status, '')) = 'CANCELLED' THEN 'cancelled'
      ELSE 'scheduled'
    END,
    COALESCE(cj.amount, 0),
    CASE WHEN upper(COALESCE(cj.payment_status, '')) = 'PAID' THEN 'paid' ELSE 'unpaid' END
  FROM carwash_jobs cj
  LEFT JOIN customers c ON c.phone = cj.phone;
`);
module.exports = db;