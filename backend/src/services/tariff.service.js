const DoctorSettings = require("../models/doctorSettings");
const ApiError = require("../utils/ApiError");

const MAX_TARIF = 1000;

// Tarif par défaut tant que le médecin n'a rien défini : DEFAULT_CONSULTATION_DT (.env), sinon 30 DT
const defaultTarif = () => {
  const n = Number(process.env.DEFAULT_CONSULTATION_DT);
  return Number.isFinite(n) && n >= 0 && n <= MAX_TARIF ? n : 30;
};

const getTarif = async (medecinId) => {
  const s = await DoctorSettings.findOne({ medecin: medecinId });
  return s && typeof s.tarifDT === "number" ? s.tarifDT : defaultTarif();
};

const getSettings = async (user) => {
  if (user.role !== "medecin") throw new ApiError(403, "Réservé aux médecins");
  const s = await DoctorSettings.findOne({ medecin: user._id });
  const isSet = Boolean(s && typeof s.tarifDT === "number");
  return { tarifDT: isSet ? s.tarifDT : defaultTarif(), isDefault: !isSet };
};

const setTarif = async (user, value) => {
  if (user.role !== "medecin") throw new ApiError(403, "Réservé aux médecins");

  const n = typeof value === "string" && value.trim() !== "" ? Number(value.replace(",", ".")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_TARIF) {
    throw new ApiError(400, `Tarif invalide (entre 0 et ${MAX_TARIF} DT, 0 = consultation gratuite)`);
  }
  const tarifDT = Math.round(n * 100) / 100;

  const existing = await DoctorSettings.findOne({ medecin: user._id });
  if (existing) {
    await DoctorSettings.updateOne({ _id: existing._id }, { $set: { tarifDT } });
  } else {
    try {
      await DoctorSettings.create({ medecin: user._id, tarifDT });
    } catch (err) {
      if (err.code !== 11000) throw err; // créé entre-temps par une autre requête
      await DoctorSettings.updateOne({ medecin: user._id }, { $set: { tarifDT } });
    }
  }
  return { tarifDT, isDefault: false };
};

module.exports = { getTarif, getSettings, setTarif, defaultTarif };
