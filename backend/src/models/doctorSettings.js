const mongoose = require("mongoose");

// Réglages propres à un médecin (séparés du modèle User pour ne pas le modifier)
const doctorSettingsSchema = new mongoose.Schema(
  {
    medecin: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    tarifDT: { type: Number, required: true, min: 0, max: 1000 }, // tarif d'une consultation en dinars (0 = gratuit)
  },
  { timestamps: true }
);

module.exports = mongoose.models.DoctorSettings || mongoose.model("DoctorSettings", doctorSettingsSchema);
