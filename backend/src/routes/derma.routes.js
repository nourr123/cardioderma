const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const axios = require("axios");
const FormData = require("form-data");
const jwt = require("jsonwebtoken");
const { protect } = require("../middlewares/auth.middleware");
const analysisService = require("../services/analysis.service");

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    /^image\/(jpeg|png|webp)$/.test(file.mimetype)
      ? cb(null, true)
      : cb(new Error("Format non supporté (JPG, PNG ou WEBP)")),
});

const AI_URL = process.env.AI_SERVICE_URL || "http://127.0.0.1:8000";

// Même dossier "uploads" que les justificatifs des médecins (admin.service), sous-dossier derma.
// Il n'est servi par aucune route publique : seules les routes protégées y accèdent.
const dermaDir = path.join(__dirname, "../../uploads", "derma");
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

router.post("/analyze", protect, upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "Aucune image reçue" });

  try {
    const form = new FormData();
    form.append("file", req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
    });

    const { data } = await axios.post(`${AI_URL}/predict`, form, {
      headers: form.getHeaders(),
      timeout: 60000,
    });

    // Le patient peut toujours échanger avec un médecin, même si le cas paraît simple.
    // Pour chaque analyse, on délivre un jeton signé (30 min) qui autorise CE patient à ouvrir
    // une conversation à propos de CETTE analyse. Sans ce jeton, impossible de contacter un
    // médecin : le client ne peut pas le falsifier. Quand l'IA recommande une consultation
    // ("Confiance faible : avis médical recommandé" / "Pathologie nécessitant un avis médical"),
    // le cas apparaît en plus dans la liste « À traiter » du médecin.
    const consultation = data.recommendation === "consultation";

    // La photo est conservée pour TOUTE analyse : elle sert au médecin si le patient le consulte.
    // Mettre à false pour ne la garder que lorsque l'IA recommande une consultation
    // (le médecin n'aura alors pas la photo des cas simples).
    const KEEP_PHOTO_ALWAYS = true;

    // Nom généré par le serveur (jamais celui du client) : pas de traversée de dossier.
    let image;
    if (KEEP_PHOTO_ALWAYS || consultation) {
      image = `${crypto.randomUUID()}.${EXT[req.file.mimetype]}`;
      try {
        await fs.promises.mkdir(dermaDir, { recursive: true });
        await fs.promises.writeFile(path.join(dermaDir, image), req.file.buffer);
      } catch (e) {
        console.error("Erreur enregistrement photo :", e);
        return res.status(500).json({ message: "Impossible d'enregistrer la photo pour le médecin" });
      }
    }

    // Historique : TOUTE analyse est enregistrée.
    // Un échec ici ne bloque pas l'analyse : le patient reçoit quand même son résultat.
    let analysis = null;
    try {
      analysis = await analysisService.createAnalysis(req.user._id, data, image);
    } catch (e) {
      console.error("Erreur enregistrement de l'analyse :", e);
    }

    data.referralToken = jwt.sign(
      {
        type: "derma-referral",
        uid: String(req.user._id),
        analysisId: analysis ? String(analysis._id) : undefined,
        prediction: data.prediction,
        confidence: data.confidence,
        reason: data.reason,
        image,
      },
      process.env.JWT_SECRET,
      { expiresIn: "30m", jwtid: crypto.randomUUID() }
    );

    res.json(data);
  } catch (err) {
    const status = err.response?.status === 400 ? 400 : 502;
    res.status(status).json({
      message: err.response?.data?.detail || "Le service d'analyse est indisponible",
    });
  }
});

// Historique des analyses du patient connecté (avec l'avis du médecin le cas échéant)
router.get("/history", protect, async (req, res) => {
  const analyses = await analysisService.listHistory(req.user);
  res.json({ success: true, analyses });
});

// Erreurs multer (taille, format) renvoyées en JSON propre
router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError || err.message?.startsWith("Format")) {
    return res.status(400).json({
      message: err.code === "LIMIT_FILE_SIZE" ? "L'image dépasse 5 Mo" : err.message,
    });
  }
  next(err);
});

module.exports = router;