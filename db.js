const Database = require('better-sqlite3');
const path = require('path');
const db = new Database(process.env.INSTA_DB_PATH || path.join(__dirname, 'insta.db'));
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
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_booking_ref ON bookings(booking_ref) WHERE booking_ref IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_username ON staff(username) WHERE username IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_job_events_entity ON job_events(entity_type, entity_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference ON payments(reference) WHERE reference IS NOT NULL AND reference != '';
`);
module.exports = db;