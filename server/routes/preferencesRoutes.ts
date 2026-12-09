import { Router } from "express";
import { authenticate, type AuthenticatedRequest } from "../authMiddleware";
import { getUserPreferences, updateUserPreferences } from "../services/preferencesService";

const router = Router();

router.get("/api/preferences", authenticate, (req: AuthenticatedRequest, res) => {
  const userId = req.user?.userId;
  if (!userId) {
    return res.status(401).json({ error: "Usuario no autenticado." });
  }
  const prefs = getUserPreferences(userId);
  res.json({ preferences: prefs });
});

router.put("/api/preferences", authenticate, (req: AuthenticatedRequest, res) => {
  const userId = req.user?.userId;
  if (!userId) {
    return res.status(401).json({ error: "Usuario no autenticado." });
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const saved = updateUserPreferences(userId, body);
  res.json({ success: true, preferences: saved });
});

export default router;
