require("dotenv").config();

const bcrypt = require("bcryptjs");
const { z } = require("zod");

const pool = require("../src/config/db");

const adminSchema = z.object({
  ADMIN_EMAIL: z.string().trim().email().max(254),
  ADMIN_USERNAME: z.string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/),
  ADMIN_FULL_NAME: z.string().trim().min(2).max(100),
  ADMIN_PASSWORD: z.string().min(12).max(72)
});

async function createAdmin() {
  const validation = adminSchema.safeParse({
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_USERNAME: process.env.ADMIN_USERNAME,
    ADMIN_FULL_NAME: process.env.ADMIN_FULL_NAME,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD
  });

  if (!validation.success) {
    throw new Error(
      "Set ADMIN_EMAIL, ADMIN_USERNAME, ADMIN_FULL_NAME, and a 12-72 character ADMIN_PASSWORD for this command."
    );
  }

  const admin = validation.data;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('ideahub-admin-bootstrap'))"
    );

    const existingAdmin = await client.query(
      "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
    );

    if (existingAdmin.rows[0]) {
      throw new Error(
        "An administrator already exists. This command will not create another one."
      );
    }

    const passwordHash = await bcrypt.hash(admin.ADMIN_PASSWORD, 12);

    await client.query(
      `INSERT INTO users (username, email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4, 'admin')`,
      [
        admin.ADMIN_USERNAME,
        admin.ADMIN_EMAIL.toLowerCase(),
        passwordHash,
        admin.ADMIN_FULL_NAME
      ]
    );

    await client.query("COMMIT");
    console.log("Administrator account created.");
  } catch (error) {
    await client.query("ROLLBACK");

    if (error.code === "23505") {
      throw new Error("That email or username is already in use.");
    }

    throw error;
  } finally {
    client.release();
  }
}

createAdmin()
  .catch(error => {
    console.error("Could not create administrator:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
