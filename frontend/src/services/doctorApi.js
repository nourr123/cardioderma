const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";

const headers = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

export const doctorApi = {
  // Tarif de consultation : { tarifDT, isDefault }
  async getSettings() {
    const res = await fetch(`${API_URL}/doctor/settings`, { headers: headers() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Impossible de charger votre tarif");
    return { tarifDT: data.tarifDT, isDefault: data.isDefault };
  },

  async saveTarif(tarifDT) {
    const res = await fetch(`${API_URL}/doctor/settings`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ tarifDT }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Tarif non enregistré");
    return { tarifDT: data.tarifDT, isDefault: data.isDefault };
  },

  // { stats, toTreat, upcoming, patients }
  async dashboard() {
    const res = await fetch(`${API_URL}/doctor/dashboard`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Impossible de charger votre espace");
    const { stats, toTreat, upcoming, patients } = data;
    return { stats, toTreat, upcoming, patients };
  },
};
