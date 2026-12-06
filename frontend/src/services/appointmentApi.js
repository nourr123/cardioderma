const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";

async function request(path = "", options = {}) {
  const res = await fetch(`${API_URL}/appointments${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("token")}`,
      ...options.headers,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Une erreur est survenue");
  return data;
}

export const appointmentApi = {
  // { upcoming: [...], history: [...] }
  async listMine() {
    const { upcoming, history } = await request();
    return { upcoming, history };
  },

  // Ouvre la page de paiement Stripe : renvoie l'URL vers laquelle rediriger le patient
  async pay(id) {
    return (await request(`/${id}/pay`, { method: "POST" })).url;
  },

  // Au retour de Stripe : le serveur vérifie le paiement auprès de Stripe -> { appointment, pending }
  async confirmPayment(id, sessionId) {
    const data = await request(`/${id}/payment/confirm?session_id=${encodeURIComponent(sessionId)}`);
    return { appointment: data.appointment, pending: data.pending };
  },

  // action : "accept" | "decline" | "cancel" | "complete" -> { appointment, message }
  async act(id, action) {
    const data = await request(`/${id}`, { method: "PATCH", body: JSON.stringify({ action }) });
    return { appointment: data.appointment, message: data.message };
  },
};
