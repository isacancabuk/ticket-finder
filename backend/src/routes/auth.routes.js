import express from "express";
import { loginBroker, identifyPricingUser } from "../middleware/pricingAuth.js";

const router = express.Router();

/**
 * POST /api/auth/login
 * Validates admin credentials and returns the static API key on success.
 * İlan fiyatlandırma broker hesapları da (PRICING_USERS) buradan giriş yapar.
 * Body: { username: string, password: string }
 * Returns: { token: string, role: "admin" | "broker", name: string } on success, 401 on failure.
 */
router.post("/login", (req, res) => {
  const { username, password } = req.body;

  if (
    username === process.env.ADMIN_USERNAME &&
    password === process.env.ADMIN_PASSWORD
  ) {
    return res.json({ token: process.env.ADMIN_API_KEY, role: "admin", name: "admin" });
  }

  const broker = loginBroker(username, password);
  if (broker) return res.json(broker);

  return res.status(401).json({ error: "Geçersiz kullanıcı adı veya şifre" });
});

/**
 * GET /api/auth/me
 * Token'ın kime ait olduğunu döner (frontend sayfa yenilenince rolü buradan öğrenir).
 * Returns: { role, name } or 401.
 */
router.get("/me", (req, res) => {
  const user = identifyPricingUser(req.headers["x-admin-token"]);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  return res.json(user);
});

export default router;
