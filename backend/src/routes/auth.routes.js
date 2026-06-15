import express from "express";

const router = express.Router();

/**
 * POST /api/auth/login
 * Validates admin credentials and returns the static API key on success.
 * Body: { username: string, password: string }
 * Returns: { token: string } on success, 401 on failure.
 */
router.post("/login", (req, res) => {
  const { username, password } = req.body;

  if (
    username === process.env.ADMIN_USERNAME &&
    password === process.env.ADMIN_PASSWORD
  ) {
    return res.json({ token: process.env.ADMIN_API_KEY });
  }

  return res.status(401).json({ error: "Geçersiz kullanıcı adı veya şifre" });
});

export default router;
