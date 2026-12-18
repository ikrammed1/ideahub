const express = require("express");
const bcrypt = require("bcryptjs");
const { rateLimit } = require("express-rate-limit");
const { z } = require("zod");

const pool = require("../config/db");

const router = express.Router();

/*
  Limit repeated signup/login attempts.
  This is a basic development protection;
  production deployment will need reviewed limits.
*/
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many attempts. Please try again later."
  }
});

/*
  Validate signup data.
*/
const signupSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  username: z.string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(72)
});

/*
  Validate login data.
*/
const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(72)
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  username: z.string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/),
  bio: z.string().trim().max(1000),
  avatarUrl: z.union([z.literal(""), z.string().url().max(2000)])
});

/*
  Return safe user data.
  Never send password_hash to the browser.
*/
function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    fullName: user.full_name,
    bio: user.bio,
    avatarUrl: user.avatar_url,
    role: user.role,
    createdAt: user.created_at
  };
}

/*
  Regenerate the session ID after authentication.
  This helps protect against session fixation.
*/
function startUserSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) {
        return reject(error);
      }

      req.session.userId = userId;

      req.session.save((saveError) => {
        if (saveError) {
          return reject(saveError);
        }

        resolve();
      });
    });
  });
}

/*
  POST /api/auth/signup
*/
router.post("/signup", authLimiter, async (req, res) => {
  try {
    const validation = signupSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Please check your signup information.",
        errors: validation.error.issues.map(issue => ({
          field: issue.path.join("."),
          message: issue.message
        }))
      });
    }

    const fullName = validation.data.fullName;
    const username = validation.data.username;
    const email = validation.data.email.toLowerCase();
    const password = validation.data.password;

    // Hash the password before saving it.
    const passwordHash = await bcrypt.hash(password, 12);

    /*
      Notice:
      We do NOT accept a role from the browser.
      PostgreSQL's default role creates a regular member.
    */
    const result = await pool.query(
      `INSERT INTO users
        (username, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)
       RETURNING
        id, username, email, full_name,
        bio, avatar_url, role, created_at`,
      [username, email, passwordHash, fullName]
    );

    const user = result.rows[0];

    await startUserSession(req, user.id);

    return res.status(201).json({
      success: true,
      message: "Account created successfully.",
      user: publicUser(user)
    });

  } catch (error) {
    // PostgreSQL unique constraint violation.
    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "Username or email is already in use."
      });
    }

    console.error("Signup error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not create your account."
    });
  }
});


/*
  POST /api/auth/login
*/
router.post("/login", authLimiter, async (req, res) => {
  try {
    const validation = loginSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email and password."
      });
    }

    const email = validation.data.email.toLowerCase();
    const password = validation.data.password;

    const result = await pool.query(
      `SELECT
        id, username, email, password_hash,
        full_name, bio, avatar_url, role, created_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [email]
    );

    const user = result.rows[0];

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Incorrect email or password."
      });
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatches) {
      return res.status(401).json({
        success: false,
        message: "Incorrect email or password."
      });
    }

    await startUserSession(req, user.id);

    return res.json({
      success: true,
      message: "Logged in successfully.",
      user: publicUser(user)
    });

  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not log in."
    });
  }
});


/*
  GET /api/auth/me
  Ask: Is there a logged-in user in this browser session?
*/
router.get("/me", async (req, res) => {
  try {
    if (!req.session.userId) {
      return res.json({
        success: true,
        authenticated: false,
        user: null
      });
    }

    const result = await pool.query(
      `SELECT
        id, username, email, full_name,
        bio, avatar_url, role, created_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [req.session.userId]
    );

    const user = result.rows[0];

    if (!user) {
      return req.session.destroy(() => {
        res.json({
          success: true,
          authenticated: false,
          user: null
        });
      });
    }

    return res.json({
      success: true,
      authenticated: true,
      user: publicUser(user)
    });

  } catch (error) {
    console.error("Session check error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not check login session."
    });
  }
});

/*
  PATCH /api/auth/profile
*/
router.patch("/profile", async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({
      success: false,
      message: "Please log in to continue."
    });
  }

  const validation = profileSchema.safeParse(req.body);

  if (!validation.success) {
    return res.status(400).json({
      success: false,
      message: "Please check your profile information.",
      errors: validation.error.issues.map(issue => ({
        field: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  try {
    const result = await pool.query(
      `UPDATE users
       SET full_name = $1,
           username = $2,
           bio = $3,
           avatar_url = $4
       WHERE id = $5
       RETURNING
        id, username, email, full_name,
        bio, avatar_url, role, created_at`,
      [
        validation.data.fullName,
        validation.data.username,
        validation.data.bio,
        validation.data.avatarUrl || null,
        req.session.userId
      ]
    );

    if (!result.rows[0]) {
      return res.status(401).json({
        success: false,
        message: "Your session is no longer valid. Please log in again."
      });
    }

    return res.json({
      success: true,
      message: "Profile updated.",
      user: publicUser(result.rows[0])
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "This username is already in use."
      });
    }

    console.error("Profile update error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not update your profile."
    });
  }
});


/*
  POST /api/auth/logout
*/
router.post("/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) {
      console.error("Logout error:", error);

      return res.status(500).json({
        success: false,
        message: "Could not log out."
      });
    }

    res.clearCookie("ideahub.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/"
    });

    return res.json({
      success: true,
      message: "Logged out successfully."
    });
  });
});

module.exports = router;