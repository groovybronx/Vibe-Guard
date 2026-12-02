import express from "express";
import cors from "cors";

const app = express();

// Cas 1 : CORS totalement ouvert avec credentials autorisés
app.use(
  cors({
    origin: "*",
    credentials: true,
  })
);

// Cas 2 : Route destructive sans middleware ni vérification d'authentification
app.delete("/api/users/:id", async (req, res) => {
  // Cas 3 : Log de données sensibles
  console.log("Auth header reçu:", req.headers.authorization);
  console.log("Body password:", req.body.password);

  res.json({ deleted: req.params.id });
});
