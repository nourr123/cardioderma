const Stripe = require("stripe");
const Appointment = require("../models/appointment");
const User = require("../models/user");
const ApiError = require("../utils/ApiError");
const consultation = require("./consultation.service");
const appointments = require("./appointment.service");

const { isId, sid } = consultation;

/* ------------------------------- Configuration ----------------------------- */
// Mêmes variables que le module marketplace : STRIPE_SECRET_KEY, STRIPE_CURRENCY, TND_PER_UNIT, CLIENT_URL

let stripeClient = null;
const getStripe = () => {
  if (!stripeClient) {
    if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(503, "Paiement indisponible (clé Stripe manquante)");
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY, { timeout: 15000, maxNetworkRetries: 0 });
  }
  return stripeClient;
};
const setStripeClient = (client) => {
  stripeClient = client; // utilisé par les tests
};

const currency = () => (process.env.STRIPE_CURRENCY || "eur").toLowerCase();
const tndPerUnit = () => Number(process.env.TND_PER_UNIT) || 3.4;
const clientUrl = () => process.env.CLIENT_URL || "http://localhost:5173";

// DT -> plus petite unité de la devise Stripe (centimes), comme dans le module marketplace
const toMinorUnit = (dt) => Math.max(1, Math.round((dt / tndPerUnit()) * 100));

const REFUND_BEFORE_MS = 24 * 60 * 60 * 1000; // le patient est remboursé s'il annule au moins 24 h avant

const stripeError = (err) => {
  console.error("[paiement] Stripe :", err.type, "-", err.message);
  if (err instanceof ApiError) return err;
  return new ApiError(
    502,
    err.type === "StripeConnectionError"
      ? "Impossible de joindre Stripe depuis le serveur (problème de réseau). Réessayez."
      : "Le paiement est momentanément indisponible. Réessayez."
  );
};

/* ------------------------------- Enregistrement ---------------------------- */

const dtLabel = (n) => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} DT`;

// Message système dans la conversation (envoyé "au nom du patient" : c'est lui qui a payé)
const announce = async (appt, text) => {
  const sender = { _id: appt.patient?._id ?? appt.patient, role: "patient" };
  return consultation.createMessage({ _id: appt.conversation }, sender, { type: "system", text });
};

const reload = (id) => appointments.populate(Appointment.findById(id));

// Rembourse : on "réserve" d'abord le statut (un seul appel passe), puis on appelle Stripe.
const refund = async (appt, reason) => {
  const claimed = await Appointment.findOneAndUpdate(
    { _id: appt._id, paymentStatus: "paid" },
    { $set: { paymentStatus: "refunded", refundedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!claimed) return "already";

  const pi = claimed.stripePaymentIntentId || appt.stripePaymentIntentId;
  try {
    if (!pi) throw new Error("payment_intent manquant");
    await getStripe().refunds.create({ payment_intent: pi }, { idempotencyKey: `refund-${sid(appt)}` });
    console.log(`[paiement] ${sid(appt)} remboursé (${reason})`);
    return "refunded";
  } catch (err) {
    console.error(`[paiement] REMBOURSEMENT ÉCHOUÉ pour ${sid(appt)} (${reason}) :`, err.message);
    await Appointment.updateOne({ _id: appt._id }, { $set: { paymentStatus: "refund_failed" } });
    return "refund_failed";
  }
};

// Paiement reçu (confirmation du client OU webhook). Idempotent.
// session : objet Checkout Session de Stripe, déjà vérifié "paid".
const markPaid = async (appointmentId, session) => {
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, paymentStatus: "unpaid" },
    {
      $set: {
        paymentStatus: "paid",
        paidAt: new Date(),
        stripeSessionId: session.id,
        stripePaymentIntentId: session.payment_intent ? String(session.payment_intent) : "",
      },
    },
    { returnDocument: "after" }
  );

  if (!updated) {
    // Déjà traité. Si c'est un AUTRE paiement (deux sessions payées) : on rembourse le doublon.
    const current = await Appointment.findById(appointmentId);
    if (current?.paymentStatus === "paid" && current.stripeSessionId !== session.id && session.payment_intent) {
      try {
        await getStripe().refunds.create(
          { payment_intent: String(session.payment_intent) },
          { idempotencyKey: `dup-${session.id}` }
        );
        console.warn(`[paiement] doublon remboursé pour ${appointmentId} (session ${session.id})`);
      } catch (err) {
        console.error(`[paiement] DOUBLON À REMBOURSER À LA MAIN pour ${appointmentId} :`, err.message);
      }
    }
    return null;
  }

  // Rendez-vous annulé pendant le paiement : on rembourse tout de suite
  if (updated.status !== "confirme") {
    await refund(updated, "rendez-vous non confirmé");
    const appointment = appointments.serialize(await reload(updated._id));
    const payload = await announce(updated, "Paiement remboursé : le rendez-vous n'est plus confirmé.");
    return { appointment, payload };
  }

  const appointment = appointments.serialize(await reload(updated._id));
  const payload = await announce(updated, `Paiement reçu : consultation du ${appointments.formatDate(updated.startsAt)} réglée.`);
  return { appointment, payload };
};

/* ---------------------------------- Payer ---------------------------------- */

const ownAppointment = async (user, appointmentId) => {
  if (user.role !== "patient") throw new ApiError(403, "Seul le patient peut régler la consultation");
  if (!isId(appointmentId)) throw new ApiError(404, "Rendez-vous introuvable");
  const appt = await Appointment.findOne({ _id: appointmentId, patient: user._id });
  if (!appt) throw new ApiError(404, "Rendez-vous introuvable");
  return appt;
};

// Crée (ou reprend) la page de paiement Stripe. Renvoie { url }.
const startCheckout = async (user, appointmentId) => {
  const appt = await ownAppointment(user, appointmentId);

  if (appt.status !== "confirme") throw new ApiError(409, "Le rendez-vous doit être confirmé avant le paiement");
  if (!(appt.price > 0)) throw new ApiError(409, "Cette consultation est gratuite");
  if (appt.paymentStatus === "paid") throw new ApiError(409, "Cette consultation est déjà réglée");
  if (appt.paymentStatus !== "unpaid") throw new ApiError(409, "Le paiement de ce rendez-vous n'est plus possible");
  if (new Date(appt.endsAt) < new Date()) throw new ApiError(409, "Ce rendez-vous est terminé");

  try {
    const stripe = getStripe();

    // Une page de paiement est peut-être déjà ouverte : on la réutilise (évite de payer deux fois)
    if (appt.stripeSessionId) {
      const existing = await stripe.checkout.sessions.retrieve(appt.stripeSessionId);
      if (existing.payment_status === "paid") {
        await markPaid(appt._id, existing);
        throw new ApiError(409, "Cette consultation est déjà réglée");
      }
      if (existing.status === "open" && existing.url) return { url: existing.url };
    }

    const medecin = await User.findById(appt.medecin);
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: currency(),
            unit_amount: toMinorUnit(appt.price),
            product_data: {
              name: `Consultation en ligne${medecin ? ` – Dr ${medecin.nom}` : ""}`,
              description: appointments.formatDate(appt.startsAt),
            },
          },
        },
      ],
      client_reference_id: sid(appt),
      metadata: { appointmentId: sid(appt) },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60, // Stripe impose au moins 30 min
      success_url: `${clientUrl()}/rendez-vous/paiement?session_id={CHECKOUT_SESSION_ID}&rdv=${sid(appt)}`,
      cancel_url: `${clientUrl()}/rendez-vous?paiement=annule`,
    });

    await Appointment.updateOne({ _id: appt._id }, { $set: { stripeSessionId: session.id } });
    return { url: session.url };
  } catch (err) {
    throw stripeError(err);
  }
};

// Appelée par la page de retour : on interroge Stripe (jamais confiance au navigateur).
const confirm = async (user, appointmentId, sessionId) => {
  const appt = await ownAppointment(user, appointmentId);

  if (appt.paymentStatus === "paid") {
    return { appointment: appointments.serialize(await reload(appt._id)), payload: null, pending: false };
  }
  if (typeof sessionId !== "string" || !sessionId || sessionId !== appt.stripeSessionId) {
    throw new ApiError(400, "Session de paiement inconnue pour ce rendez-vous");
  }

  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (session.metadata?.appointmentId !== sid(appt)) throw new ApiError(400, "Session de paiement inconnue pour ce rendez-vous");

    if (session.payment_status === "paid") {
      if (session.amount_total !== toMinorUnit(appt.price)) {
        console.error(`[paiement] montant inattendu pour ${sid(appt)} : ${session.amount_total}`);
        throw new ApiError(409, "Montant du paiement inattendu : contactez le support");
      }
      const result = await markPaid(appt._id, session);
      if (result) return { ...result, pending: false };
      return { appointment: appointments.serialize(await reload(appt._id)), payload: null, pending: false };
    }
    return { appointment: appointments.serialize(await reload(appt._id)), payload: null, pending: true };
  } catch (err) {
    throw stripeError(err);
  }
};

// Webhook Stripe (facultatif mais recommandé : confirme même si le patient ferme l'onglet)
const handleEvent = async (event) => {
  const types = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
  if (!types.includes(event.type)) return null;

  const session = event.data.object;
  const appointmentId = session.metadata?.appointmentId;
  if (!appointmentId || !isId(appointmentId) || session.payment_status !== "paid") return null;

  const appt = await Appointment.findById(appointmentId);
  if (!appt) return null;
  if (session.amount_total !== toMinorUnit(appt.price)) {
    console.error(`[paiement] webhook : montant inattendu pour ${appointmentId} : ${session.amount_total}`);
    return null;
  }
  return markPaid(appointmentId, session);
};

/* -------------------------------- Annulation ------------------------------- */

// Appelée après l'annulation d'un rendez-vous payant. Renvoie { note } à ajouter au message système.
// Règle : remboursement automatique et intégral si le MÉDECIN annule, ou si le PATIENT annule au moins 24 h avant.
const handleCancellation = async (appt, cancelledBy) => {
  if (appt.paymentStatus === "unpaid") {
    // La page de paiement ouverte ne doit plus pouvoir être payée
    if (appt.stripeSessionId) {
      try {
        await getStripe().checkout.sessions.expire(appt.stripeSessionId);
      } catch {
        /* déjà expirée ou terminée : sans conséquence (un paiement tardif est remboursé par markPaid) */
      }
    }
    return { note: "" };
  }
  if (appt.paymentStatus !== "paid") return { note: "" };

  const early = new Date(appt.startsAt).getTime() - Date.now() >= REFUND_BEFORE_MS;
  if (cancelledBy !== "medecin" && !early) {
    return { note: "Annulation à moins de 24 h : la consultation n'est pas remboursable." };
  }

  const result = await refund(appt, `annulation par ${cancelledBy}`);
  if (result === "refunded") return { note: `Paiement de ${dtLabel(appt.price)} remboursé.` };
  if (result === "refund_failed") return { note: "Le remboursement sera traité manuellement par l'équipe." };
  return { note: "" };
};

module.exports = { startCheckout, confirm, handleEvent, handleCancellation, markPaid, setStripeClient, toMinorUnit };
