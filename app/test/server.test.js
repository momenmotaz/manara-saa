const test = require("node:test");
const assert = require("node:assert/strict");
const { createApp } = require("../server");

function startTestServer(options) {
  const { app } = createApp(options);
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function createMockPool({ healthy = true } = {}) {
  let visits = 0;
  let nextMenuId = 1;
  let nextReservationId = 1;
  const menuItems = [];
  const reservations = [];
  const queries = [];

  async function runQuery(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    queries.push({ sql: normalized, params });

    if (!healthy) {
      if (normalized.includes("CREATE TABLE")) {
        throw new Error("password authentication failed for user secret_leak");
      }
      throw new Error("connection refused to internal-rds-host:5432");
    }

    if (
      normalized.startsWith("SELECT pg_advisory_lock") ||
      normalized.startsWith("SELECT pg_advisory_unlock") ||
      normalized.startsWith("CREATE TABLE")
    ) {
      return { rows: [] };
    }

    if (normalized.startsWith("INSERT INTO menu_items")) {
      const [name, category, description, price, tag] = params;
      if (!menuItems.some((item) => item.name === name)) {
        menuItems.push({
          id: nextMenuId++,
          name,
          category,
          description,
          price: Number(price).toFixed(2),
          tag: tag || "",
          available: true,
        });
      }
      return { rows: [] };
    }

    if (normalized.startsWith("INSERT INTO page_visits")) {
      visits += 1;
      return { rows: [] };
    }

    if (normalized.startsWith("INSERT INTO reservations")) {
      const [
        guest_name,
        party_size,
        reservation_date,
        time_slot,
        special_request,
        served_by_instance,
        served_by_az,
      ] = params;
      const row = {
        id: nextReservationId++,
        guest_name,
        party_size,
        reservation_date,
        time_slot,
        special_request,
        served_by_instance,
        served_by_az,
        created_at: new Date(),
      };
      reservations.push(row);
      return { rows: [row] };
    }

    if (normalized.includes("FROM page_visits") && normalized.includes("COUNT(*)")) {
      return { rows: [{ total: visits }] };
    }

    if (normalized.includes("FROM menu_items") && normalized.includes("COUNT(*)")) {
      return { rows: [{ total: menuItems.filter((item) => item.available).length }] };
    }

    if (normalized.includes("FROM reservations") && normalized.includes("COUNT(*)")) {
      return { rows: [{ total: reservations.length }] };
    }

    if (normalized.includes("FROM menu_items")) {
      let rows = menuItems.filter((item) => item.available);
      if (normalized.includes("LOWER(category) = LOWER($1)")) {
        const target = String(params[0] || "").toLowerCase();
        rows = rows.filter((item) => item.category.toLowerCase() === target);
      }
      return { rows };
    }

    if (normalized.includes("FROM reservations")) {
      const rows = [...reservations].reverse().slice(0, 20);
      return { rows };
    }

    return { rows: [{ "?column?": 1 }] };
  }

  const client = {
    query: runQuery,
    release() {},
  };

  return {
    queries,
    async connect() {
      if (!healthy) {
        throw new Error("connection refused to internal-rds-host:5432");
      }
      return client;
    },
    query: runQuery,
    async end() {},
  };
}

const mockMeta = async () => ({
  instanceId: "i-test12345",
  availabilityZone: "us-east-1a",
  instanceType: "t3.micro",
  imdsVersion: "IMDSv2",
});

test("GET /health returns 200 in fallback mode when DATABASE_URL is unset", async () => {
  const { server, baseUrl } = await startTestServer({ pgPool: null, metadataFetcher: mockMeta });
  try {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "healthy");
    assert.equal(body.database, "in-memory-fallback");
  } finally {
    server.close();
  }
});

test("GET /health uses advisory lock and returns 200 connected with healthy pool", async () => {
  const pool = createMockPool({ healthy: true });
  const { server, baseUrl } = await startTestServer({ pgPool: pool, metadataFetcher: mockMeta });
  try {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "healthy");
    assert.equal(body.database, "connected");
    assert.ok(pool.queries.some((q) => q.sql.includes("pg_advisory_lock")));
    assert.ok(pool.queries.some((q) => q.sql.includes("pg_advisory_unlock")));
    assert.ok(pool.queries.some((q) => q.sql.includes("CREATE TABLE IF NOT EXISTS menu_items")));
    assert.ok(pool.queries.some((q) => q.sql.includes("CREATE TABLE IF NOT EXISTS reservations")));
  } finally {
    server.close();
  }
});

test("GET /health returns 503 without leaking raw DB errors when database fails", async () => {
  const pool = createMockPool({ healthy: false });
  const { server, baseUrl } = await startTestServer({ pgPool: pool, metadataFetcher: mockMeta });
  try {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, "unhealthy");
    assert.equal(body.database, "unavailable");
    assert.ok(!JSON.stringify(body).includes("internal-rds-host"));
    assert.ok(!JSON.stringify(body).includes("secret_leak"));
  } finally {
    server.close();
  }
});

test("GET /api/status persists visits in PostgreSQL and returns Manara Bistro counts", async () => {
  const pool = createMockPool({ healthy: true });
  const { server, baseUrl } = await startTestServer({ pgPool: pool, metadataFetcher: mockMeta });
  try {
    const r1 = await (await fetch(`${baseUrl}/api/status`)).json();
    const r2 = await (await fetch(`${baseUrl}/api/status`)).json();
    assert.equal(r1.totalVisits, 1);
    assert.equal(r2.totalVisits, 2);
    assert.equal(r2.service, "Manara Bistro Web App");
    assert.equal(r2.database, "Amazon RDS PostgreSQL (Multi-AZ)");
    assert.equal(r2.instanceId, "i-test12345");
    assert.equal(r2.imdsVersion, "IMDSv2");
    assert.ok(r2.menuItemsCount >= 8);
    assert.equal(r2.reservationsCount, 0);
  } finally {
    server.close();
  }
});

test("GET /api/menu returns full seeded menu and filters by category case-insensitively", async () => {
  const pool = createMockPool({ healthy: true });
  const { server, baseUrl } = await startTestServer({ pgPool: pool, metadataFetcher: mockMeta });
  try {
    const allRes = await fetch(`${baseUrl}/api/menu`);
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.restaurant, "Manara Bistro");
    assert.equal(allBody.source, "rds");
    assert.deepEqual(allBody.categories, ["Starters", "Mains", "Desserts", "Drinks"]);
    assert.ok(allBody.items.length >= 8);
    assert.equal(typeof allBody.items[0].price, "number");

    const mainsRes = await fetch(`${baseUrl}/api/menu?category=mains`);
    assert.equal(mainsRes.status, 200);
    const mainsBody = await mainsRes.json();
    assert.ok(mainsBody.items.length > 0);
    assert.ok(mainsBody.items.every((item) => item.category === "Mains"));
  } finally {
    server.close();
  }
});

test("POST and GET /api/reservations persist bookings in fallback mode", async () => {
  const { server, baseUrl } = await startTestServer({ pgPool: null, metadataFetcher: mockMeta });
  try {
    const createRes = await fetch(`${baseUrl}/api/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName: "Layla Hassan",
        partySize: "4",
        reservationDate: "2026-12-30",
        timeSlot: "7:30 PM",
        specialRequest: "Terrace seating",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.database, "In-Memory Fallback");
    assert.equal(created.reservation.guestName, "Layla Hassan");
    assert.equal(created.reservation.partySize, 4);
    assert.equal(created.reservation.servedByInstance, "i-test12345");
    assert.equal(created.reservation.servedByAz, "us-east-1a");

    const listRes = await fetch(`${baseUrl}/api/reservations`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.source, "in-memory");
    assert.equal(listBody.total, 1);
    assert.equal(listBody.reservations[0].guestName, "Layla Hassan");
    assert.equal(listBody.reservations[0].servedByInstance, "i-test12345");
    assert.equal(listBody.reservations[0].servedByAz, "us-east-1a");
  } finally {
    server.close();
  }
});

test("POST and GET /api/reservations persist bookings in mocked PostgreSQL mode", async () => {
  const pool = createMockPool({ healthy: true });
  const { server, baseUrl } = await startTestServer({ pgPool: pool, metadataFetcher: mockMeta });
  try {
    const createRes = await fetch(`${baseUrl}/api/reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName: "Omar El-Sayed",
        partySize: 2,
        reservationDate: "2026-12-31",
        timeSlot: "8:00 PM",
        specialRequest: "Window table",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.database, "Amazon RDS PostgreSQL (Multi-AZ)");
    assert.equal(created.reservation.guestName, "Omar El-Sayed");
    assert.equal(created.reservation.servedByInstance, "i-test12345");
    assert.equal(created.reservation.servedByAz, "us-east-1a");

    const listRes = await fetch(`${baseUrl}/api/reservations`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.source, "rds");
    assert.equal(listBody.total, 1);
    assert.equal(listBody.reservations[0].guestName, "Omar El-Sayed");
    assert.equal(listBody.reservations[0].specialRequest, "Window table");
  } finally {
    server.close();
  }
});

test("POST /api/reservations returns 400 on invalid inputs", async () => {
  const { server, baseUrl } = await startTestServer({ pgPool: null, metadataFetcher: mockMeta });
  try {
    const invalidPayloads = [
      { partySize: 2, reservationDate: "2026-12-30", timeSlot: "7:00 PM" },
      { guestName: "   ", partySize: 2, reservationDate: "2026-12-30", timeSlot: "7:00 PM" },
      { guestName: "Tariq", partySize: 0, reservationDate: "2026-12-30", timeSlot: "7:00 PM" },
      { guestName: "Tariq", partySize: 15, reservationDate: "2026-12-30", timeSlot: "7:00 PM" },
      { guestName: "Tariq", partySize: "2.5", reservationDate: "2026-12-30", timeSlot: "7:00 PM" },
      { guestName: "Tariq", partySize: 2, reservationDate: "30-12-2026", timeSlot: "7:00 PM" },
      { guestName: "Tariq", partySize: 2, reservationDate: "2026-02-31", timeSlot: "7:00 PM" },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/reservations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for payload: ${JSON.stringify(payload)}`);
      const body = await res.json();
      assert.ok(typeof body.error === "string" && body.error.length > 0);
    }
  } finally {
    server.close();
  }
});

test("GET / and /static/styles.css serve frontend assets with cache headers", async () => {
  const { server, baseUrl } = await startTestServer({ pgPool: null, metadataFetcher: mockMeta });
  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("Manara Bistro"));

    const cssRes = await fetch(`${baseUrl}/static/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.ok((cssRes.headers.get("cache-control") || "").includes("max-age="));
  } finally {
    server.close();
  }
});
