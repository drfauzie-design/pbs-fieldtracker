import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'visit-photos');
export const BRANDING_DIR = path.resolve(process.cwd(), 'storage', 'branding');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(STORAGE_DIR, { recursive: true });
fs.mkdirSync(BRANDING_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'pangan_berkah.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize relational schema
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    email_alias TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('Karyawan', 'Leader/SPV', 'Leader SPG', 'Area Sales Manager', 'Regional Sales Manager', 'Nasional Sales Manager', 'Super Admin')),
    leader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_lat REAL,
    last_lng REAL,
    last_accuracy REAL,
    last_gps_at TEXT,
    last_status_label TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attendance_visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    record_type TEXT NOT NULL CHECK (record_type IN ('check_in', 'check_out', 'visit')),
    date_key TEXT NOT NULL,
    client_name TEXT NOT NULL,
    visit_status TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    accuracy REAL,
    photo_filename TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_attendance_date_user ON attendance_visits(date_key, user_id);

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    packs_per_carton INTEGER,
    gramasi_grams REAL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sales_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_sku TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_category TEXT NOT NULL,
    product_unit TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    applied_unit_price INTEGER NOT NULL,
    total_amount INTEGER NOT NULL,
    client_name TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    date_key TEXT NOT NULL,
    reported_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sales_date_user ON sales_reports(date_key, user_id);

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS employee_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period TEXT NOT NULL CHECK (period IN ('harian', 'mingguan', 'bulanan')),
    target_amount INTEGER NOT NULL DEFAULT 0,
    target_qty INTEGER NOT NULL DEFAULT 0,
    target_tons REAL NOT NULL DEFAULT 0,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_ids_json TEXT NOT NULL DEFAULT '[]',
    category TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Normal', 'Penting', 'Mendesak')),
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(is_active, is_pinned, created_at);

  CREATE TABLE IF NOT EXISTS daily_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    report_type TEXT NOT NULL CHECK (report_type IN ('spg_stay', 'spg_mobile', 'event')),
    date_key TEXT NOT NULL,
    lat REAL,
    lng REAL,
    accuracy REAL,
    client_name TEXT NOT NULL DEFAULT '',
    visit_status TEXT NOT NULL DEFAULT '',
    offer_notes TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    event_name TEXT NOT NULL DEFAULT '',
    target_sales_amount INTEGER NOT NULL DEFAULT 0,
    realized_sales_amount INTEGER NOT NULL DEFAULT 0,
    target_visitors INTEGER NOT NULL DEFAULT 0,
    realized_visitors INTEGER NOT NULL DEFAULT 0,
    expenses_json TEXT NOT NULL DEFAULT '[]',
    total_expense INTEGER NOT NULL DEFAULT 0,
    obstacles TEXT NOT NULL DEFAULT '',
    suggestions TEXT NOT NULL DEFAULT '',
    total_qty INTEGER NOT NULL DEFAULT 0,
    total_sales_amount INTEGER NOT NULL DEFAULT 0,
    sales_items_json TEXT NOT NULL DEFAULT '[]',
    reported_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_daily_reports_date_user ON daily_reports(date_key, user_id);

  CREATE TABLE IF NOT EXISTS daily_report_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
    photo_kind TEXT NOT NULL CHECK (photo_kind IN ('activity', 'transaction_proof')),
    photo_filename TEXT NOT NULL,
    captured_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_daily_report_photos_report ON daily_report_photos(report_id);

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    invoice_number TEXT UNIQUE NOT NULL,
    total_amount INTEGER NOT NULL,
    paid_amount INTEGER NOT NULL DEFAULT 0,
    remaining_amount INTEGER NOT NULL,
    due_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Belum Lunas' CHECK (status IN ('Belum Lunas', 'Sebagian', 'Lunas')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_invoices_customer_status ON invoices(customer_id, status);

  CREATE TABLE IF NOT EXISTS collection_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    customer_name TEXT NOT NULL,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
    invoice_number TEXT NOT NULL,
    invoice_total INTEGER NOT NULL,
    visit_status TEXT NOT NULL CHECK (visit_status IN ('Bayar Lunas', 'Bayar Sebagian', 'Janji Bayar', 'Toko Tutup', 'Gagal Tagih')),
    collected_amount INTEGER NOT NULL DEFAULT 0,
    remaining_amount INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('Tunai', 'Transfer', 'Giro', 'QRIS')),
    promise_date TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    lat REAL,
    lng REAL,
    accuracy REAL,
    photo_filename TEXT NOT NULL DEFAULT '',
    date_key TEXT NOT NULL,
    visited_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_collection_date_user ON collection_reports(date_key, user_id);

  CREATE TABLE IF NOT EXISTS sales_rep_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sub_type TEXT NOT NULL CHECK (sub_type IN ('penawaran', 'po', 'noo')),
    date_key TEXT NOT NULL,
    lat REAL,
    lng REAL,
    accuracy REAL,
    client_name TEXT NOT NULL DEFAULT '',
    offer_notes TEXT NOT NULL DEFAULT '',
    offer_status TEXT NOT NULL DEFAULT '',
    follow_up_date TEXT NOT NULL DEFAULT '',
    po_items_json TEXT NOT NULL DEFAULT '[]',
    po_total_qty INTEGER NOT NULL DEFAULT 0,
    po_total_amount INTEGER NOT NULL DEFAULT 0,
    outlet_name TEXT NOT NULL DEFAULT '',
    outlet_address TEXT NOT NULL DEFAULT '',
    outlet_owner TEXT NOT NULL DEFAULT '',
    outlet_phone TEXT NOT NULL DEFAULT '',
    outlet_type TEXT NOT NULL DEFAULT '',
    outlet_potential TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    field_notes TEXT NOT NULL DEFAULT '',
    photos_json TEXT NOT NULL DEFAULT '[]',
    reported_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sales_rep_date_user ON sales_rep_reports(date_key, user_id);

  CREATE TABLE IF NOT EXISTS absence_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    absence_type TEXT NOT NULL CHECK (absence_type IN ('Libur', 'Sakit', 'Izin', 'Cuti')),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    field_notes TEXT NOT NULL DEFAULT '',
    lat REAL,
    lng REAL,
    accuracy REAL,
    photo_filename TEXT NOT NULL DEFAULT '',
    date_key TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_absence_date_user ON absence_reports(date_key, user_id);

  CREATE TABLE IF NOT EXISTS report_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL CHECK (target_type IN ('attendance', 'daily_report', 'collection', 'sales_rep', 'absence')),
    target_id INTEGER NOT NULL,
    photo_filename TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    uploaded_by_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_report_attachments_target ON report_attachments(target_type, target_id);

  CREATE TABLE IF NOT EXISTS areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sub_areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sub_areas_area ON sub_areas(area_id);
`);

// Safe migrations for pre-existing SQLite databases
const ensureColumn = (table: string, colName: string, definition: string) => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${definition}`);
  }
};

ensureColumn('products', 'packs_per_carton', 'INTEGER');
ensureColumn('products', 'gramasi_grams', 'REAL');
ensureColumn('employee_targets', 'target_tons', 'REAL NOT NULL DEFAULT 0');
ensureColumn('employee_targets', 'product_ids_json', "TEXT NOT NULL DEFAULT '[]'");
db.exec(
  `UPDATE employee_targets
   SET product_ids_json = '[' || product_id || ']'
   WHERE product_id IS NOT NULL
     AND (product_ids_json IS NULL OR product_ids_json = '' OR product_ids_json = '[]')`
);

ensureColumn('users', 'employee_category', "TEXT NOT NULL DEFAULT 'Sales Representatif'");
ensureColumn('users', 'area_id', 'INTEGER REFERENCES areas(id) ON DELETE SET NULL');

// Migrate pre-existing users table to support 6-level role hierarchy and new categories
const usersTableMeta = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
  .get() as { sql?: string } | undefined;
if (
  usersTableMeta?.sql &&
  (!usersTableMeta.sql.includes("'Super Admin'") ||
    !usersTableMeta.sql.includes("'Nasional Sales Manager'"))
) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN TRANSACTION;
    CREATE TABLE users_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email_alias TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('Karyawan', 'Leader/SPV', 'Leader SPG', 'Area Sales Manager', 'Regional Sales Manager', 'Nasional Sales Manager', 'Super Admin')),
      employee_category TEXT NOT NULL DEFAULT 'Sales Representatif',
      leader_id INTEGER REFERENCES users_new(id) ON DELETE SET NULL,
      area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_lat REAL,
      last_lng REAL,
      last_accuracy REAL,
      last_gps_at TEXT,
      last_status_label TEXT,
      created_at TEXT NOT NULL
    );
    INSERT INTO users_new (
      id, full_name, phone, email_alias, password_hash, role, employee_category,
      leader_id, area_id, is_active, last_lat, last_lng, last_accuracy, last_gps_at, last_status_label, created_at
    )
    SELECT
      id,
      full_name,
      phone,
      email_alias,
      password_hash,
      CASE role
        WHEN 'Admin' THEN 'Super Admin'
        WHEN 'Super Admin' THEN 'Super Admin'
        WHEN 'Nasional Sales Manager' THEN 'Nasional Sales Manager'
        WHEN 'Regional Sales Manager' THEN 'Regional Sales Manager'
        WHEN 'Area Sales Manager' THEN 'Area Sales Manager'
        WHEN 'Leader/SPV' THEN 'Leader/SPV'
        ELSE 'Karyawan'
      END,
      CASE
        WHEN role IN ('Admin', 'Super Admin') THEN 'Super Admin'
        WHEN role = 'Nasional Sales Manager' THEN 'Nasional Sales Manager'
        WHEN role = 'Regional Sales Manager' THEN 'Regional Sales Manager'
        WHEN role = 'Area Sales Manager' THEN 'Area Sales Manager'
        WHEN role = 'Leader/SPV' THEN 'Leader/SPV'
        WHEN employee_category = 'SPG Stay' THEN 'SPG/SPB'
        WHEN employee_category = 'SPG/SMD Mobile' THEN 'SMD'
        WHEN employee_category IN ('SPG/SPB', 'SMD', 'Event', 'Kolektor', 'Sales Representatif') THEN employee_category
        ELSE 'Sales Representatif'
      END,
      leader_id,
      area_id,
      is_active,
      last_lat,
      last_lng,
      last_accuracy,
      last_gps_at,
      last_status_label,
      created_at
    FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}

ensureColumn('customers', 'area_id', 'INTEGER REFERENCES areas(id) ON DELETE SET NULL');
ensureColumn('users', 'sub_area_id', 'INTEGER REFERENCES sub_areas(id) ON DELETE SET NULL');
ensureColumn('customers', 'sub_area_id', 'INTEGER REFERENCES sub_areas(id) ON DELETE SET NULL');

ensureColumn('sales_reports', 'daily_report_id', 'INTEGER REFERENCES daily_reports(id) ON DELETE CASCADE');
ensureColumn('sales_reports', 'source_type', "TEXT NOT NULL DEFAULT 'direct'");
ensureColumn('sales_reports', 'area_id', 'INTEGER');
ensureColumn('sales_reports', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_reports', 'sub_area_id', 'INTEGER');
ensureColumn('sales_reports', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_reports', 'order_unit', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_reports', 'order_qty', 'INTEGER');
ensureColumn('sales_reports', 'packs_per_carton', 'INTEGER');
ensureColumn('sales_reports', 'gramasi_grams', 'REAL');

ensureColumn('attendance_visits', 'area_id', 'INTEGER');
ensureColumn('attendance_visits', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('attendance_visits', 'sub_area_id', 'INTEGER');
ensureColumn('attendance_visits', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");

ensureColumn('daily_reports', 'field_notes', "TEXT NOT NULL DEFAULT ''");
ensureColumn('daily_reports', 'area_id', 'INTEGER');
ensureColumn('daily_reports', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('daily_reports', 'sub_area_id', 'INTEGER');
ensureColumn('daily_reports', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");

ensureColumn('sales_rep_reports', 'area_id', 'INTEGER');
ensureColumn('sales_rep_reports', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'sub_area_id', 'INTEGER');
ensureColumn('sales_rep_reports', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'customer_id', 'INTEGER REFERENCES customers(id) ON DELETE SET NULL');
ensureColumn('sales_rep_reports', 'customer_code', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'customer_phone', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'customer_address', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'customer_area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sales_rep_reports', 'customer_sub_area_name', "TEXT NOT NULL DEFAULT ''");

ensureColumn('collection_reports', 'field_notes', "TEXT NOT NULL DEFAULT ''");
ensureColumn('collection_reports', 'area_id', 'INTEGER');
ensureColumn('collection_reports', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('collection_reports', 'sub_area_id', 'INTEGER');
ensureColumn('collection_reports', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");

ensureColumn('absence_reports', 'area_id', 'INTEGER');
ensureColumn('absence_reports', 'area_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('absence_reports', 'sub_area_id', 'INTEGER');
ensureColumn('absence_reports', 'sub_area_name', "TEXT NOT NULL DEFAULT ''");

// Migrate pre-existing sales_reports table to ON DELETE SET NULL for product_id
const salesTableMeta = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sales_reports'")
  .get() as { sql?: string } | undefined;
if (salesTableMeta?.sql && salesTableMeta.sql.includes('ON DELETE RESTRICT')) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN TRANSACTION;
    CREATE TABLE sales_reports_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      product_category TEXT NOT NULL,
      product_unit TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      applied_unit_price INTEGER NOT NULL,
      total_amount INTEGER NOT NULL,
      client_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      date_key TEXT NOT NULL,
      reported_at TEXT NOT NULL,
      daily_report_id INTEGER REFERENCES daily_reports(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL DEFAULT 'direct',
      area_id INTEGER,
      area_name TEXT NOT NULL DEFAULT ''
    );
    INSERT INTO sales_reports_new (
      id, user_id, product_id, product_sku, product_name, product_category, product_unit,
      quantity, unit_price, applied_unit_price, total_amount, client_name, notes, date_key, reported_at,
      daily_report_id, source_type, area_id, area_name
    )
    SELECT
      id, user_id, product_id, product_sku, product_name, product_category, product_unit,
      quantity, unit_price, applied_unit_price, total_amount, client_name, notes, date_key, reported_at,
      daily_report_id, source_type, area_id, area_name
    FROM sales_reports;
    DROP TABLE sales_reports;
    ALTER TABLE sales_reports_new RENAME TO sales_reports;
    CREATE INDEX IF NOT EXISTS idx_sales_date_user ON sales_reports(date_key, user_id);
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}

ensureColumn('sales_reports', 'transaction_type', "TEXT NOT NULL DEFAULT 'sell_in'");
ensureColumn('daily_reports', 'transaction_type', "TEXT NOT NULL DEFAULT 'sell_out'");
ensureColumn('sales_rep_reports', 'transaction_type', "TEXT NOT NULL DEFAULT 'sell_in'");
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_sales_tx_date_user ON sales_reports(transaction_type, date_key, user_id)'
);

// One-time safe backfill of transaction_type for historical reports
const sellInOutBackfilledRow = db
  .prepare("SELECT value FROM app_settings WHERE key = 'sell_in_out_backfilled_v1'")
  .get() as { value: string } | undefined;
if (!sellInOutBackfilledRow) {
  const backfillTxTypes = db.transaction(() => {
    db.exec(`
      UPDATE sales_reports
      SET transaction_type = 'sell_out'
      WHERE source_type IN ('spg_stay', 'event')
         OR user_id IN (
           SELECT id FROM users WHERE employee_category IN ('SPG/SPB', 'Event', 'SMD')
         )
    `);
    db.exec(`
      UPDATE sales_reports
      SET transaction_type = 'sell_in'
      WHERE user_id IN (
        SELECT id FROM users WHERE employee_category = 'Sales Representatif'
      )
    `);
    db.exec(`
      UPDATE daily_reports
      SET transaction_type = 'sell_out'
      WHERE report_type IN ('spg_stay', 'event')
    `);

    const mobileRows = db
      .prepare(
        `SELECT dr.id, dr.sales_items_json, u.employee_category
         FROM daily_reports dr
         JOIN users u ON u.id = dr.user_id
         WHERE dr.report_type = 'spg_mobile'`
      )
      .all() as Array<{ id: number; sales_items_json: string; employee_category: string }>;
    const updDaily = db.prepare(
      'UPDATE daily_reports SET transaction_type = ?, sales_items_json = ? WHERE id = ?'
    );
    for (const row of mobileRows) {
      let items: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(row.sales_items_json || '[]');
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        items = [];
      }
      if (items.length === 0) {
        updDaily.run('', '[]', row.id);
        continue;
      }
      const defaultTx = row.employee_category === 'Sales Representatif' ? 'sell_in' : 'sell_out';
      let hasIn = false;
      let hasOut = false;
      const updatedItems = items.map((it) => {
        const tx =
          it.transactionType === 'sell_in' || it.transactionType === 'sell_out'
            ? it.transactionType
            : defaultTx;
        if (tx === 'sell_in') hasIn = true;
        else hasOut = true;
        return { ...it, transactionType: tx };
      });
      const summaryTx = hasIn && hasOut ? 'mixed' : hasIn ? 'sell_in' : 'sell_out';
      updDaily.run(summaryTx, JSON.stringify(updatedItems), row.id);
    }

    db.exec(`UPDATE sales_rep_reports SET transaction_type = 'sell_in'`);
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sell_in_out_backfilled_v1', '1')"
    ).run();
  });
  backfillTxTypes();
}

// Default settings initialization
const defaultSettings: Record<string, string> = {
  allow_price_adjustment: 'false',
  global_target_period: 'bulanan',
  global_target_amount: '50000000',
  global_target_qty: '500',
  global_target_tons: '0',
  company_logo_filename: '',
  company_logo_updated_at: '',
};

const insertSettingStmt = db.prepare(
  'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)'
);
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSettingStmt.run(k, v);
}

// One-time starter areas seed (Admin can edit, deactivate, or delete any area afterwards)
const seededAreasRow = db
  .prepare("SELECT value FROM app_settings WHERE key = 'default_areas_seeded'")
  .get() as { value: string } | undefined;
if (!seededAreasRow) {
  const nowIso = new Date().toISOString();
  const starterAreas = [
    { code: 'JKT', name: 'Jakarta', description: 'Wilayah operasional DKI Jakarta' },
    { code: 'BKS', name: 'Bekasi', description: 'Wilayah operasional Bekasi Kota & Kabupaten' },
    { code: 'BGR', name: 'Bogor', description: 'Wilayah operasional Bogor & sekitarnya' },
    { code: 'BDG', name: 'Bandung', description: 'Wilayah operasional Bandung Raya' },
    { code: 'CKR', name: 'Cikarang', description: 'Wilayah operasional Cikarang & Karawang' },
  ];
  const insertAreaStmt = db.prepare(
    `INSERT OR IGNORE INTO areas (code, name, description, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)`
  );
  for (const a of starterAreas) {
    insertAreaStmt.run(a.code, a.name, a.description, nowIso, nowIso);
  }
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('default_areas_seeded', '1')").run();
}

export function parseGramasiGrams(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 1000) / 1000 : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
  }
  const mKg = /(\d+(?:[.,]\d+)?)\s*(?:kg|kilogram)\b/i.exec(s);
  if (mKg) {
    const n = Number(mKg[1].replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000 * 1000) / 1000 : null;
  }
  const mGr = /(\d+(?:[.,]\d+)?)\s*(?:gr|gram|grm|g)\b/i.exec(s);
  if (mGr) {
    const n = Number(mGr[1].replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
  }
  return null;
}

export function resolveProductGramasiGrams(product: {
  gramasi_grams?: number | null;
  gramasiGrams?: number | null;
  category?: string | null;
  product_category?: string | null;
  name?: string | null;
  product_name?: string | null;
  productName?: string | null;
}): number | null {
  const explicit = product.gramasi_grams ?? product.gramasiGrams;
  if (explicit !== null && explicit !== undefined && Number.isFinite(Number(explicit)) && Number(explicit) > 0) {
    return Number(explicit);
  }
  const cat = product.category ?? product.product_category;
  const fromCat = parseGramasiGrams(cat);
  if (fromCat) return fromCat;
  const nm = product.name ?? product.product_name ?? product.productName;
  const fromName = parseGramasiGrams(nm);
  if (fromName) return fromName;
  return null;
}

export function gramsToKg(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1000) * 1000) / 1000;
}

export function gramsToTons(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1_000_000) * 10000) / 10000;
}

// One-time safe backfill of gramasi_grams for pre-existing products based on category/name
const gramasiBackfilledRow = db
  .prepare("SELECT value FROM app_settings WHERE key = 'products_gramasi_backfilled_v1'")
  .get() as { value: string } | undefined;
if (!gramasiBackfilledRow) {
  const existingProds = db
    .prepare('SELECT id, name, category, gramasi_grams FROM products')
    .all() as Array<{ id: number; name: string; category: string; gramasi_grams: number | null }>;
  const updGramasi = db.prepare('UPDATE products SET gramasi_grams = ? WHERE id = ?');
  const backfillTx = db.transaction(() => {
    for (const p of existingProds) {
      if (p.gramasi_grams == null) {
        const g = parseGramasiGrams(p.category) ?? parseGramasiGrams(p.name);
        if (g) updGramasi.run(g, p.id);
      }
    }
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('products_gramasi_backfilled_v1', '1')"
    ).run();
  });
  backfillTx();
}

// Ephemeral fallback secret per process when SESSION_SECRET env is not set
const SIGNING_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function normalizePhone(raw: string): string {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

export function phoneToDummyEmail(rawPhone: string): string {
  const normalized = normalizePhone(rawPhone);
  if (!normalized || normalized.length < 8) {
    throw new Error('Nomor HP tidak valid (minimal 8 digit angka).');
  }
  return `${normalized}@app.local`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function getJakartaDateKey(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}

export function getPeriodDateRange(period: string, refDateKey?: string): { startDate: string; endDate: string } {
  const todayKey = refDateKey || getJakartaDateKey();
  const [yearStr, monthStr, dayStr] = todayKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (period === 'harian') {
    return { startDate: todayKey, endDate: todayKey };
  }

  if (period === 'mingguan') {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dow = dt.getUTCDay(); // 0 Sun .. 6 Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(dt);
    mon.setUTCDate(dt.getUTCDate() + diffToMon);
    const sun = new Date(mon);
    sun.setUTCDate(mon.getUTCDate() + 6);
    return {
      startDate: mon.toISOString().slice(0, 10),
      endDate: sun.toISOString().slice(0, 10),
    };
  }

  // bulanan
  const start = `${yearStr}-${monthStr}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  return { startDate: start, endDate: end };
}

export function signPhotoToken(filename: string, ttlSeconds = 60 * 60 * 24 * 30): { sig: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`${filename}:${exp}`)
    .digest('hex');
  return { sig, exp };
}

export function verifyPhotoToken(filename: string, sig: string, expStr: string): boolean {
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`${filename}:${exp}`)
    .digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildSignedPhotoUrl(filename: string): string {
  if (!filename) return '';
  const { sig, exp } = signPhotoToken(filename);
  return `/api/storage/visit-photos/${encodeURIComponent(filename)}?sig=${sig}&exp=${exp}`;
}
