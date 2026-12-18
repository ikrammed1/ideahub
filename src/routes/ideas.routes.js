const express = require("express");
const { z } = require("zod");

const pool = require("../config/db");

const router = express.Router();

const categories = [
  "Projects",
  "Events",
  "Workshops",
  "Improvements",
  "Other"
];

const ideaSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(10000),
  category: z.enum(categories)
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  username: z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/),
  bio: z.string().trim().max(1000),
  avatarUrl: z.union([z.literal(""), z.string().url().max(2000)])
});

const commentSchema = z.object({
  content: z.string().trim().min(1).max(3000)
});

const moderationSchema = z.object({
  action: z.enum([
    "approve",
    "reject",
    "toggle-feature",
    "unpublish",
    "archive",
    "restore"
  ]),
  reason: z.string().trim().max(2000).optional()
});

function isValidId(value) {
  return typeof value === "string" && /^[1-9]\d*$/.test(value);
}

function requireLogin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      success: false,
      message: "Please log in to continue."
    });
  }

  next();
}

async function requireAdmin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      success: false,
      message: "Please log in to continue."
    });
  }

  try {
    const result = await pool.query(
      "SELECT id, role FROM users WHERE id = $1",
      [req.session.userId]
    );

    if (!result.rows[0]) {
      return res.status(401).json({
        success: false,
        message: "Your session is no longer valid. Please log in again."
      });
    }

    if (result.rows[0].role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Administrator access is required."
      });
    }

    req.user = result.rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function sendValidationError(res, message, issues) {
  return res.status(400).json({
    success: false,
    message,
    errors: issues.map(issue => ({
      field: issue.path.join("."),
      message: issue.message
    }))
  });
}

router.get("/ideas", async (req, res, next) => {
  try {
    let visibility = "i.status = 'approved'";
    const values = [];

    if (req.session.userId) {
      const currentUser = await pool.query(
        "SELECT role FROM users WHERE id = $1",
        [req.session.userId]
      );

      if (currentUser.rows[0]?.role === "admin") {
        visibility = "TRUE";
      } else if (currentUser.rows[0]) {
        values.push(req.session.userId);
        visibility = `(i.status = 'approved' OR i.user_id = $1)`;
      }
    }

    const result = await pool.query(
      `SELECT
        i.id::text AS id,
        i.user_id::text AS "userId",
        i.title,
        i.description,
        i.category,
        i.status,
        i.is_featured AS "isFeatured",
        i.rejection_reason AS "rejectionReason",
        i.created_at AS "createdAt",
        i.published_at AS "publishedAt",
        json_build_object(
          'id', owner.id::text,
          'username', owner.username
        ) AS author,
        COALESCE((
          SELECT json_agg(v.user_id::text ORDER BY v.created_at)
          FROM votes v
          WHERE v.idea_id = i.id
        ), '[]'::json) AS votes,
        COALESCE((
          SELECT json_agg(
            json_build_object(
              'id', c.id::text,
              'userId', c.user_id::text,
              'content', c.content,
              'createdAt', c.created_at,
              'author', json_build_object(
                'id', commenter.id::text,
                'username', commenter.username
              )
            ) ORDER BY c.created_at
          )
          FROM comments c
          JOIN users commenter ON commenter.id = c.user_id
          WHERE c.idea_id = i.id
        ), '[]'::json) AS comments
       FROM ideas i
       JOIN users owner ON owner.id = i.user_id
       WHERE ${visibility}
       ORDER BY i.is_featured DESC, i.published_at DESC NULLS LAST, i.created_at DESC`,
      values
    );

    return res.json({
      success: true,
      ideas: result.rows
    });
  } catch (error) {
    next(error);
  }
});

router.post("/ideas", requireLogin, async (req, res, next) => {
  const validation = ideaSchema.safeParse(req.body);

  if (!validation.success) {
    return sendValidationError(
      res,
      "Please check the idea details.",
      validation.error.issues
    );
  }

  try {
    const result = await pool.query(
      `INSERT INTO ideas (user_id, title, description, category)
       VALUES ($1, $2, $3, $4)
       RETURNING id::text AS id`,
      [
        req.session.userId,
        validation.data.title,
        validation.data.description,
        validation.data.category
      ]
    );

    return res.status(201).json({
      success: true,
      ideaId: result.rows[0].id,
      message: "Your idea was submitted for review."
    });
  } catch (error) {
    next(error);
  }
});

router.patch("/ideas/:ideaId", requireLogin, async (req, res, next) => {
  if (!isValidId(req.params.ideaId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid idea ID."
    });
  }

  const validation = ideaSchema.safeParse(req.body);

  if (!validation.success) {
    return sendValidationError(
      res,
      "Please check the idea details.",
      validation.error.issues
    );
  }

  try {
    const result = await pool.query(
      `UPDATE ideas
       SET title = $1,
           description = $2,
           category = $3,
           status = 'pending',
           is_featured = false,
           rejection_reason = NULL,
           published_at = NULL,
           updated_at = NOW()
       WHERE id = $4
         AND user_id = $5
         AND status <> 'archived'
       RETURNING id::text AS id`,
      [
        validation.data.title,
        validation.data.description,
        validation.data.category,
        req.params.ideaId,
        req.session.userId
      ]
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        success: false,
        message: "Idea not found or cannot be edited."
      });
    }

    return res.json({
      success: true,
      message: "Your edited idea was returned to review."
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/ideas/:ideaId", requireLogin, async (req, res, next) => {
  if (!isValidId(req.params.ideaId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid idea ID."
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const ownedIdea = await client.query(
      `SELECT id
       FROM ideas
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [req.params.ideaId, req.session.userId]
    );

    if (!ownedIdea.rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Idea not found."
      });
    }

    await client.query("DELETE FROM comments WHERE idea_id = $1", [
      req.params.ideaId
    ]);
    await client.query("DELETE FROM votes WHERE idea_id = $1", [
      req.params.ideaId
    ]);
    await client.query("DELETE FROM ideas WHERE id = $1", [
      req.params.ideaId
    ]);

    await client.query("COMMIT");

    return res.json({
      success: true,
      message: "Idea withdrawn."
    });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

router.post(
  "/ideas/:ideaId/votes",
  requireLogin,
  async (req, res, next) => {
    if (!isValidId(req.params.ideaId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid idea ID."
      });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const idea = await client.query(
        "SELECT status FROM ideas WHERE id = $1 FOR UPDATE",
        [req.params.ideaId]
      );

      if (!idea.rows[0] || idea.rows[0].status !== "approved") {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          message: "This idea is not available for voting."
        });
      }

      const existingVote = await client.query(
        "SELECT id FROM votes WHERE user_id = $1 AND idea_id = $2",
        [req.session.userId, req.params.ideaId]
      );

      let voted;

      if (existingVote.rows[0]) {
        await client.query(
          "DELETE FROM votes WHERE user_id = $1 AND idea_id = $2",
          [req.session.userId, req.params.ideaId]
        );
        voted = false;
      } else {
        await client.query(
          "INSERT INTO votes (user_id, idea_id) VALUES ($1, $2)",
          [req.session.userId, req.params.ideaId]
        );
        voted = true;
      }

      await client.query("COMMIT");

      return res.json({
        success: true,
        voted
      });
    } catch (error) {
      await client.query("ROLLBACK");
      next(error);
    } finally {
      client.release();
    }
  }
);

router.post(
  "/ideas/:ideaId/comments",
  requireLogin,
  async (req, res, next) => {
    if (!isValidId(req.params.ideaId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid idea ID."
      });
    }

    const validation = commentSchema.safeParse(req.body);

    if (!validation.success) {
      return sendValidationError(
        res,
        "Please enter a valid comment.",
        validation.error.issues
      );
    }

    try {
      const result = await pool.query(
        `INSERT INTO comments (user_id, idea_id, content)
         SELECT $1, i.id, $3
         FROM ideas i
         WHERE i.id = $2 AND i.status = 'approved'
         RETURNING id::text AS id`,
        [
          req.session.userId,
          req.params.ideaId,
          validation.data.content
        ]
      );

      if (!result.rows[0]) {
        return res.status(404).json({
          success: false,
          message: "This idea is not available for discussion."
        });
      }

      return res.status(201).json({
        success: true,
        message: "Comment posted."
      });
    } catch (error) {
      next(error);
    }
  }
);

router.patch(
  "/admin/ideas/:ideaId",
  requireAdmin,
  async (req, res, next) => {
    if (!isValidId(req.params.ideaId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid idea ID."
      });
    }

    const validation = moderationSchema.safeParse(req.body);

    if (!validation.success) {
      return sendValidationError(
        res,
        "Please provide a valid moderation action.",
        validation.error.issues
      );
    }

    const { action, reason } = validation.data;

    if (action === "reject" && !reason?.trim()) {
      return res.status(400).json({
        success: false,
        message: "A rejection reason is required."
      });
    }

    const statements = {
      approve: {
        sql: `UPDATE ideas
              SET status = 'approved', published_at = NOW(),
                  rejection_reason = NULL, is_featured = false,
                  updated_at = NOW()
              WHERE id = $1 AND status = 'pending'`,
        values: [req.params.ideaId]
      },
      reject: {
        sql: `UPDATE ideas
              SET status = 'rejected', rejection_reason = $2,
                  is_featured = false, published_at = NULL,
                  updated_at = NOW()
              WHERE id = $1 AND status = 'pending'`,
        values: [req.params.ideaId, reason?.trim() || null]
      },
      "toggle-feature": {
        sql: `UPDATE ideas
              SET is_featured = NOT is_featured, updated_at = NOW()
              WHERE id = $1 AND status = 'approved'`,
        values: [req.params.ideaId]
      },
      unpublish: {
        sql: `UPDATE ideas
              SET status = 'pending', is_featured = false,
                  published_at = NULL, updated_at = NOW()
              WHERE id = $1 AND status = 'approved'`,
        values: [req.params.ideaId]
      },
      archive: {
        sql: `UPDATE ideas
              SET status = 'archived', is_featured = false,
                  updated_at = NOW()
              WHERE id = $1 AND status = 'approved'`,
        values: [req.params.ideaId]
      },
      restore: {
        sql: `UPDATE ideas
              SET status = 'pending', published_at = NULL,
                  is_featured = false, rejection_reason = NULL,
                  updated_at = NOW()
              WHERE id = $1 AND status = 'archived'`,
        values: [req.params.ideaId]
      }
    };

    try {
      const statement = statements[action];
      const result = await pool.query(statement.sql, statement.values);

      if (result.rowCount === 0) {
        return res.status(409).json({
          success: false,
          message: "The idea is not in a state that allows this action."
        });
      }

      return res.json({
        success: true,
        message: "Idea updated."
      });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/admin/comments/:commentId",
  requireAdmin,
  async (req, res, next) => {
    if (!isValidId(req.params.commentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid comment ID."
      });
    }

    try {
      const result = await pool.query(
        "DELETE FROM comments WHERE id = $1",
        [req.params.commentId]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Comment not found."
        });
      }

      return res.json({
        success: true,
        message: "Comment deleted."
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
