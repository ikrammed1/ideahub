const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const bcrypt = require("bcryptjs");

const app = require("../src/server");
const pool = require("../src/config/db");

const suffix =
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.slice(0, 8);
const memberEmail = `integration_${suffix}@example.test`;
const adminEmail = `integration_admin_${suffix}@example.test`;
const memberPassword = "Integration-member-password-2026";
const adminPassword = "Integration-admin-password-2026";

let server;
let baseUrl;
let ideaId;
let memberCookie;
let adminCookie;

async function request(path, method = "GET", body, cookie) {
  const headers = {};

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (cookie) {
    headers.Cookie = cookie;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.get("set-cookie");
  const text = await response.text();

  return {
    status: response.status,
    body: text ? JSON.parse(text) : {},
    cookie: setCookie ? setCookie.split(";")[0] : cookie
  };
}

before(async () => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Database integration tests must not run in production.");
  }

  await pool.query("SELECT 1");

  await new Promise((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", resolve);
    server.once("error", reject);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userIds = await client.query(
      "SELECT id::text AS id FROM users WHERE email = ANY($1::text[])",
      [[memberEmail, adminEmail]]
    );
    const ids = userIds.rows.map(row => row.id);

    if (ids.length) {
      const ideas = await client.query(
        "SELECT id::text AS id FROM ideas WHERE user_id = ANY($1::bigint[])",
        [ids]
      );
      const ideaIds = ideas.rows.map(row => row.id);

      if (ideaIds.length) {
        await client.query(
          "DELETE FROM comments WHERE idea_id = ANY($1::bigint[])",
          [ideaIds]
        );
        await client.query(
          "DELETE FROM votes WHERE idea_id = ANY($1::bigint[])",
          [ideaIds]
        );
        await client.query(
          "DELETE FROM ideas WHERE id = ANY($1::bigint[])",
          [ideaIds]
        );
      }

      await client.query(
        "DELETE FROM comments WHERE user_id = ANY($1::bigint[])",
        [ids]
      );
      await client.query(
        "DELETE FROM votes WHERE user_id = ANY($1::bigint[])",
        [ids]
      );
      await client.query(
        "DELETE FROM \"session\" WHERE sess->>'userId' = ANY($1::text[])",
        [ids]
      );
      await client.query(
        "DELETE FROM users WHERE id = ANY($1::bigint[]) AND email = ANY($2::text[])",
        [ids, [memberEmail, adminEmail]]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();

    if (server) {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    }

    await pool.end();
  }
});

test("authenticated site workflows persist to PostgreSQL", async () => {
  let response = await request("/api/ideas", "POST", {
    title: "Not allowed",
    description: "Anonymous writes must be denied.",
    category: "Projects"
  });
  assert.equal(response.status, 401);

  response = await request("/api/auth/signup", "POST", {
    fullName: "Integration Member",
    username: `integration_${suffix}`,
    email: memberEmail,
    password: memberPassword
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.user.role, "member");
  assert.equal("password_hash" in response.body.user, false);
  memberCookie = response.cookie;

  response = await request("/api/ideas", "POST", {
    title: "Persistent integration idea",
    description: "This row is isolated and removed after the test.",
    category: "Projects"
  }, memberCookie);
  assert.equal(response.status, 201);
  ideaId = response.body.ideaId;

  response = await request("/api/ideas", "GET", undefined, memberCookie);
  assert.equal(response.status, 200);
  assert(response.body.ideas.some(
    idea => idea.id === ideaId && idea.status === "pending"
  ));

  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await pool.query(
    `INSERT INTO users (username, email, password_hash, full_name, role)
     VALUES ($1, $2, $3, $4, 'admin')
     RETURNING id::text AS id`,
    [`integration_admin_${suffix}`, adminEmail, passwordHash, "Integration Admin"]
  );

  response = await request(
    `/api/admin/ideas/${ideaId}`,
    "PATCH",
    { action: "approve" },
    memberCookie
  );
  assert.equal(response.status, 403);

  response = await request("/api/auth/login", "POST", {
    email: adminEmail,
    password: adminPassword
  });
  assert.equal(response.status, 200);
  adminCookie = response.cookie;

  response = await request(
    `/api/admin/ideas/${ideaId}`,
    "PATCH",
    { action: "approve" },
    adminCookie
  );
  assert.equal(response.status, 200);

  response = await request("/api/ideas", "GET", undefined, memberCookie);
  assert(response.body.ideas.some(
    idea => idea.id === ideaId && idea.status === "approved"
  ));

  response = await request(
    `/api/ideas/${ideaId}/votes`,
    "POST",
    undefined,
    memberCookie
  );
  assert.equal(response.status, 200);
  assert.equal(response.body.voted, true);

  response = await request(
    `/api/ideas/${ideaId}/comments`,
    "POST",
    { content: "A persistent comment." },
    memberCookie
  );
  assert.equal(response.status, 201);

  response = await request("/api/ideas", "GET", undefined, adminCookie);
  const storedIdea = response.body.ideas.find(idea => idea.id === ideaId);
  assert.equal(storedIdea.comments.length, 1);
  assert.equal(storedIdea.votes.length, 1);

  response = await request("/api/auth/profile", "PATCH", {
    fullName: "Updated Integration Member",
    username: `integration_updated_${suffix}`,
    bio: "Saved profile",
    avatarUrl: ""
  }, memberCookie);
  assert.equal(response.status, 200);
  assert.equal(response.body.user.fullName, "Updated Integration Member");

  response = await request(
    `/api/ideas/${ideaId}`,
    "DELETE",
    undefined,
    memberCookie
  );
  assert.equal(response.status, 200);

  response = await request("/api/auth/logout", "POST", undefined, memberCookie);
  assert.equal(response.status, 200);
  response = await request("/api/auth/logout", "POST", undefined, adminCookie);
  assert.equal(response.status, 200);
});
