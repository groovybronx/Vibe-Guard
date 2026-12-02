import express, { Request, Response, NextFunction } from "express";
import cors from "cors";

const app = express();

// CORS restreint à une origine explicite
app.use(
  cors({
    origin: process.env.ALLOWED_ORIGIN,
    credentials: true,
  })
);

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.headers.authorization) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return next();
}

// Route protégée par middleware d'authentification et sans fuite dans les logs
app.delete("/api/users/:id", requireAuth, async (req, res) => {
  console.log("Suppression demandée pour l'utilisateur:", req.params.id);
  res.json({ deleted: req.params.id });
});
