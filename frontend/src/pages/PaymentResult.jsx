import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, Check, Loader2, MessageSquare, TriangleAlert } from "lucide-react";
import Navbar from "../components/Navbar";
import { fmtDateTime } from "../components/chat/format";
import { appointmentApi } from "../services/appointmentApi";

const MAX_TRIES = 6; // Stripe peut mettre quelques secondes à confirmer
const WAIT_MS = 2000;

// Page de retour après Stripe : le serveur vérifie le paiement auprès de Stripe
export default function PaymentResult() {
  const [params] = useSearchParams();
  const sessionId = params.get("session_id");
  const appointmentId = params.get("rdv");

  const [state, setState] = useState("checking"); // checking | paid | pending | error
  const [appointment, setAppointment] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!sessionId || !appointmentId) {
      setError("Lien de paiement incomplet.");
      setState("error");
      return;
    }

    let cancelled = false;
    (async () => {
      for (let i = 0; i < MAX_TRIES; i++) {
        try {
          const res = await appointmentApi.confirmPayment(appointmentId, sessionId);
          if (cancelled) return;
          setAppointment(res.appointment);
          if (!res.pending) return setState("paid");
        } catch (e) {
          if (cancelled) return;
          setError(e.message);
          return setState("error");
        }
        await new Promise((r) => setTimeout(r, WAIT_MS));
      }
      if (!cancelled) setState("pending");
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionId, appointmentId]);

  return (
    <div className="min-h-screen bg-brand-50/60">
      <Navbar />
      <main className="mx-auto flex max-w-lg flex-col items-center px-4 py-16 text-center">
        {state === "checking" && (
          <>
            <Loader2 className="animate-spin text-brand-600" size={34} />
            <h1 className="mt-5 font-heading text-2xl font-extrabold">Vérification du paiement…</h1>
            <p className="mt-2 text-sm text-brand-900/60">Ne fermez pas cette page, cela ne prend que quelques secondes.</p>
          </>
        )}

        {state === "paid" && (
          <>
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <Check size={30} />
            </span>
            <h1 className="mt-5 font-heading text-2xl font-extrabold">Paiement reçu</h1>
            {appointment && (
              <p className="mt-2 text-sm text-brand-900/65">
                Votre consultation du <b className="capitalize">{fmtDateTime(appointment.startsAt)}</b> est réglée. La salle
                vidéo s'ouvre 10 minutes avant l'heure.
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Link to="/rendez-vous" className="btn-primary">
                <CalendarDays size={16} /> Mes rendez-vous
              </Link>
              {appointment && (
                <Link to={`/messages/${appointment.conversation}`} className="btn-ghost">
                  <MessageSquare size={16} /> Conversation
                </Link>
              )}
            </div>
          </>
        )}

        {state === "pending" && (
          <>
            <Loader2 className="text-amber-600" size={34} />
            <h1 className="mt-5 font-heading text-2xl font-extrabold">Paiement en cours de traitement</h1>
            <p className="mt-2 text-sm text-brand-900/65">
              Stripe n'a pas encore confirmé le paiement. Si vous avez été débité, la page « Rendez-vous » se mettra à jour
              dans quelques instants ; sinon, vous pouvez réessayer le paiement.
            </p>
            <Link to="/rendez-vous" className="btn-primary mt-6">
              Mes rendez-vous
            </Link>
          </>
        )}

        {state === "error" && (
          <>
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-coral-soft text-coral">
              <TriangleAlert size={28} />
            </span>
            <h1 className="mt-5 font-heading text-2xl font-extrabold">Paiement non confirmé</h1>
            <p className="mt-2 text-sm text-brand-900/65">{error}</p>
            <Link to="/rendez-vous" className="btn-primary mt-6">
              Mes rendez-vous
            </Link>
          </>
        )}
      </main>
    </div>
  );
}
