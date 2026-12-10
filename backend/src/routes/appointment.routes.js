const router = require("express").Router();
const controller = require("../controllers/appointment.controller");
const payment = require("../controllers/payment.controller");
const { protect } = require("../middlewares/auth.middleware");

// Patient ou médecin connecté : le service vérifie qu'il fait partie du rendez-vous
router.use(protect);

router.get("/", controller.listMine); // mes rendez-vous (à venir + historique)
router.post("/:id/pay", payment.pay); // patient : ouvre la page de paiement Stripe
router.get("/:id/payment/confirm", payment.confirm); // patient : retour de Stripe, vérifié auprès de Stripe
router.patch("/:id", controller.respond); // body : { action: "accept" | "decline" | "cancel" | "complete" }

module.exports = router;
