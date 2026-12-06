const mongoose = require("mongoose");

const appointmentSchema = new mongoose.Schema(
  {
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", required: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    medecin: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

    // Qui a fait la proposition : l'AUTRE personne doit répondre
    proposedBy: { type: String, enum: ["patient", "medecin"], required: true },

    startsAt: { type: Date, required: true },
    durationMin: { type: Number, required: true },
    endsAt: { type: Date, required: true }, // startsAt + durationMin (sert aux contrôles de chevauchement)
    note: { type: String, trim: true, maxlength: 300 },

    // propose -> confirme | refuse | annule ;  confirme -> annule | termine
    status: {
      type: String,
      enum: ["propose", "confirme", "refuse", "annule", "termine"],
      default: "propose",
    },
    respondedAt: { type: Date },
    cancelledBy: { type: String, enum: ["patient", "medecin"] },

    // Paiement de la consultation. price = tarif du médecin au moment de la proposition (en DT, 0 = gratuit).
    // Les anciens rendez-vous (sans prix) sont considérés comme gratuits.
    price: { type: Number, default: 0, min: 0 },
    paymentStatus: {
      type: String,
      enum: ["none", "unpaid", "paid", "refunded", "refund_failed"],
      default: "none",
    },
    stripeSessionId: { type: String, default: "" },
    stripePaymentIntentId: { type: String, default: "" },
    paidAt: { type: Date },
    refundedAt: { type: Date },
  },
  { timestamps: true }
);

appointmentSchema.index({ medecin: 1, startsAt: 1 });
appointmentSchema.index({ patient: 1, startsAt: 1 });
appointmentSchema.index({ conversation: 1, startsAt: 1 });

module.exports = mongoose.model("Appointment", appointmentSchema);
