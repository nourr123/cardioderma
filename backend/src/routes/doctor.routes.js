const router = require("express").Router();
const service = require("../services/doctor.service");
const tariff = require("../services/tariff.service");
const { protect } = require("../middlewares/auth.middleware");

// Le service vérifie que l'utilisateur est médecin et ne renvoie que ses propres données
router.use(protect);

router.get("/dashboard", async (req, res) => {
  res.json({ success: true, ...(await service.dashboard(req.user)) });
});

// Tarif de consultation du médecin (en DT, 0 = gratuit)
router.get("/settings", async (req, res) => {
  res.json({ success: true, ...(await tariff.getSettings(req.user)) });
});
router.put("/settings", async (req, res) => {
  res.json({ success: true, ...(await tariff.setTarif(req.user, req.body?.tarifDT)) });
});

module.exports = router;
