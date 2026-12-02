require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const isVercel = Boolean(process.env.VERCEL);
const authConfigurationReady =
  typeof JWT_SECRET === 'string' && Buffer.byteLength(JWT_SECRET, 'utf8') >= 32;
if (!isVercel && !authConfigurationReady) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters.');
}
if (!isVercel && (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12)) {
  throw new Error('ADMIN_PASSWORD must be configured with at least 12 characters.');
}
const db = require('./db');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || password.length > 200 || typeof storedHash !== 'string') return false;
  const [saltHex, hashHex] = storedHash.split(':');
  if (!/^[a-f0-9]{32}$/i.test(saltHex || '') || !/^[a-f0-9]{128}$/i.test(hashHex || '')) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

if (ADMIN_PASSWORD && ADMIN_PASSWORD.length >= 12) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
    .run('admin_password_hash', hashPassword(ADMIN_PASSWORD));
}
db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
  .run('admin_auth_version', '0');

function setting(key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
}

app.use(express.json({ limit: '1mb' }));
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'home.html'));
});
app.use(express.static(path.join(__dirname, 'public')));
const uploadsDir = isVercel ? path.join('/tmp', 'insta-uploads') : path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/uploads', express.static(uploadsDir));

// ==========================================
// ==== MULTER CONFIG (IMAGES & VIDEOS) =====
// ==========================================
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const extension = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'video/quicktime': '.mov'
    }[file.mimetype];
    cb(null, `${crypto.randomUUID()}${extension}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 3 },
  fileFilter: (req, file, cb) => {
    const allowed = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/webm',
      'video/quicktime'
    ]);
    if (!allowed.has(file.mimetype)) {
      return cb(new Error('Unsupported upload type. Use JPEG, PNG, WebP, MP4, WebM, or MOV.'));
    }
    cb(null, true);
  }
});

// ==========================================
// ==== AUTHENTICATION MIDDLEWARE ===========
// ==========================================
const auth = (req, res, next) => {
  if (!authConfigurationReady) {
    return res.status(503).json({ error: 'Administrator authentication is not configured. Set JWT_SECRET in the deployment environment.' });
  }
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try { 
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload !== 'object' || payload.admin !== true ||
        payload.authVersion !== Number(setting('admin_auth_version') || 0)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.auth = payload;
    next(); 
  } catch (err) { 
    res.status(401).json({ error: 'Session expired' }); 
  }
};

const staffAuth = (req, res, next) => {
  if (!authConfigurationReady) {
    return res.status(503).json({ error: 'Staff authentication is not configured. Set JWT_SECRET in the deployment environment.' });
  }
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload !== 'object' || payload.staff !== true || !Number.isSafeInteger(payload.staffId)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const staff = db.prepare('SELECT id, active, auth_version FROM staff WHERE id = ?').get(payload.staffId);
    if (!staff || staff.active !== 1 || staff.auth_version !== payload.authVersion) {
      return res.status(401).json({ error: 'Session expired' });
    }
    req.staff = { id: staff.id };
    next();
  } catch (err) {
    res.status(401).json({ error: 'Session expired' });
  }
};

// ==========================================
// ==== WHATSAPP AUTO-RECEIPT ===============
// ==========================================
async function sendWhatsAppReceipt(phone, job) {
  const message = `🧾 *INSTA CAR WASH RECEIPT*\n\n*Receipt:* ${job.ticket_number}\n*Date:* ${new Date().toLocaleString()}\n*Plate:* ${job.plate}\n*Car:* ${job.car_make} ${job.car_model}\n*Service:* ${job.service_name}\n*Total Paid:* KES ${job.amount}\n\nThank you for choosing Insta!`;
  
  if (!process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_ID) return false;
  
  try {
    await axios.post(`https://graph.facebook.com/v18.0/${process.env.WHATSAPP_PHONE_ID}/messages`, { 
      messaging_product: "whatsapp", 
      to: phone, 
      type: "text", 
      text: { body: message } 
    }, { headers: { 'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}` } });
    console.log(`✅ WhatsApp receipt sent to ${phone}`);
    return true;
  } catch (err) { 
    console.error(`❌ WhatsApp Error:`, err.message); 
    return false;
  }
}

// ==========================================
// ==== PUBLIC ROUTES (CUSTOMER FACING) =====
// ==========================================
app.get('/api/services', (req,res) => res.json(db.prepare('SELECT * FROM services WHERE active = 1').all()));
app.get('/api/carwash/services', (req,res) => res.json(db.prepare('SELECT * FROM carwash_services').all()));
app.get('/api/carwash/offers', (req,res) => res.json(db.prepare('SELECT * FROM offers WHERE sector = ? AND active = 1').all('carwash')));
app.get('/api/menu', (req,res) => res.json(db.prepare('SELECT * FROM recipes WHERE available=1').all()));
app.get('/api/reviews', (req,res) => res.json(db.prepare('SELECT * FROM reviews ORDER BY id DESC').all()));
app.get('/api/staff', (req,res) => res.json(db.prepare(`
  SELECT id, name, role FROM staff
  WHERE active = 1 AND username IS NOT NULL AND password_hash IS NOT NULL
  ORDER BY name
`).all()));
app.get('/api/campaigns', (req, res) => {
  const campaigns = db.prepare(`
    SELECT id, kind, title, body, image_url
    FROM campaigns
    WHERE active = 1
      AND (starts_at IS NULL OR datetime(starts_at) <= datetime('now'))
      AND (ends_at IS NULL OR datetime(ends_at) >= datetime('now'))
      AND (kind != 'museum' OR permission_confirmed = 1)
    ORDER BY id DESC
  `).all();
  res.json(campaigns);
});

// Stories (Public Feed)
app.get('/api/stories', (req,res) => {
  const stories = db.prepare('SELECT * FROM stories ORDER BY published_at DESC').all();
  const user_phone = req.query.phone || 'guest';
  stories.forEach(s => {
    s.likes = db.prepare('SELECT COUNT(*) as c FROM story_likes WHERE story_id=?').get(s.id).c;
    s.user_liked = db.prepare('SELECT id FROM story_likes WHERE story_id=? AND user_phone=?').get(s.id, user_phone) ? true : false;
    s.comments = db.prepare('SELECT * FROM story_comments WHERE story_id=? ORDER BY id ASC').all(s.id);
  });
  res.json(stories);
});

app.post('/api/stories/:id/like', (req,res) => {
  const user_phone = typeof req.body?.user_phone === 'string' ? req.body.user_phone.trim().slice(0, 80) : '';
  if (!user_phone) return res.status(400).json({ error: 'A valid session identifier is required.' });
  if (!db.prepare('SELECT id FROM stories WHERE id = ?').get(req.params.id)) {
    return res.status(404).json({ error: 'Story not found.' });
  }
  const existing = db.prepare('SELECT * FROM story_likes WHERE story_id=? AND user_phone=?').get(req.params.id, user_phone);
  if (existing) db.prepare('DELETE FROM story_likes WHERE id=?').run(existing.id);
  else db.prepare('INSERT INTO story_likes (story_id, user_phone) VALUES (?,?)').run(req.params.id, user_phone);
  res.json({ ok: true });
});

app.post('/api/stories/:id/comment', (req,res) => {
  const name = typeof req.body?.customer_name === 'string' ? req.body.customer_name.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!db.prepare('SELECT id FROM stories WHERE id = ?').get(req.params.id)) {
    return res.status(404).json({ error: 'Story not found.' });
  }
  if (!name || name.length > 100 || !text || text.length > 1000) {
    return res.status(400).json({ error: 'Name and comment are required; the name must be at most 100 characters and comment at most 1,000.' });
  }
  db.prepare('INSERT INTO story_comments (story_id, customer_name, text) VALUES (?,?,?)').run(req.params.id, name, text);
  res.json({ ok: true });
});

// Car Wash Check-In & Tracking
app.post('/api/carwash/checkin', (req,res) => {
  const { plate, customer_name, phone, car_make, car_model, service_id, estimated_pickup } = req.body || {};
  const service = db.prepare('SELECT id, name, price FROM carwash_services WHERE id = ?').get(service_id);
  if (!service) return res.status(400).json({ error: 'Choose an available car-wash service.' });
  if (typeof plate !== 'string' || plate.trim().length < 2 || plate.length > 20 ||
      typeof customer_name !== 'string' || !customer_name.trim() || customer_name.length > 120 ||
      typeof phone !== 'string' || !/^[+0-9 ()-]{7,20}$/.test(phone) ||
      typeof car_make !== 'string' || !car_make.trim() || car_make.length > 80 ||
      typeof car_model !== 'string' || car_model.length > 80) {
    return res.status(400).json({ error: 'Provide a valid name, phone, plate and vehicle make.' });
  }
  const ticket = `TKT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const tracking_code = `INS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const createJob = db.transaction(() => {
    const result = db.prepare(`INSERT INTO carwash_jobs (ticket_number, tracking_code, plate, customer_name, phone, car_make, car_model, service_name, amount, staff_id, estimated_pickup) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(ticket, tracking_code, plate.trim().toUpperCase(), customer_name.trim(), phone.trim(), car_make.trim(), car_model.trim(), service.name, service.price, null, estimated_pickup || null);
    db.prepare('INSERT INTO customers (name, phone) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name')
      .run(customer_name.trim(), phone.trim());
    db.prepare('INSERT INTO job_events (entity_type, entity_id, event_key, event_type, details) VALUES (?, ?, ?, ?, ?)')
      .run('carwash_job', result.lastInsertRowid, `job-created-${tracking_code}`, 'job_created', JSON.stringify({ service: service.name }));
  });
  createJob();
  res.json({ ok: true, ticket, tracking_code });
});

app.get('/api/carwash/track/:code', (req,res) => {
  const job = db.prepare(`
    SELECT id, ticket_number, tracking_code, plate, car_make, car_model, service_name, amount, status, payment_status, estimated_pickup, created_at, phone
    FROM carwash_jobs WHERE tracking_code = ?
  `).get(req.params.code);
  if(!job) return res.status(404).json({ error: 'Job not found' });
  const loyalty = db.prepare('SELECT loyalty_points FROM customers WHERE phone=?').get(job.phone);
  delete job.phone;
  res.json({ job, loyalty });
});

// Cleaning Bookings
app.post('/api/bookings', (req,res) => {
  const { customer_name, phone, address, quantity, service_id, staff_id, preferred_date, preferred_time, measurements, special_instructions } = req.body || {};
  const assignedStaffId = staff_id === undefined || staff_id === null || staff_id === '' ? null : Number(staff_id);
  const service = db.prepare('SELECT id, name, price FROM services WHERE id = ?').get(service_id);
  if (!service) return res.status(400).json({ error: 'Choose an available cleaning service.' });
  const count = Number(quantity);
  if (typeof customer_name !== 'string' || !customer_name.trim() || customer_name.length > 120 ||
      typeof phone !== 'string' || !/^[+0-9 ()-]{7,20}$/.test(phone) ||
      typeof address !== 'string' || !address.trim() || address.length > 500 ||
      !Number.isSafeInteger(count) || count < 1 || count > 100 ||
      (preferred_date && !/^\d{4}-\d{2}-\d{2}$/.test(preferred_date)) ||
      (preferred_time && !/^\d{2}:\d{2}$/.test(preferred_time)) ||
      (measurements && (typeof measurements !== 'string' || measurements.length > 200)) ||
      (special_instructions && (typeof special_instructions !== 'string' || special_instructions.length > 2000))) {
    return res.status(400).json({ error: 'Check the booking details and try again.' });
  }
  if (assignedStaffId !== null &&
      (!Number.isSafeInteger(assignedStaffId) ||
       !db.prepare('SELECT id FROM staff WHERE id = ? AND active = 1 AND username IS NOT NULL AND password_hash IS NOT NULL').get(assignedStaffId))) {
    return res.status(400).json({ error: 'Choose an available cleaner or leave the assignment blank.' });
  }
  const bookingRef = `CLN-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const insertBooking = db.prepare(`
    INSERT INTO bookings
      (customer_name, phone, service, quantity, estimate, address, staff_id, booking_ref, preferred_date, preferred_time, measurements, special_instructions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const createBooking = db.transaction(() => {
    const result = insertBooking.run(
      customer_name.trim(), phone.trim(), service.name, count, service.price * count, address.trim(),
      assignedStaffId, bookingRef, preferred_date || null, preferred_time || null,
      measurements?.trim() || null, special_instructions?.trim() || null
    );
    db.prepare('INSERT INTO customers (name, phone) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name')
      .run(customer_name.trim(), phone.trim());
    db.prepare('INSERT INTO job_events (entity_type, entity_id, event_key, event_type, details) VALUES (?, ?, ?, ?, ?)')
      .run('cleaning_booking', result.lastInsertRowid, `booking-created-${bookingRef}`, 'booking_created', JSON.stringify({ service: service.name }));
    return result;
  });
  const result = createBooking();
  res.status(201).json({ ok: true, id: result.lastInsertRowid, booking_ref: bookingRef });
});

app.get('/api/bookings/track/:reference', (req, res) => {
  const booking = db.prepare(`
    SELECT booking_ref, service, quantity, status, payment_status, preferred_date, preferred_time, created_at
    FROM bookings WHERE booking_ref = ?
  `).get(req.params.reference);
  if (!booking) return res.status(404).json({ error: 'Booking not found. Check the reference and try again.' });
  res.json(booking);
});

// Kitchen Orders
app.post('/api/orders', (req,res) => {
  const { customer_name, phone, address, items } = req.body || {};
  if (typeof customer_name !== 'string' || !customer_name.trim() || customer_name.length > 120 ||
      typeof phone !== 'string' || !/^[+0-9 ()-]{7,20}$/.test(phone) ||
      typeof address !== 'string' || !address.trim() || address.length > 500 ||
      !Array.isArray(items) || items.length < 1 || items.length > 50) {
    return res.status(400).json({ error: 'Provide valid contact, delivery and order details.' });
  }
  const resolved = [];
  for (const item of items) {
    const recipeId = Number(item?.recipe_id);
    const quantity = Number(item?.quantity);
    if (!Number.isSafeInteger(recipeId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
      return res.status(400).json({ error: 'Each order item must have a valid product and quantity.' });
    }
    const recipe = db.prepare('SELECT id, name, price FROM recipes WHERE id = ? AND available = 1').get(recipeId);
    if (!recipe) return res.status(400).json({ error: 'An item in this order is unavailable. Refresh the menu and try again.' });
    resolved.push({ recipe, quantity });
  }
  const total = resolved.reduce((sum, item) => sum + item.recipe.price * item.quantity, 0);
  const createOrder = db.transaction(() => {
    const order = db.prepare('INSERT INTO orders (customer_name, phone, address, total) VALUES (?,?,?,?)')
      .run(customer_name.trim(), phone.trim(), address.trim(), total);
    const insertItem = db.prepare('INSERT INTO order_items (order_id, recipe_id, recipe_name, quantity, price) VALUES (?,?,?,?,?)');
    for (const item of resolved) {
      insertItem.run(order.lastInsertRowid, item.recipe.id, item.recipe.name, item.quantity, item.recipe.price);
    }
    db.prepare('INSERT INTO customers (name, phone) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name')
      .run(customer_name.trim(), phone.trim());
    db.prepare('INSERT INTO job_events (entity_type, entity_id, event_key, event_type) VALUES (?, ?, ?, ?)')
      .run('kitchen_order', order.lastInsertRowid, `order-created-${order.lastInsertRowid}`, 'order_created');
    return order;
  });
  const order = createOrder();
  res.status(201).json({ ok: true, id: order.lastInsertRowid, total });
});

// Water Delivery
app.post('/api/water/order', (req,res) => {
  const { customer_name, phone, address } = req.body || {};
  const quantity = Number(req.body?.quantity);
  if (typeof customer_name !== 'string' || !customer_name.trim() || customer_name.length > 120 ||
      typeof phone !== 'string' || !/^[+0-9 ()-]{7,20}$/.test(phone) ||
      typeof address !== 'string' || !address.trim() || address.length > 500 ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    return res.status(400).json({ error: 'Provide valid contact, delivery and quantity details.' });
  }
  const total = quantity * 2700;
  const info = db.transaction(() => {
    const order = db.prepare(`INSERT INTO water_orders (customer_name, phone, address, quantity, total) VALUES (?,?,?,?,?)`)
      .run(customer_name.trim(), phone.trim(), address.trim(), quantity, total);
    db.prepare('INSERT INTO customers (name, phone) VALUES (?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name')
      .run(customer_name.trim(), phone.trim());
    return order;
  })();
  res.status(201).json({ id: info.lastInsertRowid, total });
});

// M-Pesa Simulator
app.post('/api/mpesa/stkpush', (req, res) => {
  res.status(503).json({ error: 'M-Pesa payments are not configured for this installation. Contact the business to arrange payment.' });
});

// ==========================================
// ==== ADMIN AUTH ==========================
// ==========================================
const adminLoginAttempts = new Map();
const staffLoginAttempts = new Map();
app.post('/api/admin/login', (req,res) => {
  if (!authConfigurationReady || !setting('admin_password_hash')) {
    return res.status(503).json({ error: 'Administrator sign-in is unavailable until JWT_SECRET and ADMIN_PASSWORD are configured.' });
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  for (const [address, attempt] of adminLoginAttempts) {
    if (now - attempt.startedAt >= 15 * 60 * 1000) adminLoginAttempts.delete(address);
  }
  const attempt = adminLoginAttempts.get(ip);
  if (attempt?.count >= 10) return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (verifyPassword(password, setting('admin_password_hash'))) {
    adminLoginAttempts.delete(ip);
    return res.json({
      token: jwt.sign({ admin: true, authVersion: Number(setting('admin_auth_version') || 0) }, JWT_SECRET, { expiresIn: '8h' })
    });
  }
  adminLoginAttempts.set(ip, {
    count: (attempt?.count || 0) + 1,
    startedAt: attempt?.startedAt || now
  });
  res.status(401).json({ error:'Wrong password' });
});

app.post('/api/staff/login', (req, res) => {
  if (!authConfigurationReady) {
    return res.status(503).json({ error: 'Staff sign-in is unavailable until JWT_SECRET is configured.' });
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  for (const [address, attempt] of staffLoginAttempts) {
    if (now - attempt.startedAt >= 15 * 60 * 1000) staffLoginAttempts.delete(address);
  }
  const attempt = staffLoginAttempts.get(ip);
  if (attempt?.count >= 10) return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const staff = db.prepare('SELECT id, username, password_hash, active, auth_version FROM staff WHERE username = ?').get(username);
  if (staff?.active === 1 && verifyPassword(password, staff.password_hash)) {
    staffLoginAttempts.delete(ip);
    return res.json({
      token: jwt.sign({ staff: true, staffId: staff.id, authVersion: staff.auth_version }, JWT_SECRET, { expiresIn: '8h' })
    });
  }
  staffLoginAttempts.set(ip, {
    count: (attempt?.count || 0) + 1,
    startedAt: attempt?.startedAt || now
  });
  res.status(401).json({ error: 'Username or password is incorrect.' });
});

app.get('/api/staff/me', staffAuth, (req, res) => {
  const staff = db.prepare('SELECT id, name, role, username FROM staff WHERE id = ?').get(req.staff.id);
  res.json(staff);
});

app.get('/api/staff/jobs', staffAuth, (req, res) => {
  const cleaning = db.prepare(`
    SELECT id, 'cleaning' AS type, booking_ref AS reference, service AS description,
           customer_name, phone, address, preferred_date, preferred_time, status, created_at
    FROM bookings WHERE staff_id = ? ORDER BY id DESC LIMIT 100
  `).all(req.staff.id);
  const carwash = db.prepare(`
    SELECT id, 'carwash' AS type, ticket_number AS reference,
           service_name || ' · ' || plate AS description, customer_name, phone,
           NULL AS address, NULL AS preferred_date, estimated_pickup AS preferred_time,
           status, created_at
    FROM carwash_jobs WHERE staff_id = ? ORDER BY id DESC LIMIT 100
  `).all(req.staff.id);
  res.json([...cleaning, ...carwash].sort((a, b) => b.id - a.id));
});

app.patch('/api/staff/jobs/:type/:id', staffAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid job.' });
  if (req.params.type === 'cleaning') {
    const status = req.body?.status;
    if (!['in_progress', 'completed', 'delivered'].includes(status)) {
      return res.status(400).json({ error: 'Choose a supported cleaning job status.' });
    }
    const result = db.prepare('UPDATE bookings SET status = ? WHERE id = ? AND staff_id = ?').run(status, id, req.staff.id);
    if (!result.changes) return res.status(404).json({ error: 'Assigned cleaning job not found.' });
    db.prepare("UPDATE jobs SET status = ?, completed_at = CASE WHEN ? IN ('completed', 'delivered') THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE booking_id = ?")
      .run(status, status, id);
  } else if (req.params.type === 'carwash') {
    const status = req.body?.status;
    if (!['IN_PROGRESS', 'COMPLETED'].includes(status)) {
      return res.status(400).json({ error: 'Choose a supported car-wash job status.' });
    }
    const result = db.prepare('UPDATE carwash_jobs SET status = ? WHERE id = ? AND staff_id = ?').run(status, id, req.staff.id);
    if (!result.changes) return res.status(404).json({ error: 'Assigned car-wash job not found.' });
    db.prepare("UPDATE jobs SET status = ?, completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE carwash_job_id = ?")
      .run(status === 'COMPLETED' ? 'completed' : 'in_progress', status, id);
  } else {
    return res.status(404).json({ error: 'Job type not found.' });
  }
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run(`staff:${req.staff.id}`, 'job_status_updated', req.params.type, String(id), JSON.stringify({ status: req.body.status }));
  res.json({ ok: true });
});

app.post('/api/admin/password', auth, (req, res) => {
  const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  if (!verifyPassword(currentPassword, setting('admin_password_hash'))) {
    return res.status(401).json({ error: 'Current administrator password is incorrect.' });
  }
  if (newPassword.length < 12 || newPassword.length > 200) {
    return res.status(400).json({ error: 'New password must be between 12 and 200 characters.' });
  }
  const nextVersion = Number(setting('admin_auth_version') || 0) + 1;
  const updatePassword = db.transaction(() => {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(hashPassword(newPassword), 'admin_password_hash');
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(String(nextVersion), 'admin_auth_version');
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, details) VALUES (?, ?, ?, ?)')
      .run('admin', 'password_changed', 'admin_account', '{}');
  });
  updatePassword();
  res.json({ ok: true, message: 'Administrator password changed. Sign in again with the new password.' });
});

// ==========================================
// ==== INSTA ECOSYSTEM: CUSTOMERS ==========
// ==========================================
app.get('/api/admin/customers', auth, (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  let query = `
    SELECT c.*,
      (SELECT COUNT(*) FROM bookings b WHERE b.phone = c.phone) +
      (SELECT COUNT(*) FROM carwash_jobs cj WHERE cj.phone = c.phone) AS booking_count
    FROM customers c
  `;
  const params = [];
  if (search) {
    query += ` WHERE c.name LIKE ? OR c.phone LIKE ? OR COALESCE(c.email, '') LIKE ?`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  query += ' ORDER BY c.updated_at DESC, c.id DESC LIMIT 500';
  res.json(db.prepare(query).all(...params));
});

app.post('/api/admin/customers', auth, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const customerType = req.body?.customer_type === 'corporate' ? 'corporate' : 'individual';
  if (!name || name.length > 120 || !/^[+0-9 ()-]{7,20}$/.test(phone)) {
    return res.status(400).json({ error: 'Provide a valid customer name and phone number.' });
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ error: 'Provide a valid email address.' });
  }
  const existing = db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
  if (existing) return res.status(409).json({ error: 'A customer with this phone number already exists.' });
  const result = db.prepare(`
    INSERT INTO customers (name, phone, email, customer_type, billing_address, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    name,
    phone,
    email || null,
    customerType,
    typeof req.body?.billing_address === 'string' ? req.body.billing_address.trim().slice(0, 500) : null,
    typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null
  );
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', 'customer_created', 'customer', String(result.lastInsertRowid), '{}');
  res.status(201).json({ id: result.lastInsertRowid });
});

app.patch('/api/admin/customers/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid customer.' });
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : customer.name;
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : customer.phone;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : (customer.email || '');
  if (!name || name.length > 120 || !/^[+0-9 ()-]{7,20}$/.test(phone)) {
    return res.status(400).json({ error: 'Provide a valid customer name and phone number.' });
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ error: 'Provide a valid email address.' });
  }
  const duplicate = db.prepare('SELECT id FROM customers WHERE phone = ? AND id != ?').get(phone, id);
  if (duplicate) return res.status(409).json({ error: 'Another customer uses this phone number.' });
  db.prepare(`
    UPDATE customers SET name=?, phone=?, email=?, customer_type=?, billing_address=?, notes=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=?
  `).run(
    name,
    phone,
    email || null,
    req.body?.customer_type === 'corporate' ? 'corporate' : 'individual',
    typeof req.body?.billing_address === 'string' ? req.body.billing_address.trim().slice(0, 500) : (customer.billing_address || null),
    typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : (customer.notes || null),
    id
  );
  res.json({ ok: true });
});

// ==========================================
// ==== INSTA ECOSYSTEM: QUOTATIONS =========
// ==========================================
app.get('/api/admin/quotations', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM quotations ORDER BY id DESC LIMIT 500').all());
});

app.post('/api/admin/quotations', auth, (req, res) => {
  const customerName = typeof req.body?.customer_name === 'string' ? req.body.customer_name.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const serviceName = typeof req.body?.service_name === 'string' ? req.body.service_name.trim() : '';
  const subtotal = Number(req.body?.subtotal);
  const discount = Number(req.body?.discount || 0);
  const tax = Number(req.body?.tax || 0);
  if (!customerName || customerName.length > 120 || !/^[+0-9 ()-]{7,20}$/.test(phone) ||
      !serviceName || serviceName.length > 160 || !Number.isSafeInteger(subtotal) ||
      subtotal < 0 || !Number.isSafeInteger(discount) || discount < 0 ||
      !Number.isSafeInteger(tax) || tax < 0) {
    return res.status(400).json({ error: 'Provide valid customer, service and quotation amounts.' });
  }
  const total = subtotal - discount + tax;
  if (total < 0) return res.status(400).json({ error: 'Quotation total cannot be negative.' });
  let customer = db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
  if (!customer) {
    const created = db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(customerName, phone);
    customer = { id: created.lastInsertRowid };
  }
  const quotationNumber = `QT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const result = db.prepare(`
    INSERT INTO quotations
      (quotation_number, customer_id, customer_name, phone, service_category, service_name, location, details, subtotal, discount, tax, total, status, valid_until, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    quotationNumber,
    customer.id,
    customerName,
    phone,
    typeof req.body?.service_category === 'string' ? req.body.service_category.trim().slice(0, 80) : 'cleaning',
    serviceName,
    typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 500) : null,
    typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 4000) : '',
    subtotal,
    discount,
    tax,
    total,
    'draft',
    typeof req.body?.valid_until === 'string' ? req.body.valid_until : null,
    typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null
  );
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', 'quotation_created', 'quotation', String(result.lastInsertRowid), JSON.stringify({ quotation_number: quotationNumber, total }));
  res.status(201).json({ id: result.lastInsertRowid, quotation_number: quotationNumber, total });
});

app.post('/api/admin/quotations/:id/confirm', auth, (req, res) => {
  const id = Number(req.params.id);
  const quotation = db.prepare('SELECT * FROM quotations WHERE id = ?').get(id);
  if (!quotation) return res.status(404).json({ error: 'Quotation not found.' });
  if (quotation.status === 'cancelled') return res.status(409).json({ error: 'A cancelled quotation cannot be confirmed.' });
  if (quotation.status === 'confirmed') return res.status(409).json({ error: 'This quotation has already been confirmed.' });
  const staffId = req.body?.staff_id === null || req.body?.staff_id === '' || req.body?.staff_id === undefined
    ? null
    : Number(req.body.staff_id);
  if (staffId !== null &&
      (!Number.isSafeInteger(staffId) ||
       !db.prepare('SELECT id FROM staff WHERE id = ? AND active = 1').get(staffId))) {
    return res.status(400).json({ error: 'Choose an active staff member or leave the assignment blank.' });
  }
  const scheduledAt = typeof req.body?.scheduled_at === 'string' ? req.body.scheduled_at.trim() : '';
  if (scheduledAt && !Number.isFinite(Date.parse(scheduledAt))) {
    return res.status(400).json({ error: 'The scheduled date and time is invalid.' });
  }
  const jobNumber = `JOB-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const confirm = db.transaction(() => {
    db.prepare("UPDATE quotations SET status='confirmed' WHERE id=?").run(id);
    const job = db.prepare(`
      INSERT INTO jobs
        (job_number, customer_id, quotation_id, service_category, service_name, location, staff_id, status, total_amount, payment_status, scheduled_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, 'unpaid', ?)
    `).run(
      jobNumber,
      quotation.customer_id,
      quotation.id,
      quotation.service_category,
      quotation.service_name,
      quotation.location,
      staffId,
      quotation.total,
      scheduledAt || null
    );
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
      .run('admin', 'quotation_confirmed', 'quotation', String(id), JSON.stringify({ job_number: jobNumber }));
    return job.lastInsertRowid;
  });
  const jobId = confirm();
  res.json({ ok: true, job_id: jobId, job_number: jobNumber });
});

// ==========================================
// ==== INSTA ECOSYSTEM: INVOICES ==========
// ==========================================
function nextJournalNumber() {
  return `JE-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function postBalancedJournal(description, entityType, entityId, lines) {
  const debit = lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0);
  if (debit !== credit) throw new Error('Journal entry is not balanced.');
  const entry = db.prepare(`
    INSERT INTO journal_entries (entry_number, description, entity_type, entity_id)
    VALUES (?, ?, ?, ?)
  `).run(nextJournalNumber(), description, entityType, String(entityId));
  const insertLine = db.prepare(`
    INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, memo)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const line of lines) {
    insertLine.run(entry.lastInsertRowid, line.account_id, line.debit, line.credit, line.memo || null);
  }
  return entry.lastInsertRowid;
}

app.get('/api/admin/invoices', auth, (req, res) => {
  const invoices = db.prepare(`
    SELECT i.*, c.name AS customer_name, c.phone AS customer_phone, j.job_number
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    LEFT JOIN jobs j ON j.id = i.job_id
    ORDER BY i.id DESC LIMIT 500
  `).all();
  for (const invoice of invoices) {
    invoice.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(invoice.id);
  }
  res.json(invoices);
});

app.post('/api/admin/invoices', auth, (req, res) => {
  const jobId = Number(req.body?.job_id);
  const job = Number.isSafeInteger(jobId) ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) : null;
  if (!job) return res.status(400).json({ error: 'Choose a valid job to invoice.' });
  if (db.prepare('SELECT id FROM invoices WHERE job_id = ?').get(jobId)) {
    return res.status(409).json({ error: 'This job already has an invoice.' });
  }
  const description = typeof req.body?.description === 'string' && req.body.description.trim()
    ? req.body.description.trim().slice(0, 2000)
    : `${job.service_name} service`;
  const subtotal = Number.isSafeInteger(Number(req.body?.subtotal)) ? Number(req.body.subtotal) : job.total_amount;
  const discount = Number.isSafeInteger(Number(req.body?.discount)) ? Number(req.body.discount) : 0;
  const tax = Number.isSafeInteger(Number(req.body?.tax)) ? Number(req.body.tax) : 0;
  if (subtotal < 0 || discount < 0 || tax < 0) {
    return res.status(400).json({ error: 'Invoice amounts cannot be negative.' });
  }
  const total = subtotal - discount + tax;
  if (total < 0) return res.status(400).json({ error: 'Invoice total cannot be negative.' });
  const invoiceNumber = `INV-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const createInvoice = db.transaction(() => {
    const invoice = db.prepare(`
      INSERT INTO invoices
        (invoice_number, customer_id, job_id, subtotal, discount, tax, total, amount_paid, status, due_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'issued', ?, ?)
    `).run(
      invoiceNumber,
      job.customer_id,
      job.id,
      subtotal,
      discount,
      tax,
      total,
      typeof req.body?.due_at === 'string' ? req.body.due_at : null,
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : null
    );
    db.prepare(`
      INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, line_total)
      VALUES (?, ?, 1, ?, ?)
    `).run(invoice.lastInsertRowid, description, total, total);
    if (total > 0) {
      const receivable = db.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get('1100');
      const revenue = db.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get('4000');
      postBalancedJournal(
        `Invoice ${invoiceNumber}`,
        'invoice',
        invoice.lastInsertRowid,
        [
          { account_id: receivable.id, debit: total, credit: 0, memo: 'Customer receivable' },
          { account_id: revenue.id, debit: 0, credit: total, memo: 'Service revenue' }
        ]
      );
    }
    db.prepare('UPDATE jobs SET payment_status = ? WHERE id = ?').run(total === 0 ? 'paid' : 'unpaid', job.id);
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
      .run('admin', 'invoice_created', 'invoice', String(invoice.lastInsertRowid), JSON.stringify({ invoice_number: invoiceNumber, total }));
    return invoice.lastInsertRowid;
  });
  const invoiceId = createInvoice();
  res.status(201).json({ id: invoiceId, invoice_number: invoiceNumber, total });
});

app.post('/api/admin/invoices/:id/payments', auth, (req, res) => {
  const id = Number(req.params.id);
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
  const amount = Number(req.body?.amount);
  const method = typeof req.body?.method === 'string' ? req.body.method.trim() : '';
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
  if (!Number.isSafeInteger(amount) || amount < 1 ||
      !['Cash', 'M-Pesa', 'Bank transfer', 'Card'].includes(method)) {
    return res.status(400).json({ error: 'Provide a positive amount and a supported payment method.' });
  }
  if (reference && db.prepare('SELECT id FROM payments WHERE reference = ?').get(reference)) {
    return res.status(409).json({ error: 'That payment reference has already been recorded.' });
  }
  if (amount + invoice.amount_paid > invoice.total) {
    return res.status(400).json({ error: 'Payment exceeds the outstanding invoice balance.' });
  }
  const record = db.transaction(() => {
    db.prepare(`
      INSERT INTO payments (job_id, invoice_id, amount, method, reference, verification_status, reconciliation_status)
      VALUES (?, ?, ?, ?, ?, 'verified', 'pending')
    `).run(invoice.job_id, invoice.id, amount, method, reference || null);
    const amountPaid = invoice.amount_paid + amount;
    const status = amountPaid >= invoice.total ? 'paid' : 'partial';
    db.prepare('UPDATE invoices SET amount_paid=?, status=? WHERE id=?').run(amountPaid, status, invoice.id);
    if (invoice.job_id) {
      db.prepare('UPDATE jobs SET payment_status=? WHERE id=?').run(status, invoice.job_id);
    }
    const receivable = db.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get('1100');
    const cashCode = method === 'M-Pesa' ? '1010' : '1000';
    const cash = db.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get(cashCode);
    postBalancedJournal(
      `Payment for invoice ${invoice.invoice_number}`,
      'invoice_payment',
      invoice.id,
      [
        { account_id: cash.id, debit: amount, credit: 0, memo: method },
        { account_id: receivable.id, debit: 0, credit: amount, memo: 'Customer payment' }
      ]
    );
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
      .run('admin', 'invoice_payment_recorded', 'invoice', String(invoice.id), JSON.stringify({ amount, method, reference: reference || null }));
  });
  record();
  res.json({ ok: true, amount_paid: invoice.amount_paid + amount, status: invoice.amount_paid + amount >= invoice.total ? 'paid' : 'partial' });
});

app.get('/api/admin/ecosystem/summary', auth, (req, res) => {
  res.json({
    customers: db.prepare('SELECT COUNT(*) AS count FROM customers').get().count,
    quotations: db.prepare('SELECT COUNT(*) AS count FROM quotations').get().count,
    openJobs: db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE status NOT IN ('completed', 'cancelled')").get().count,
    outstandingInvoices: db.prepare("SELECT COALESCE(SUM(total - amount_paid), 0) AS amount FROM invoices WHERE status != 'paid'").get().amount,
    paidRevenue: db.prepare('SELECT COALESCE(SUM(amount_paid), 0) AS amount FROM invoices').get().amount,
    serviceJobs: db.prepare(`
      SELECT COALESCE(service_category, 'unclassified') AS category, COUNT(*) AS jobs
      FROM jobs GROUP BY service_category ORDER BY jobs DESC
    `).all()
  });
});

app.get('/api/admin/settings', auth, (req, res) => {
  res.json(db.prepare('SELECT key, value FROM company_settings ORDER BY key').all());
});

app.patch('/api/admin/settings', auth, (req, res) => {
  const allowed = new Set(['company_name', 'tagline', 'currency']);
  const entries = Object.entries(req.body || {}).filter(([key]) => allowed.has(key));
  if (!entries.length) return res.status(400).json({ error: 'No supported settings were provided.' });
  const save = db.transaction(() => {
    const update = db.prepare(`
      INSERT INTO company_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP
    `);
    for (const [key, value] of entries) {
      if (typeof value !== 'string' || value.length > 120) {
        throw new Error('Setting values must be text and 120 characters or fewer.');
      }
      update.run(key, value.trim());
    }
  });
  try {
    save();
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  res.json({ ok: true });
});

const campaignKinds = new Set(['hero', 'slide', 'wanted', 'challenge', 'banner', 'dirt-boss', 'museum']);
function validateCampaign(body) {
  if (!body || !campaignKinds.has(body.kind)) return 'Choose a supported campaign type.';
  if (typeof body.title !== 'string' || !body.title.trim() || body.title.length > 180) {
    return 'Title is required and must be 180 characters or fewer.';
  }
  if (typeof body.body !== 'string' || body.body.length > 4000) {
    return 'Campaign text must be 4,000 characters or fewer.';
  }
  if (typeof body.image_url !== 'string' || body.image_url.length > 2048) {
    return 'Image URL must be 2,048 characters or fewer.';
  }
  if (body.kind === 'museum' && body.permission_confirmed !== true) {
    return 'Confirm permission to publish the real transformation and its photographs.';
  }
  if (body.image_url && !(
    /^\/uploads\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|mp4|webm|mov)$/i.test(body.image_url) ||
    (() => {
      try { return new URL(body.image_url).protocol === 'https:'; }
      catch { return false; }
    })()
  )) {
    return 'Use an HTTPS image URL or a supported uploaded media path.';
  }
  for (const field of ['starts_at', 'ends_at']) {
    if (body[field] && !Number.isFinite(Date.parse(body[field]))) {
      return `The ${field.replace('_', ' ')} date is invalid.`;
    }
  }
  if (body.starts_at && body.ends_at && Date.parse(body.ends_at) < Date.parse(body.starts_at)) {
    return 'The end date must be after the start date.';
  }
  return null;
}

app.get('/api/admin/campaigns', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM campaigns ORDER BY id DESC').all());
});

app.post('/api/admin/campaigns', auth, (req, res) => {
  const error = validateCampaign(req.body);
  if (error) return res.status(400).json({ error });
  const result = db.prepare(`
    INSERT INTO campaigns (kind, title, body, image_url, active, permission_confirmed, starts_at, ends_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.body.kind,
    req.body.title.trim(),
    req.body.body.trim(),
    req.body.image_url.trim(),
    req.body.active === false || req.body.active === 0 || req.body.active === '0' ? 0 : 1,
    req.body.permission_confirmed === true ? 1 : 0,
    req.body.starts_at || null,
    req.body.ends_at || null
  );
  res.status(201).json({ id: result.lastInsertRowid });
});

app.patch('/api/admin/campaigns/:id', auth, (req, res) => {
  const error = validateCampaign(req.body);
  if (error) return res.status(400).json({ error });
  const result = db.prepare(`
    UPDATE campaigns
    SET kind = ?, title = ?, body = ?, image_url = ?, active = ?, permission_confirmed = ?, starts_at = ?, ends_at = ?
    WHERE id = ?
  `).run(
    req.body.kind,
    req.body.title.trim(),
    req.body.body.trim(),
    req.body.image_url.trim(),
    req.body.active === false || req.body.active === 0 || req.body.active === '0' ? 0 : 1,
    req.body.permission_confirmed === true ? 1 : 0,
    req.body.starts_at || null,
    req.body.ends_at || null,
    req.params.id
  );
  if (!result.changes) return res.status(404).json({ error: 'Campaign not found.' });
  res.json({ ok: true });
});

app.delete('/api/admin/campaigns/:id', auth, (req, res) => {
  const result = db.prepare('DELETE FROM campaigns WHERE id = ?').run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Campaign not found.' });
  res.json({ ok: true });
});

// ==========================================
// ==== ADMIN: DASHBOARD STATS ==============
// ==========================================
app.get('/api/admin/dashboard', auth, (req,res) => {
  const today = "date(created_at) = date('now')";
  const revCarwash = db.prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE ${today}`).get().s;
  const revCleaning = db.prepare(`SELECT SUM(estimate) as s FROM bookings WHERE ${today} AND payment_status='paid'`).get().s || 0;
  const expenses = db.prepare(`SELECT SUM(amount) as s FROM expenses WHERE ${today}`).get().s || 0;
  const revenue = revCarwash + revCleaning;
  const outstandingCarwash = db.prepare(`
    SELECT COALESCE(SUM(MAX(j.amount - COALESCE(p.total_paid, 0), 0)), 0) AS total
    FROM carwash_jobs j
    LEFT JOIN (SELECT job_id, SUM(amount) AS total_paid FROM payments GROUP BY job_id) p ON p.job_id = j.id
    WHERE date(j.created_at) = date('now')
  `).get().total;
  const outstandingCleaning = db.prepare(`SELECT COALESCE(SUM(estimate), 0) AS total FROM bookings WHERE ${today} AND payment_status != 'paid'`).get().total;
  
  res.json({
    totalRevenue: revenue,
    totalExpenses: expenses,
    netProfit: revenue - expenses,
    outstandingPayments: outstandingCarwash + outstandingCleaning,
    activeJobs: db.prepare(`SELECT COUNT(*) as c FROM carwash_jobs WHERE ${today} AND status != 'COMPLETED'`).get().c +
      db.prepare(`SELECT COUNT(*) as c FROM bookings WHERE ${today} AND status != 'delivered'`).get().c,
    unreadOrders: db.prepare(`SELECT COUNT(*) as c FROM orders WHERE ${today} AND status = 'pending'`).get().c
  });
});

// (To be continued in Part 2)
// ==========================================
// ==== ADMIN: LIVE CAR WASH QUEUE ==========
// ==========================================
app.get('/api/admin/carwash/jobs', auth, (req,res) => {
  try {
    const jobs = db.prepare(`
      SELECT j.*, s.name as staff_name 
      FROM carwash_jobs j 
      LEFT JOIN staff s ON j.staff_id = s.id 
      WHERE date(j.created_at) = date('now') 
      ORDER BY j.id DESC
    `).all();
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// History & Search
app.get('/api/admin/carwash/history', auth, (req,res) => {
  const { plate, date } = req.query;
  let q = `SELECT j.*, s.name as staff_name FROM carwash_jobs j LEFT JOIN staff s ON j.staff_id = s.id WHERE 1=1`;
  const p = [];
  if(plate) { q += ` AND j.plate LIKE ?`; p.push(`%${plate}%`); }
  if(date) { q += ` AND date(j.created_at) = ?`; p.push(date); }
  q += ` ORDER BY j.id DESC LIMIT 100`;
  res.json(db.prepare(q).all(...p));
});

// Mark Job Complete
app.patch('/api/admin/carwash/jobs/:id', auth, (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid car-wash job.' });
  if (!['IN_PROGRESS', 'AWAITING_INSPECTION', 'COMPLETED', 'CANCELLED'].includes(req.body?.status)) {
    return res.status(400).json({ error: 'Choose a supported car-wash job status.' });
  }
  const result = db.prepare('UPDATE carwash_jobs SET status=? WHERE id=?').run(req.body.status, id);
  if (!result.changes) return res.status(404).json({ error: 'Car-wash job not found.' });
  db.prepare("UPDATE jobs SET status = ?, completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE carwash_job_id = ?")
    .run(req.body.status === 'COMPLETED' ? 'completed' : 'in_progress', req.body.status, id);
  res.json({ ok: true });
});

// ==========================================
// ==== ADMIN: PAYMENTS & RECEIPTS ==========
// ==========================================
app.post('/api/admin/carwash/pay', auth, (req,res) => {
  const jobId = Number(req.body?.job_id);
  const amount = Number(req.body?.amount);
  const method = typeof req.body?.method === 'string' ? req.body.method.trim() : '';
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
  if (!Number.isSafeInteger(jobId) || !Number.isSafeInteger(amount) || amount < 1 ||
      !['Cash', 'M-Pesa'].includes(method) ||
      (method === 'M-Pesa' && (!reference || reference.length > 100))) {
    return res.status(400).json({ error: 'Provide a valid job, positive amount, payment method and M-Pesa reference when applicable.' });
  }
  if (reference && db.prepare('SELECT id FROM payments WHERE reference = ?').get(reference)) {
    return res.status(409).json({ error: 'That payment reference has already been recorded.' });
  }
  const job = db.prepare('SELECT * FROM carwash_jobs WHERE id = ?').get(jobId);
  if (!job) return res.status(404).json({ error: 'Car-wash job not found.' });
  if (job.payment_status === 'PAID') return res.status(409).json({ error: 'This job is already fully paid.' });
  const totalPaidBefore = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE job_id = ?').get(jobId).total;
  if (amount + totalPaidBefore > job.amount) {
    return res.status(400).json({ error: 'Payment exceeds the outstanding job balance.' });
  }
  const recordPayment = db.transaction(() => {
    db.prepare('INSERT INTO payments (job_id, amount, method, reference) VALUES (?, ?, ?, ?)')
      .run(jobId, amount, method, reference || null);
    const totalPaid = totalPaidBefore + amount;
    const status = totalPaid >= job.amount ? 'PAID' : 'PARTIAL';
    db.prepare('UPDATE carwash_jobs SET payment_status = ? WHERE id = ?').run(status, jobId);
    db.prepare('UPDATE jobs SET payment_status = ? WHERE carwash_job_id = ?').run(status.toLower(), jobId);
    if (status === 'PAID') {
      db.prepare('UPDATE customers SET loyalty_points = loyalty_points + 1 WHERE phone = ?').run(job.phone);
    }
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
      .run('admin', 'payment_recorded', 'carwash_job', String(jobId), JSON.stringify({ amount, method, reference: reference || null }));
    return status;
  });
  const status = recordPayment();
  res.json({ ok: true, status, receipt: { ticket_number: job.ticket_number, amount, method, reference: reference || null } });
});

// ==========================================
// ==== ADMIN: SERVICES & OFFERS ============
// ==========================================
app.post('/api/admin/carwash/services', auth, (req,res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const price = Number(req.body?.price);
  const commission = Number(req.body?.commission);
  const imageUrl = typeof req.body?.image_url === 'string' ? req.body.image_url.trim() : '';
  if (!name || name.length > 120 || description.length > 2000 ||
      !Number.isSafeInteger(price) || price < 0 ||
      !Number.isSafeInteger(commission) || commission < 0 || commission > price ||
      (imageUrl && (imageUrl.length > 2048 || !/^https:\/\//i.test(imageUrl)))) {
    return res.status(400).json({ error: 'Provide a valid service name, price, commission and HTTPS image URL.' });
  }
  db.prepare('INSERT INTO carwash_services (name, description, price, commission, image_url) VALUES (?,?,?,?,?)')
    .run(name, description, price, commission, imageUrl || null);
  res.status(201).json({ ok: true });
});

app.delete('/api/admin/carwash/services/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid service.' });
  const result = db.prepare('DELETE FROM carwash_services WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ error: 'Service not found.' });
  res.json({ ok: true }); 
});

app.post('/api/admin/offers', auth, (req,res) => { 
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (!title || title.length > 180 || description.length > 2000) {
    return res.status(400).json({ error: 'Provide a valid offer title and description.' });
  }
  db.prepare('INSERT INTO offers (sector, title, description) VALUES (?,?,?)')
    .run(['carwash', 'cleaning', 'kitchen', 'water'].includes(req.body?.sector) ? req.body.sector : 'carwash', title, description);
  res.status(201).json({ ok: true });
});

// ==========================================
// ==== ADMIN: KITCHEN (MEDIA UPLOADS) ======
// ==========================================
app.get('/api/admin/recipes', auth, (req,res) => res.json(db.prepare('SELECT * FROM recipes ORDER BY id DESC').all()));

app.post('/api/admin/recipes', auth, upload.fields([{ name:'photo', maxCount:1 }, { name:'video', maxCount:1 }, { name:'media', maxCount:1 }]), (req,res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const price = Number(req.body?.price);
  if (!name || name.length > 160 || description.length > 2000 ||
      !Number.isSafeInteger(price) || price < 0) {
    return res.status(400).json({ error: 'Provide a valid recipe name, description and price.' });
  }
  // Handle standard photo/video fields OR the new single 'media' field
  let photo = req.files?.['photo'] ? '/uploads/' + req.files['photo'][0].filename : '';
  let video = req.files?.['video'] ? '/uploads/' + req.files['video'][0].filename : '';
  
  if (req.files?.['media']) {
    const mediaFile = req.files['media'][0];
    if (mediaFile.mimetype.startsWith('video/')) {
      video = '/uploads/' + mediaFile.filename;
    } else {
      photo = '/uploads/' + mediaFile.filename;
    }
  }
  
  db.prepare('INSERT INTO recipes (name, description, price, photo_url, video_url) VALUES (?,?,?,?,?)')
    .run(name, description, price, photo, video || '');
  res.status(201).json({ ok: true });
});

app.delete('/api/admin/recipes/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid recipe.' });
  const result = db.prepare('DELETE FROM recipes WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ error: 'Recipe not found.' });
  res.json({ ok: true }); 
});

app.get('/api/admin/orders', auth, (req,res) => {
  const orders = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  orders.forEach(o => o.items = db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id));
  res.json(orders);
});

app.patch('/api/admin/orders/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid order.' });
  if (!['pending', 'confirmed', 'preparing', 'ready', 'delivered', 'cancelled'].includes(req.body?.status)) {
    return res.status(400).json({ error: 'Choose a supported kitchen order status.' });
  }
  const result = db.prepare('UPDATE orders SET status=? WHERE id=?').run(req.body.status, id);
  if (!result.changes) return res.status(404).json({ error: 'Order not found.' });
  res.json({ ok: true }); 
});

// ==========================================
// ==== ADMIN: CLEANING & WATER =============
// ==========================================
app.get('/api/admin/bookings', auth, (req,res) => {
  res.json(db.prepare('SELECT b.*, s.name as staff_name FROM bookings b LEFT JOIN staff s ON b.staff_id = s.id ORDER BY b.id DESC').all());
});

app.patch('/api/admin/bookings/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid booking.' });
  if (!['received', 'confirmed', 'in_progress', 'completed', 'delivered', 'cancelled', 'requires_follow_up'].includes(req.body?.status) ||
      !['unpaid', 'partial', 'paid'].includes(req.body?.payment_status)) {
    return res.status(400).json({ error: 'Choose a valid booking status and payment status.' });
  }
  const result = db.prepare('UPDATE bookings SET status=?, payment_status=? WHERE id=?')
    .run(req.body.status, req.body.payment_status, id);
  if (!result.changes) return res.status(404).json({ error: 'Booking not found.' });
  db.prepare("UPDATE jobs SET status=?, payment_status=?, completed_at=CASE WHEN ? IN ('completed','delivered') THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE booking_id=?")
    .run(req.body.status, req.body.payment_status, req.body.status, id);
  res.json({ ok: true }); 
});

app.get('/api/admin/water', auth, (req,res) => res.json(db.prepare('SELECT * FROM water_orders ORDER BY id DESC').all()));

// ==========================================
// ==== ADMIN: STORIES (MEDIA UPLOADS) ======
// ==========================================
app.get('/api/admin/stories', auth, (req,res) => {
  const stories = db.prepare('SELECT * FROM stories ORDER BY id DESC').all();
  stories.forEach(s => {
    s.likes = db.prepare('SELECT COUNT(*) as c FROM story_likes WHERE story_id=?').get(s.id).c;
    s.comments = db.prepare('SELECT * FROM story_comments WHERE story_id=?').all(s.id);
  });
  res.json(stories);
});

app.post('/api/admin/stories', auth, upload.single('media'), (req,res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!title || title.length > 180 || body.length > 4000) {
    return res.status(400).json({ error: 'Provide a valid story title and body.' });
  }
  const media = req.file ? '/uploads/' + req.file.filename : '';
  db.prepare('INSERT INTO stories (sector, title, body, media_url) VALUES (?,?,?,?)')
    .run(req.body.sector || 'general', title, body, media);
  res.status(201).json({ ok: true });
});

app.delete('/api/admin/stories/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid story.' });
  const result = db.prepare('DELETE FROM stories WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ error: 'Story not found.' });
  res.json({ ok: true }); 
});

app.delete('/api/admin/comments/:id', auth, (req,res) => { 
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid comment.' });
  const result = db.prepare('DELETE FROM story_comments WHERE id=?').run(id);
  if (!result.changes) return res.status(404).json({ error: 'Comment not found.' });
  res.json({ ok: true }); 
});

// ==========================================
// ==== ADMIN: STAFF & COMMISSIONS ==========
// ==========================================
app.get('/api/admin/staff', auth, (req,res) => {
  res.json(db.prepare('SELECT id, name, role, phone, commission_rate, username, active FROM staff ORDER BY name').all());
});

app.post('/api/admin/staff', auth, (req,res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  const commissionRate = Number(req.body?.commission_rate);
  if (!name || name.length > 120 || !role || role.length > 80 ||
      !/^[+0-9 ()-]{7,20}$/.test(phone) || !/^[a-z0-9._-]{3,32}$/.test(username) ||
      !Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 1) {
    return res.status(400).json({ error: 'Provide a valid name, role, phone, username and commission rate between 0 and 1.' });
  }
  if (db.prepare('SELECT id FROM staff WHERE username = ?').get(username)) {
    return res.status(409).json({ error: 'That staff username is already in use.' });
  }
  const temporaryPassword = crypto.randomBytes(18).toString('base64url');
  const result = db.prepare(`
    INSERT INTO staff (name, role, phone, commission_rate, username, password_hash)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(name, role, phone, commissionRate, username, hashPassword(temporaryPassword));
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', 'staff_account_created', 'staff', String(result.lastInsertRowid), JSON.stringify({ username }));
  res.status(201).json({ ok: true, username, temporary_password: temporaryPassword });
});

app.post('/api/admin/staff/:id/credentials', auth, (req,res) => {
  const id = Number(req.params.id);
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  if (!Number.isSafeInteger(id) || id < 1 || !/^[a-z0-9._-]{3,32}$/.test(username)) {
    return res.status(400).json({ error: 'Provide a valid staff member and username (3–32 letters, numbers, dots, underscores or hyphens).' });
  }
  const staff = db.prepare('SELECT id FROM staff WHERE id = ?').get(id);
  if (!staff) return res.status(404).json({ error: 'Staff member not found.' });
  if (db.prepare('SELECT id FROM staff WHERE username = ? AND id != ?').get(username, id)) {
    return res.status(409).json({ error: 'That staff username is already in use.' });
  }
  const temporaryPassword = crypto.randomBytes(18).toString('base64url');
  db.prepare('UPDATE staff SET username = ?, password_hash = ?, active = 1, auth_version = auth_version + 1 WHERE id = ?')
    .run(username, hashPassword(temporaryPassword), id);
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', 'staff_password_reset', 'staff', String(id), JSON.stringify({ username }));
  res.json({ ok: true, username, temporary_password: temporaryPassword });
});

app.patch('/api/admin/staff/:id/active', auth, (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || typeof req.body?.active !== 'boolean') {
    return res.status(400).json({ error: 'Provide a valid staff member and active state.' });
  }
  const result = db.prepare('UPDATE staff SET active = ?, auth_version = auth_version + 1 WHERE id = ?')
    .run(req.body.active ? 1 : 0, id);
  if (!result.changes) return res.status(404).json({ error: 'Staff member not found.' });
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', req.body.active ? 'staff_account_enabled' : 'staff_account_disabled', 'staff', String(id), '{}');
  res.json({ ok: true });
});

app.patch('/api/admin/assignments/:type/:id', auth, (req,res) => {
  const id = Number(req.params.id);
  const staffId = req.body?.staff_id === null || req.body?.staff_id === '' ? null : Number(req.body?.staff_id);
  if (!Number.isSafeInteger(id) || id < 1 ||
      (staffId !== null && (!Number.isSafeInteger(staffId) || staffId < 1))) {
    return res.status(400).json({ error: 'Provide a valid job and staff assignment.' });
  }
  if (staffId !== null && !db.prepare('SELECT id FROM staff WHERE id = ? AND active = 1 AND username IS NOT NULL AND password_hash IS NOT NULL').get(staffId)) {
    return res.status(400).json({ error: 'Choose a staff member with an active portal account.' });
  }
  const table = req.params.type === 'cleaning' ? 'bookings' :
    req.params.type === 'carwash' ? 'carwash_jobs' : null;
  if (!table) return res.status(404).json({ error: 'Job type not found.' });
  const result = db.prepare(`UPDATE ${table} SET staff_id = ? WHERE id = ?`).run(staffId, id);
  if (!result.changes) return res.status(404).json({ error: 'Job not found.' });
  db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)')
    .run('admin', 'job_assigned', req.params.type, String(id), JSON.stringify({ staff_id: staffId }));
  res.json({ ok: true });
});

app.get('/api/admin/payouts', auth, (req,res) => {
  const rows = db.prepare(`
    SELECT s.id, s.name, s.role, s.phone, s.commission_rate,
    (SELECT COUNT(id) FROM carwash_jobs WHERE staff_id = s.id AND payment_status = 'PAID' AND date(created_at) = date('now')) as carwash_jobs,
    (SELECT SUM(amount * s.commission_rate) FROM carwash_jobs WHERE staff_id = s.id AND payment_status = 'PAID' AND date(created_at) = date('now')) as carwash_comm,
    (SELECT COUNT(id) FROM bookings WHERE staff_id = s.id AND payment_status = 'paid' AND date(created_at) = date('now')) as clean_jobs,
    (SELECT SUM(estimate * s.commission_rate) FROM bookings WHERE staff_id = s.id AND payment_status = 'paid' AND date(created_at) = date('now')) as clean_comm
    FROM staff s
  `).all();
  
  res.json(rows.map(r => ({ 
    ...r, 
    total_jobs: r.carwash_jobs + r.clean_jobs, 
    total_comm: (r.carwash_comm || 0) + (r.clean_comm || 0) 
  })));
});

// ==========================================
// ==== ADMIN: EXPENSES =====================
// ==========================================
app.get('/api/admin/expenses', auth, (req,res) => res.json(db.prepare('SELECT * FROM expenses ORDER BY id DESC').all()));

app.post('/api/admin/expenses', auth, (req,res) => { 
  const type = typeof req.body?.type === 'string' ? req.body.type.trim() : '';
  const itemName = typeof req.body?.item_name === 'string' ? req.body.item_name.trim() : '';
  const amount = Number(req.body?.amount);
  if (!type || type.length > 80 || !itemName || itemName.length > 200 ||
      !Number.isSafeInteger(amount) || amount < 1) {
    return res.status(400).json({ error: 'Provide a valid expense type, description and positive amount.' });
  }
  const result = db.prepare('INSERT INTO expenses (type, item_name, amount) VALUES (?,?,?)')
    .run(type, itemName, amount);
  res.status(201).json({ id: result.lastInsertRowid, ok: true });
});

// ==========================================
// ==== START SERVER ========================
// ==========================================
app.get('/api/health', (req, res) => {
  const result = db.pragma('quick_check', { simple: true });
  if (result !== 'ok') return res.status(503).json({ status: 'unhealthy' });
  res.json({ status: 'ok' });
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE'
      ? 'The uploaded file exceeds the 25 MB limit.'
      : 'The uploaded file could not be accepted.' });
  }
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request contains invalid JSON.' });
  }
  console.error('Unhandled application error:', error);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, HOST, () => console.log(`Insta Cleaning OS running at http://${HOST}:${PORT}`));
}