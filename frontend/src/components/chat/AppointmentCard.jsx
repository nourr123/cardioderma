import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Check, Clock, CreditCard, Loader2, Video, X } from "lucide-react";
import { appointmentApi } from "../../services/appointmentApi";
import { APPOINTMENT_STATUS, fmtDateTime, personName } from "./format";

// Boutons disponibles selon le statut et le rôle de la personne connectée.
// Réutilisé dans la messagerie ET dans la page "Rendez-vous".
export function appointmentActions(appointment, role) {
  const { status, proposedBy, startsAt } = appointment;
  const actions = [];

  if (status === "propose") {
    if (proposedBy !== role) {
      actions.push({ action: "accept", label: "Accepter", icon: Check, primary: true });
      actions.push({ action: "decline", label: "Refuser", icon: X });
    } else {
      actions.push({ action: "cancel", label: "Annuler la proposition", icon: X });
    }
  } else if (status === "confirme") {
    if (role === "medecin" && new Date(startsAt) <= new Date()) {
      actions.push({ action: "complete", label: "Marquer comme terminée", icon: Check, primary: true });
    }
    actions.push({ action: "cancel", label: "Annuler le rendez-vous", icon: X });
  }
  return actions;
}

const OPENS_BEFORE_MS = 10 * 60 * 1000; // doit rester identique au serveur
const CLOSES_AFTER_MS = 30 * 60 * 1000;

// Consultation gratuite ou déjà réglée : la salle vidéo peut s'ouvrir
export const isSettled = (a) => !(a.price > 0) || a.paymentStatus === "paid";

// La salle vidéo est ouverte 10 min avant l'heure et jusqu'à 30 min après la fin prévue
export const canJoinCall = (a, now = Date.now()) =>
  a.status === "confirme" &&
  isSettled(a) &&
  now >= new Date(a.startsAt).getTime() - OPENS_BEFORE_MS &&
  now <= new Date(a.endsAt).getTime() + CLOSES_AFTER_MS;

const dt = (n) => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} DT`;

// État du paiement d'un rendez-vous (rien à afficher pour un rendez-vous refusé ou expiré non payé)
export function PaymentBadge({ appointment: a }) {
  let label = null;
  let tone = "bg-gray-100 text-gray-600";

  if (!(a.price > 0)) {
    label = "Gratuit";
    tone = "bg-brand-50 text-brand-700";
  } else if (a.paymentStatus === "paid") {
    label = a.status === "annule" ? `${dt(a.price)} · non remboursé` : `${dt(a.price)} · payé`;
    tone = a.status === "annule" ? "bg-gray-100 text-gray-600" : "bg-emerald-50 text-emerald-700";
  } else if (a.paymentStatus === "refunded") {
    label = `${dt(a.price)} · remboursé`;
    tone = "bg-brand-50 text-brand-700";
  } else if (a.paymentStatus === "refund_failed") {
    label = `${dt(a.price)} · remboursement en cours`;
    tone = "bg-amber-50 text-amber-700";
  } else if (a.status === "propose" || a.status === "confirme") {
    label = `${dt(a.price)} · à régler`;
    tone = "bg-amber-50 text-amber-700";
  }
  if (!label) return null;

  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>;
}

// Le patient est envoyé sur la page de paiement sécurisée de Stripe
export function PayButton({ appointment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pay = async () => {
    setBusy(true);
    setError("");
    try {
      window.location.href = await appointmentApi.pay(appointment.id);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" onClick={pay} disabled={busy} className="btn-primary !px-4 !py-2 !text-xs">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <CreditCard size={14} />}
        Payer {dt(appointment.price)}
      </button>
      {error && <span className="text-xs font-medium text-coral">{error}</span>}
    </span>
  );
}

export function JoinCallButton({ appointment, role }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15000); // le bouton s'active tout seul
    return () => clearInterval(t);
  }, []);

  if (appointment.status !== "confirme") return null;

  // Consultation payante non réglée : le patient paie, le médecin attend
  if (!isSettled(appointment)) {
    if (new Date(appointment.endsAt) < new Date()) return null;
    return role === "patient" ? (
      <PayButton appointment={appointment} />
    ) : (
      <span className="text-xs text-brand-900/50">En attente du paiement du patient.</span>
    );
  }

  if (!canJoinCall(appointment)) {
    return Date.now() < new Date(appointment.startsAt).getTime() ? (
      <span className="text-xs text-brand-900/50">La salle vidéo ouvre 10 min avant l'heure.</span>
    ) : null;
  }
  return (
    <Link to={`/visio/${appointment.id}`} className="btn-primary !px-4 !py-2 !text-xs">
      <Video size={14} /> Rejoindre la consultation
    </Link>
  );
}

export function AppointmentStatusBadge({ status }) {
  const [label, tone, dot] = APPOINTMENT_STATUS[status] ?? [status, "bg-gray-100 text-gray-600", "bg-gray-400"];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function AppointmentActions({ appointment, role, onAct, busy }) {
  const actions = appointmentActions(appointment, role);
  if (actions.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {actions.map(({ action, label, icon: Icon, primary }) => (
        <button
          key={action}
          type="button"
          disabled={Boolean(busy)}
          onClick={() => onAct(appointment.id, action)}
          className={`${primary ? "btn-primary" : "btn-ghost"} !px-4 !py-2 !text-xs`}
        >
          {busy === action ? <Loader2 size={14} className="animate-spin" /> : <Icon size={14} />}
          {label}
        </button>
      ))}
    </div>
  );
}

// Carte de rendez-vous dans la discussion (se met à jour en direct)
export default function AppointmentCard({ appointment, role, onAct, busy }) {
  if (!appointment) {
    return <div className="mx-auto h-24 w-full max-w-lg animate-pulse rounded-2xl bg-white/70" />;
  }

  const proposer =
    appointment.proposedBy === role
      ? "Proposé par vous"
      : `Proposé par ${personName(appointment.proposedBy === "medecin" ? appointment.medecin : appointment.patient, appointment.proposedBy)}`;

  return (
    <div className="mx-auto w-full max-w-lg overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm">
      <div className="flex items-start gap-3 px-4 py-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
          <CalendarDays size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wide text-brand-700">Rendez-vous · consultation en ligne</p>
          <p className="mt-0.5 font-heading text-base font-bold capitalize">{fmtDateTime(appointment.startsAt)}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-brand-900/55">
            <Clock size={12} /> {appointment.durationMin} min · {proposer}
          </p>
          <p className="mt-1.5">
            <PaymentBadge appointment={appointment} />
          </p>
          {appointment.note && (
            <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-900/70">{appointment.note}</p>
          )}
        </div>
        <AppointmentStatusBadge status={appointment.status} />
      </div>

      {(appointmentActions(appointment, role).length > 0 || appointment.status === "confirme") && (
        <div className="flex flex-wrap items-center gap-2 border-t border-brand-100 bg-brand-50/40 px-4 py-3">
          <JoinCallButton appointment={appointment} role={role} />
          <AppointmentActions appointment={appointment} role={role} onAct={onAct} busy={busy} />
        </div>
      )}
    </div>
  );
}
