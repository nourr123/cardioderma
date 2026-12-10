const Stripe = require("stripe");
const payment = require("../services/payment.service");
const { emitAppointment, emitMessage } = require("../utils/realtime");

// Diffuse en direct la carte de rendez-vous (statut de paiement) et le message système
const broadcast = (req, result) => {
  if (!result) return;
  const io = req.app.get("io");
  emitAppointment(io, result.appointment);
  if (result.payload) emitMessage(io, result.payload);
};

// POST /api/appointments/:id/pay -> { url } (page de paiement Stripe)
const pay = async (req, res) => {
  const { url } = await payment.startCheckout(req.user, req.params.id);
  res.status(201).json({ success: true, url });
};

// GET /api/appointments/:id/payment/confirm?session_id=...  (page de retour de Stripe)
const confirm = async (req, res) => {
  const result = await payment.confirm(req.user, req.params.id, req.query.session_id);
  broadcast(req, result);
  res.json({ success: true, appointment: result.appointment, pending: result.pending });
};

// POST /api/payments/webhook : corps BRUT + signature Stripe (voir README de l'installation)
const webhook = async (req, res) => {
  const secret = process.env.STRIPE_CONSULTATION_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) return res.status(503).send("Webhook non configuré");

  let event;
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch (err) {
    console.error("[paiement] webhook : signature invalide :", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    broadcast(req, await payment.handleEvent(event));
    res.json({ received: true });
  } catch (err) {
    console.error("[paiement] webhook : erreur :", err);
    res.status(500).json({ message: "Erreur de traitement" }); // Stripe réessaiera
  }
};

module.exports = { pay, confirm, webhook };
