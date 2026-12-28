const express = require("express");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const SCHEMA_LOCK_KEY = 84729103;
const MENU_CATEGORIES = ["Starters", "Mains", "Desserts", "Drinks"];

const DEFAULT_MENU_ITEMS = [
  {
    name: "Charred Octopus & Citrus",
    category: "Starters",
    description:
      "Wood-grilled Mediterranean octopus over warm fingerling potatoes, fennel, capers, and preserved lemon oil.",
    price: 16.5,
    tag: "Chef's Pick",
    available: true,
  },
  {
    name: "Smoked Labneh & Dukkah",
    category: "Starters",
    description:
      "Whipped strained yogurt drizzled with cold-pressed olive oil, toasted hazelnut dukkah, pomegranate, and warm flatbread.",
    price: 11.0,
    tag: "Vegetarian",
    available: true,
  },
  {
    name: "Alexandrian Hummus & Spiced Lamb",
    category: "Starters",
    description:
      "Silky chickpea purée crowned with pine nuts, sumac-seared minced lamb, and crisp garden herbs.",
    price: 14.5,
    tag: "Signature",
    available: true,
  },
  {
    name: "Wood-Fired Sea Bass (Sayadeya)",
    category: "Mains",
    description:
      "Whole butterflied branzino roasted with caramelized shallots, saffron-spiced rice, and roasted garlic tahini.",
    price: 29.5,
    tag: "Signature",
    available: true,
  },
  {
    name: "Saffron Seafood Tagine",
    category: "Mains",
    description:
      "Slow-simmered prawns, calamari, and clams in spiced tomato-saffron broth with olives and preserved lemon.",
    price: 32.0,
    tag: "Gluten-Free",
    available: true,
  },
  {
    name: "Herb-Crusted Lamb Chops",
    category: "Mains",
    description:
      "Charcoal-seared rack chops finished with rosemary-mint gremolata, roasted heirloom carrots, and freekeh pilaf.",
    price: 34.0,
    tag: "Chef's Pick",
    available: true,
  },
  {
    name: "Pistachio Baklava Mille-Feuille",
    category: "Desserts",
    description:
      "Crisp honeyed phyllo layers with whipped orange-blossom mascarpone and crushed Antep pistachios.",
    price: 11.5,
    tag: "Signature",
    available: true,
  },
  {
    name: "Cardamom Fig Panna Cotta",
    category: "Desserts",
    description:
      "Chilled vanilla-cardamom cream topped with caramelized black figs, rosewater syrup, and sesame tuile.",
    price: 10.5,
    tag: "Gluten-Free",
    available: true,
  },
  {
    name: "Pomegranate & Mint Spritz",
    category: "Drinks",
    description:
      "House-pressed tart pomegranate juice with muddled garden mint, lime zest, and sparkling mineral water.",
    price: 8.5,
    tag: "Refreshing",
    available: true,
  },
  {
    name: "Alexandrian Spiced Cold Brew",
    category: "Drinks",
    description:
      "Slow-steeped dark roast infused with green cardamom, orange peel, and a whisper of demerara syrup.",
    price: 7.5,
    tag: "Signature",
    available: true,
  },
];

function buildSslConfig() {
  if (process.env.DB_SSL === "false") {
    return false;
  }
  const caPath = process.env.DB_SSL_CA_PATH;
  if (caPath && fs.existsSync(caPath)) {
    return {
      ca: fs.readFileSync(caPath, "utf8"),
      rejectUnauthorized: true,
    };
  }
  return { rejectUnauthorized: false };
}

function createPgPool() {
  if (!process.env.DATABASE_URL) {
    return null;
  }
  const { Pool } = require("pg");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: buildSslConfig(),
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
  });
  pool.on("error", (err) => {
    console.error("Unexpected PostgreSQL pool error:", err.message);
  });
  return pool;
}

function httpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve({ status: res.statusCode, data }));
    });
    req.setTimeout(500, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function fetchImdsMetadata() {
  try {
    const tokenRes = await httpRequest({
      host: "169.254.169.254",
      path: "/latest/api/token",
      method: "PUT",
      headers: { "X-aws-ec2-metadata-token-ttl-seconds": "60" },
    });
    const token = tokenRes.data;
    const headers = { "X-aws-ec2-metadata-token": token };
    const [idRes, azRes, typeRes] = await Promise.all([
      httpRequest({ host: "169.254.169.254", path: "/latest/meta-data/instance-id", method: "GET", headers }),
      httpRequest({ host: "169.254.169.254", path: "/latest/meta-data/placement/availability-zone", method: "GET", headers }),
      httpRequest({ host: "169.254.169.254", path: "/latest/meta-data/instance-type", method: "GET", headers }),
    ]);
    return {
      instanceId: idRes.data || os.hostname(),
      availabilityZone: azRes.data || process.env.AWS_AZ || "us-east-1a (local)",
      instanceType: typeRes.data || "t3.micro",
      imdsVersion: "IMDSv2",
    };
  } catch {
    return {
      instanceId: process.env.INSTANCE_ID || os.hostname(),
      availabilityZone: process.env.AWS_AZ || "us-east-1a (local)",
      instanceType: process.env.INSTANCE_TYPE || "t3.micro",
      imdsVersion: "local-fallback",
    };
  }
}

function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function parseStrictPartySize(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : NaN;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return NaN;
    return parseInt(trimmed, 10);
  }
  return NaN;
}

function validateReservationInput(payload) {
  const body = payload && typeof payload === "object" ? payload : {};

  if (typeof body.guestName !== "string") {
    return { error: "Guest name is required." };
  }
  const guestName = body.guestName.trim();
  if (guestName.length === 0 || guestName.length > 80) {
    return { error: "Guest name must be between 1 and 80 characters." };
  }

  const partySize = parseStrictPartySize(body.partySize);
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 12) {
    return { error: "Party size must be a whole number between 1 and 12." };
  }

  const reservationDate =
    typeof body.reservationDate === "string" ? body.reservationDate.trim() : "";
  if (!isValidIsoDate(reservationDate)) {
    return { error: "Reservation date must be a valid YYYY-MM-DD date." };
  }

  if (typeof body.timeSlot !== "string") {
    return { error: "Time slot is required." };
  }
  const timeSlot = body.timeSlot.trim();
  if (timeSlot.length === 0 || timeSlot.length > 20) {
    return { error: "Time slot must be between 1 and 20 characters." };
  }

  let specialRequest = "";
  if (body.specialRequest !== undefined && body.specialRequest !== null) {
    if (typeof body.specialRequest !== "string") {
      return { error: "Special request must be text." };
    }
    specialRequest = body.specialRequest.trim();
    if (specialRequest.length > 200) {
      return { error: "Special request must be 200 characters or fewer." };
    }
  }

  return {
    data: {
      guestName,
      partySize,
      reservationDate,
      timeSlot,
      specialRequest,
    },
  };
}

function mapMenuItemRow(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    price: Number(row.price),
    tag: row.tag || "",
    available: Boolean(row.available),
  };
}

function mapReservationRow(row) {
  return {
    id: row.id,
    guestName: row.guest_name,
    partySize: Number(row.party_size),
    reservationDate: row.reservation_date,
    timeSlot: row.time_slot,
    specialRequest: row.special_request || "",
    servedByInstance: row.served_by_instance,
    servedByAz: row.served_by_az,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

function createApp(options = {}) {
  const app = express();
  const startTime = Date.now();
  const pgPool = options.pgPool !== undefined ? options.pgPool : createPgPool();
  const metadataFetcher = options.metadataFetcher || fetchImdsMetadata;

  let dbInitialized = false;
  let schemaPromise = null;
  let memoryVisits = 0;
  let nextMemoryReservationId = 1;
  const memoryMenu = DEFAULT_MENU_ITEMS.map((item, idx) => ({
    id: idx + 1,
    ...item,
  }));
  const memoryReservations = [];

  async function ensureSchema() {
    if (!pgPool || dbInitialized) return;
    if (schemaPromise) return schemaPromise;

    schemaPromise = (async () => {
      const client = await pgPool.connect();
      try {
        // Serialize DDL across concurrent ASG instances booting simultaneously
        await client.query("SELECT pg_advisory_lock($1)", [SCHEMA_LOCK_KEY]);
        await client.query(`
          CREATE TABLE IF NOT EXISTS page_visits (
            id SERIAL PRIMARY KEY,
            instance_id TEXT NOT NULL,
            availability_zone TEXT NOT NULL,
            visited_at TIMESTAMPTZ DEFAULT NOW()
          );
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS menu_items (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            price NUMERIC(6,2) NOT NULL,
            tag TEXT DEFAULT '',
            available BOOLEAN DEFAULT TRUE
          );
        `);
        for (const item of DEFAULT_MENU_ITEMS) {
          await client.query(
            `INSERT INTO menu_items (name, category, description, price, tag, available)
             VALUES ($1, $2, $3, $4, $5, TRUE)
             ON CONFLICT (name) DO NOTHING`,
            [item.name, item.category, item.description, item.price, item.tag]
          );
        }
        await client.query(`
          CREATE TABLE IF NOT EXISTS reservations (
            id SERIAL PRIMARY KEY,
            guest_name TEXT NOT NULL,
            party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 12),
            reservation_date TEXT NOT NULL,
            time_slot TEXT NOT NULL,
            special_request TEXT DEFAULT '',
            served_by_instance TEXT NOT NULL,
            served_by_az TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
          );
        `);
        dbInitialized = true;
      } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [SCHEMA_LOCK_KEY]).catch(() => {});
        client.release();
      }
    })().finally(() => {
      schemaPromise = null;
    });

    return schemaPromise;
  }

  async function initDbWithRetry(retries = 10, delayMs = 3000) {
    if (!pgPool) return;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await ensureSchema();
        console.log("Manara Bistro RDS PostgreSQL connected and schema verified.");
        return;
      } catch (err) {
        console.warn(`RDS connection attempt ${attempt}/${retries} failed: ${err.message}`);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }
  }

  app.use(express.json());
  app.use(
    "/static",
    express.static(path.join(__dirname, "public"), {
      maxAge: "1d",
      immutable: true,
    })
  );

  // ALB Target Group health check — verifies actual PostgreSQL connectivity without exposing internals
  app.get("/health", async (_req, res) => {
    let dbStatus = "in-memory-fallback";
    if (pgPool) {
      try {
        await ensureSchema();
        await pgPool.query("SELECT 1");
        dbStatus = "connected";
      } catch (err) {
        console.error("Health check database failure:", err.message);
        return res.status(503).json({ status: "unhealthy", database: "unavailable" });
      }
    }
    res.status(200).json({
      status: "healthy",
      database: dbStatus,
      uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    });
  });

  app.get("/api/status", async (_req, res) => {
    const meta = await metadataFetcher();
    let totalVisits = memoryVisits;
    let menuItemsCount = memoryMenu.length;
    let reservationsCount = memoryReservations.length;
    let dbMode = "In-Memory Fallback";

    if (pgPool) {
      try {
        await ensureSchema();
        await pgPool.query(
          "INSERT INTO page_visits (instance_id, availability_zone) VALUES ($1, $2)",
          [meta.instanceId, meta.availabilityZone]
        );
        const [visitsRes, menuCountRes, resCountRes] = await Promise.all([
          pgPool.query("SELECT COUNT(*)::int AS total FROM page_visits"),
          pgPool.query("SELECT COUNT(*)::int AS total FROM menu_items WHERE available = TRUE"),
          pgPool.query("SELECT COUNT(*)::int AS total FROM reservations"),
        ]);
        totalVisits = visitsRes.rows[0].total;
        menuItemsCount = menuCountRes.rows[0].total;
        reservationsCount = resCountRes.rows[0].total;
        dbMode = "Amazon RDS PostgreSQL (Multi-AZ)";
      } catch (err) {
        console.error("Status endpoint database failure:", err.message);
        totalVisits = 0;
        menuItemsCount = 0;
        reservationsCount = 0;
        dbMode = "RDS unavailable";
      }
    } else {
      memoryVisits += 1;
      totalVisits = memoryVisits;
    }

    res.json({
      service: "Manara Bistro Web App",
      ...meta,
      database: dbMode,
      totalVisits,
      menuItemsCount,
      reservationsCount,
      uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/menu", async (req, res) => {
    const rawCategory = typeof req.query.category === "string" ? req.query.category.trim() : "";

    if (pgPool) {
      try {
        await ensureSchema();
        const result = rawCategory
          ? await pgPool.query(
              `SELECT id, name, category, description, price, tag, available
               FROM menu_items
               WHERE available = TRUE AND LOWER(category) = LOWER($1)
               ORDER BY id ASC`,
              [rawCategory]
            )
          : await pgPool.query(
              `SELECT id, name, category, description, price, tag, available
               FROM menu_items
               WHERE available = TRUE
               ORDER BY id ASC`
            );
        return res.json({
          restaurant: "Manara Bistro",
          categories: MENU_CATEGORIES,
          items: result.rows.map(mapMenuItemRow),
          source: "rds",
        });
      } catch (err) {
        console.error("Menu endpoint database failure:", err.message);
        return res.status(500).json({ error: "Unable to load menu right now." });
      }
    }

    const filtered = rawCategory
      ? memoryMenu.filter((item) => item.available && item.category.toLowerCase() === rawCategory.toLowerCase())
      : memoryMenu.filter((item) => item.available);

    return res.json({
      restaurant: "Manara Bistro",
      categories: MENU_CATEGORIES,
      items: filtered.map((item) => ({ ...item, price: Number(item.price) })),
      source: "in-memory",
    });
  });

  app.get("/api/reservations", async (_req, res) => {
    if (pgPool) {
      try {
        await ensureSchema();
        const [listRes, countRes] = await Promise.all([
          pgPool.query(
            `SELECT id, guest_name, party_size, reservation_date, time_slot,
                    special_request, served_by_instance, served_by_az, created_at
             FROM reservations
             ORDER BY created_at DESC, id DESC
             LIMIT 20`
          ),
          pgPool.query("SELECT COUNT(*)::int AS total FROM reservations"),
        ]);
        return res.json({
          reservations: listRes.rows.map(mapReservationRow),
          total: countRes.rows[0].total,
          source: "rds",
        });
      } catch (err) {
        console.error("Reservations list endpoint database failure:", err.message);
        return res.status(500).json({ error: "Unable to load reservations right now." });
      }
    }

    const recent = [...memoryReservations].reverse().slice(0, 20);
    return res.json({
      reservations: recent,
      total: memoryReservations.length,
      source: "in-memory",
    });
  });

  app.post("/api/reservations", async (req, res) => {
    const validation = validateReservationInput(req.body);
    if (validation.error) {
      return res.status(400).json({ error: validation.error });
    }

    const { guestName, partySize, reservationDate, timeSlot, specialRequest } = validation.data;
    const meta = await metadataFetcher();

    if (pgPool) {
      try {
        await ensureSchema();
        const insertRes = await pgPool.query(
          `INSERT INTO reservations
             (guest_name, party_size, reservation_date, time_slot, special_request, served_by_instance, served_by_az)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, guest_name, party_size, reservation_date, time_slot,
                     special_request, served_by_instance, served_by_az, created_at`,
          [
            guestName,
            partySize,
            reservationDate,
            timeSlot,
            specialRequest,
            meta.instanceId,
            meta.availabilityZone,
          ]
        );
        return res.status(201).json({
          reservation: mapReservationRow(insertRes.rows[0]),
          database: "Amazon RDS PostgreSQL (Multi-AZ)",
        });
      } catch (err) {
        console.error("Create reservation database failure:", err.message);
        return res.status(500).json({ error: "Unable to save reservation right now." });
      }
    }

    const record = {
      id: nextMemoryReservationId++,
      guestName,
      partySize,
      reservationDate,
      timeSlot,
      specialRequest,
      servedByInstance: meta.instanceId,
      servedByAz: meta.availabilityZone,
      createdAt: new Date().toISOString(),
    };
    memoryReservations.push(record);

    return res.status(201).json({
      reservation: record,
      database: "In-Memory Fallback",
    });
  });

  app.get("/", (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  return { app, pgPool, initDbWithRetry };
}

if (require.main === module) {
  const PORT = parseInt(process.env.PORT || "8080", 10);
  const { app, pgPool, initDbWithRetry } = createApp();
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Manara Bistro listening on port ${PORT}`);
    initDbWithRetry().catch((err) => console.error("DB init error:", err.message));
  });

  function shutdown(signal) {
    console.log(`Received ${signal}; draining HTTP connections...`);
    server.close(async () => {
      if (pgPool) await pgPool.end().catch(() => {});
      process.exit(0);
    });
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

module.exports = { createApp };
