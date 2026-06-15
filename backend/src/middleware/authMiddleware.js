/**
 * Express middleware that validates the static admin API key.
 * Checks the `x-admin-token` header against `process.env.ADMIN_API_KEY`.
 * Returns 401 if the token is missing or invalid.
 */
export function requireAuth(req, res, next) {
  const token = req.headers["x-admin-token"];
  if (!token || token !== process.env.ADMIN_API_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
