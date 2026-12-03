'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  FilePenLine,
  FileText,
  Mail,
  MapPin,
  Paperclip,
  PenTool,
  Plus,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { VersionPicker } from '@/components/version-picker';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import {
  attendanceLabel,
  boundaryAttachmentKindLabel,
  boundarySignatureClass,
  boundarySignatureLabel,
  boundaryStatusClass,
  boundaryStatusLabel,
  convocationChannelLabel,
  fmtDate,
  fmtDateTime,
  fullName,
  markerKindLabel,
  partyRoleLabel,
} from '@/lib/labels';
import type {
  Attendance,
  BoundaryInvitee,
  BoundarySurvey,
  ConvocationChannel,
  Dossier360,
  DossierLandLink,
  DossierPartyRow,
  Paged,
  UserPublic,
} from '@/lib/types';

type Dialog =
  | { kind: 'create' }
  | { kind: 'addInvitee'; s: BoundarySurvey }
  | { kind: 'convokeOne'; s: BoundarySurvey; inv: BoundaryInvitee }
  | { kind: 'convokeAll'; s: BoundarySurvey }
  | { kind: 'hold'; s: BoundarySurvey }
  | { kind: 'marker'; s: BoundarySurvey }
  | { kind: 'attachment'; s: BoundarySurvey }
  | { kind: 'minutes'; s: BoundarySurvey }
  | { kind: 'signParty'; s: BoundarySurvey; inv: BoundaryInvitee }
  | { kind: 'outcome'; s: BoundarySurvey }
  | { kind: 'reconvene'; s: BoundarySurvey }
  | { kind: 'cancel'; s: BoundarySurvey };

const partyFullName = (p: { name: string; firstName: string | null }) => (p.firstName ? `${p.firstName} ${p.name}` : p.name);

/**
 * Onglet Bornage contradictoire (CDC ARCHIVA v2.2 §30.4, EF-FO-11 à 13) :
 * préparation, convocations (délai de prévenance & registre courrier), séance terrain
 * (présences, bornes, pièces), procès-verbal figé par SHA-256, signatures géomètre et parties,
 * carence (nouvelle convocation) et contestation (passage en litige E22).
 */
export function DossierBoundary({ dossier }: { dossier: Dossier360 }) {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const list = useQuery({ queryKey: ['boundary', dossier.id], queryFn: () => api<BoundarySurvey[]>(`/dossiers/${dossier.id}/boundary-surveys`) });
  const manage = can('boundary.manage');
  const canSignSurveyor = can('boundary.sign');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['boundary', dossier.id] });
    qc.invalidateQueries({ queryKey: ['dossier', dossier.id] });
    qc.invalidateQueries({ queryKey: ['dossier', dossier.id, 'state'] });
    qc.invalidateQueries({ queryKey: ['mail'] });
  };
  const act = useMutation({
    mutationFn: (p: { path: string; method?: string; body?: unknown; ok: string }) =>
      api(p.path, { method: p.method ?? 'POST', json: p.body }).then(() => p.ok),
    onSuccess: (ok) => {
      toast.success(ok);
      refresh();
    },
    onError: (e) => toast.error(e),
  });
  const close = () => setDialog(null);
  const done = () => {
    setDialog(null);
    refresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {manage && (
          <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'create' })}>
            <Plus className="h-3.5 w-3.5" /> Nouvelle séance de bornage
          </button>
        )}
        <span className="text-xs text-slate-500">Convocations (prévenance) → Séance & bornes → PV & signatures → Clôture, carence ou litige (E22)</span>
      </div>

      {list.isLoading ? (
        <Card><Skeleton rows={4} /></Card>
      ) : !list.data?.length ? (
        <Card title="Bornage contradictoire">
          <Empty icon={Compass}>Aucune séance de bornage enregistrée pour ce dossier. Ajoutez d’abord les parties (propriétaires, riverains) puis ouvrez une séance.</Empty>
        </Card>
      ) : (
        <div className="space-y-5">
          {list.data.map((s) => (
            <SurveyCard
              key={s.id}
              s={s}
              dossier={dossier}
              manage={manage}
              canSignSurveyor={canSignSurveyor}
              busy={act.isPending}
              onAction={(p) => act.mutate(p)}
              onDialog={setDialog}
            />
          ))}
        </div>
      )}

      {dialog?.kind === 'create' && <CreateSurveyModal dossier={dossier} onClose={close} onDone={done} />}
      {dialog?.kind === 'addInvitee' && <AddInviteeModal s={dialog.s} dossierId={dossier.id} onClose={close} onDone={done} />}
      {dialog?.kind === 'convokeOne' && <ConvokeOneModal s={dialog.s} inv={dialog.inv} onClose={close} onDone={done} />}
      {dialog?.kind === 'convokeAll' && <ConvokeAllModal s={dialog.s} onClose={close} onDone={done} />}
      {dialog?.kind === 'hold' && <HoldSessionModal s={dialog.s} onClose={close} onDone={done} />}
      {dialog?.kind === 'marker' && <AddMarkerModal s={dialog.s} onClose={close} onDone={done} />}
      {dialog?.kind === 'attachment' && <AddAttachmentModal s={dialog.s} dossierId={dossier.id} onClose={close} onDone={done} />}
      {dialog?.kind === 'minutes' && <MinutesModal s={dialog.s} dossier={dossier} onClose={close} onDone={done} />}
      {dialog?.kind === 'signParty' && <SignPartyModal s={dialog.s} inv={dialog.inv} onClose={close} onDone={done} />}
      {dialog?.kind === 'outcome' && <OutcomeModal s={dialog.s} onClose={close} onDone={done} />}
      {dialog?.kind === 'reconvene' && <ReconveneModal s={dialog.s} onClose={close} onDone={done} />}
      {dialog?.kind === 'cancel' && <CancelModal s={dialog.s} onClose={close} onDone={done} />}
    </div>
  );
}

function SurveyCard({
  s,
  dossier,
  manage,
  canSignSurveyor,
  busy,
  onAction,
  onDialog,
}: {
  s: BoundarySurvey;
  dossier: Dossier360;
  manage: boolean;
  canSignSurveyor: boolean;
  busy: boolean;
  onAction: (p: { path: string; method?: string; body?: unknown; ok: string }) => void;
  onDialog: (d: Dialog) => void;
}) {
  const editableMeta = s.status === 'PREPARATION' || s.status === 'CONVOQUE';
  const canEditMarkers = s.status === 'PREPARATION' || s.status === 'CONVOQUE' || s.status === 'SEANCE_TENUE';
  const canEditMinutes = (s.status === 'SEANCE_TENUE' || s.status === 'PV_EN_SIGNATURE') && !s.surveyorSignedAt && s.invitees.every((i) => i.signature === 'EN_ATTENTE');
  const unconvokedCount = s.invitees.filter((i) => !i.convokedAt).length;

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-base">{s.number}</span>
          <span className="badge border-slate-200 bg-slate-50 text-slate-700">Séance n°{s.round}</span>
          <span className={clsx('badge', boundaryStatusClass[s.status])}>{boundaryStatusLabel[s.status]}</span>
          {s.noticeOk === true && <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800">Prévenance ≥ {s.noticeDays} j OK</span>}
          {s.noticeOk === false && <span className="badge border-amber-200 bg-amber-50 text-amber-800"><AlertTriangle className="h-3 w-3" /> Prévenance &lt; {s.noticeDays} j</span>}
        </span>
      }
      subtitle={
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {s.landObject && <span>Parcelle <span className="font-mono">{s.landObject.archivaId ?? s.landObject.reference}</span></span>}
          <span>Date prévue : <strong>{s.scheduledAt ? fmtDateTime(s.scheduledAt) : 'à fixer'}</strong></span>
          {s.place && <span>Lieu : {s.place}</span>}
          <span>Géomètre : <strong>{s.surveyor ? fullName(s.surveyor) : 'non désigné'}</strong></span>
          {s.heldAt && <span>Tenue le {fmtDateTime(s.heldAt)}</span>}
          {s.previous && <span>Suite de {s.previous.number} (séance {s.previous.round})</span>}
          {s.next && <span>Reconvoquée en {s.next.number} (séance {s.next.round})</span>}
        </span>
      }
      actions={
        <div className="flex flex-wrap gap-1.5">
          {(s.heldAt || s.minutes) && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => printBoundaryPv(s, dossier)}>
              <Printer className="h-3.5 w-3.5" /> Imprimer PV
            </button>
          )}
          {manage && s.status === 'PREPARATION' && (
            <button type="button" className="btn-primary btn-sm" onClick={() => onDialog({ kind: 'convokeAll', s })}>
              <Send className="h-3.5 w-3.5" /> Valider les convocations
            </button>
          )}
          {manage && (s.status === 'CONVOQUE' || s.status === 'SEANCE_TENUE') && (
            <button type="button" className={s.status === 'CONVOQUE' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => onDialog({ kind: 'hold', s })}>
              <ClipboardCheck className="h-3.5 w-3.5" /> {s.status === 'CONVOQUE' ? 'Enregistrer la séance' : 'Modifier présences'}
            </button>
          )}
          {manage && canEditMinutes && (
            <button type="button" className={s.status === 'SEANCE_TENUE' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => onDialog({ kind: 'minutes', s })}>
              <FilePenLine className="h-3.5 w-3.5" /> {s.minutes ? 'Modifier le PV' : 'Rédiger le PV'}
            </button>
          )}
          {canSignSurveyor && (s.status === 'SEANCE_TENUE' || s.status === 'PV_EN_SIGNATURE') && !!s.minutes && !s.surveyorSignedAt && (
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              onClick={() => onAction({ path: `/boundary-surveys/${s.id}/sign-surveyor`, ok: 'Procès-verbal signé par le géomètre-expert' })}
            >
              <PenTool className="h-3.5 w-3.5" /> Signer (Géomètre-Expert)
            </button>
          )}
          {manage && s.status === 'PV_EN_SIGNATURE' && (
            <button type="button" className="btn-primary btn-sm" onClick={() => onDialog({ kind: 'outcome', s })}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Constater l’issue du PV
            </button>
          )}
          {manage && (s.status === 'CARENCE' || s.status === 'CONTESTE') && !s.next && (
            <button type="button" className="btn-primary btn-sm" onClick={() => onDialog({ kind: 'reconvene', s })}>
              <RefreshCw className="h-3.5 w-3.5" /> Nouvelle convocation (n°{s.round + 1})
            </button>
          )}
          {manage && s.status === 'PV_SIGNE' && (
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              onClick={() => onAction({ path: `/boundary-surveys/${s.id}/close`, ok: `Bornage ${s.number} clos` })}
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Clore le bornage
            </button>
          )}
          {manage && s.status !== 'CLOS' && s.status !== 'ANNULE' && (
            <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => onDialog({ kind: 'cancel', s })}>
              <XCircle className="h-3.5 w-3.5" /> Annuler
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        {s.status === 'CONTESTE' && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-900">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Opposition enregistrée :</strong> le dossier est basculé en état <strong>E22 Opposition / litige</strong>.
              {s.outcomeNote && <div className="mt-0.5 text-xs text-red-800">{s.outcomeNote}</div>}
            </div>
          </div>
        )}
        {s.status === 'CARENCE' && (
          <div className="flex items-start gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-sm text-orange-900">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Procès-verbal de carence :</strong> au moins une partie convoquée était absente.
              {!s.next && ' Ouvrez une nouvelle convocation (séance suivante) pour poursuivre.'}
              {s.outcomeNote && <div className="mt-0.5 text-xs text-orange-800">{s.outcomeNote}</div>}
            </div>
          </div>
        )}
        {s.cancelReason && <p className="text-xs text-slate-500">Annulée le {fmtDateTime(s.cancelledAt)} — motif : {s.cancelReason}</p>}

        {/* 1. Parties convoquées, présences & signatures */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-600 uppercase">
              <Users className="h-3.5 w-3.5" /> Parties convoquées ({s.invitees.length})
              {editableMeta && unconvokedCount > 0 && <span className="font-normal text-amber-700 normal-case">· {unconvokedCount} à convoquer</span>}
            </h4>
            {manage && editableMeta && (
              <button type="button" className="btn-ghost btn-xs" onClick={() => onDialog({ kind: 'addInvitee', s })}>
                <UserPlus className="h-3.5 w-3.5" /> Ajouter une partie
              </button>
            )}
          </div>
          {!s.invitees.length ? (
            <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">Aucune partie rattachée à cette séance.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2">Partie & qualité</th>
                    <th className="px-3 py-2">Convocation (EF-FO-11)</th>
                    <th className="px-3 py-2">Présence</th>
                    <th className="px-3 py-2">Signature PV (EF-FO-12/13)</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {s.invitees.map((inv) => {
                    const p = inv.dossierParty.party;
                    const present = inv.attendance === 'PRESENT' || inv.attendance === 'REPRESENTE';
                    return (
                      <tr key={inv.id} className="align-top">
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900">{partyFullName(p)}</div>
                          <div className="text-[11px] text-slate-500">
                            {partyRoleLabel[inv.dossierParty.role]}
                            {p.phone ? ` · ${p.phone}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          {inv.convokedAt ? (
                            <div>
                              <span className="font-medium text-slate-800">{inv.convocationChannel ? convocationChannelLabel[inv.convocationChannel] : '—'}</span>
                              <div className="text-[11px] text-slate-500">le {fmtDate(inv.convokedAt)}{inv.convocationProof ? ` · ${inv.convocationProof}` : ''}</div>
                              {inv.mailItem && <div className="font-mono text-[11px] text-sky-700">Courrier {inv.mailItem.number}</div>}
                            </div>
                          ) : (
                            <span className="text-amber-700">Non convoquée</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {inv.attendance ? (
                            <div>
                              <span className={clsx('badge', inv.attendance === 'ABSENT' ? 'border-orange-200 bg-orange-50 text-orange-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
                                {attendanceLabel[inv.attendance]}
                              </span>
                              {inv.representativeName && <div className="mt-0.5 text-[11px] text-slate-600">par {inv.representativeName}</div>}
                              {inv.identityChecked && <div className="mt-0.5 text-[11px] text-emerald-700">Identité vérifiée</div>}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {inv.attendance === 'ABSENT' ? (
                            <span className="text-slate-400">Mentionné absent au PV</span>
                          ) : (
                            <div>
                              <span className={clsx('badge', boundarySignatureClass[inv.signature])}>{boundarySignatureLabel[inv.signature]}</span>
                              {inv.signMethod && <span className="ml-1 text-[11px] text-slate-500">({inv.signMethod})</span>}
                              {inv.signedAt && <div className="mt-0.5 text-[11px] text-slate-500">{fmtDateTime(inv.signedAt)}</div>}
                              {inv.refusalReason && <div className="mt-0.5 text-[11px] text-red-700 italic">« {inv.refusalReason} »</div>}
                              {inv.otpActive && inv.signature === 'EN_ATTENTE' && (
                                <div className="mt-0.5 text-[11px] text-sky-700">OTP actif ({inv.maskedPhone})</div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="flex flex-wrap justify-end gap-1">
                            {manage && editableMeta && (
                              <button type="button" className="btn-secondary btn-xs" onClick={() => onDialog({ kind: 'convokeOne', s, inv })}>
                                <Mail className="h-3 w-3" /> {inv.convokedAt ? 'MAJ' : 'Convoquer'}
                              </button>
                            )}
                            {manage && s.status === 'PREPARATION' && (
                              <button
                                type="button"
                                className="btn-ghost btn-xs text-red-700"
                                disabled={busy}
                                onClick={() => onAction({ path: `/boundary-surveys/${s.id}/invitees/${inv.id}`, method: 'DELETE', ok: 'Partie retirée' })}
                                title="Retirer de la séance"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                            {manage && s.status === 'PV_EN_SIGNATURE' && present && inv.signature === 'EN_ATTENTE' && (
                              <>
                                {s.smsConfigured && p.phone && (
                                  <button
                                    type="button"
                                    className="btn-ghost btn-xs"
                                    disabled={busy}
                                    onClick={() => onAction({ path: `/boundary-surveys/${s.id}/invitees/${inv.id}/otp`, ok: `Code OTP envoyé à ${inv.maskedPhone}` })}
                                  >
                                    Envoyer OTP
                                  </button>
                                )}
                                <button type="button" className="btn-primary btn-xs" onClick={() => onDialog({ kind: 'signParty', s, inv })}>
                                  <PenTool className="h-3 w-3" /> Signer / statuer
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 2. Procès-verbal */}
        {s.minutes && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                <FileText className="h-3.5 w-3.5" /> Procès-verbal de bornage
              </span>
              <span className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                {s.minutesSha256 && <span className="font-mono" title={s.minutesSha256}>SHA-256 : {s.minutesSha256.slice(0, 16)}…</span>}
                {s.surveyorSignedAt ? (
                  <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800">Signé par {fullName(s.surveyor)} le {fmtDateTime(s.surveyorSignedAt)}</span>
                ) : (
                  <span className="badge border-amber-200 bg-amber-50 text-amber-800">Signature géomètre-expert en attente</span>
                )}
              </span>
            </div>
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700">{s.minutes}</pre>
          </div>
        )}

        {/* 3. Bornes & Pièces rattachées */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 uppercase">
                <MapPin className="h-3.5 w-3.5" /> Bornes ({s.markers.length})
              </h4>
              {manage && canEditMarkers && (
                <button type="button" className="btn-ghost btn-xs" onClick={() => onDialog({ kind: 'marker', s })}>
                  <Plus className="h-3 w-3" /> Borne
                </button>
              )}
            </div>
            {!s.markers.length ? (
              <p className="text-xs text-slate-400">Aucune borne enregistrée.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {s.markers.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1">
                    <span>
                      <strong className="font-mono text-slate-900">{m.label}</strong> · {markerKindLabel[m.kind] ?? m.kind}
                      {m.lat !== null && m.lng !== null && <span className="ml-1 font-mono text-[11px] text-slate-500">({m.lat.toFixed(5)}, {m.lng.toFixed(5)})</span>}
                      {m.notes && <span className="ml-1 text-slate-500">— {m.notes}</span>}
                    </span>
                    {manage && canEditMarkers && (
                      <button
                        type="button"
                        className="text-slate-400 hover:text-red-600"
                        disabled={busy}
                        onClick={() => onAction({ path: `/boundary-surveys/${s.id}/markers/${m.id}`, method: 'DELETE', ok: `Borne ${m.label} supprimée` })}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 uppercase">
                <Paperclip className="h-3.5 w-3.5" /> Pièces de la séance ({s.attachments.length})
              </h4>
              {manage && s.status !== 'CLOS' && s.status !== 'ANNULE' && (
                <button type="button" className="btn-ghost btn-xs" onClick={() => onDialog({ kind: 'attachment', s })}>
                  <Plus className="h-3 w-3" /> Rattacher
                </button>
              )}
            </div>
            {!s.attachments.length ? (
              <p className="text-xs text-slate-400">Aucune pièce GED rattachée (convocations, photos, feuille de présence, PV scanné…).</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {s.attachments.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-1.5 rounded bg-slate-50 px-2 py-1">
                    <span className="badge border-slate-200 bg-white text-[10px] text-slate-700">{boundaryAttachmentKindLabel[a.kind] ?? a.kind}</span>
                    <span className="font-medium text-slate-800">{a.documentVersion.document.title}</span>
                    <span className="text-slate-500">v{a.documentVersion.version}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ─── Modales ──────────────────────────────────────────────────────────────────────────────────────

function CreateSurveyModal({ dossier, onClose, onDone }: { dossier: Dossier360; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ landObjectId: '', scheduledAt: '', place: '', noticeDays: '8', surveyorId: '' });
  const [inviteAll, setInviteAll] = useState(true);
  const land = useQuery({ queryKey: ['land', dossier.id], queryFn: () => api<DossierLandLink[]>(`/dossiers/${dossier.id}/land-objects`) });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () =>
      api(`/dossiers/${dossier.id}/boundary-surveys`, {
        method: 'POST',
        json: {
          landObjectId: f.landObjectId || null,
          scheduledAt: f.scheduledAt ? new Date(f.scheduledAt).toISOString() : null,
          place: f.place || null,
          noticeDays: f.noticeDays ? Number(f.noticeDays) : null,
          surveyorId: f.surveyorId || null,
          inviteAllParties: inviteAll,
        },
      }),
    onSuccess: () => {
      toast.success('Séance de bornage créée');
      onDone();
    },
    onError: (e) => toast.error(e),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Nouvelle séance de bornage contradictoire"
      description="Prépare la convocation des parties (propriétaires, indivisaires, riverains) selon le délai de prévenance réglementaire."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>Annuler</button>
          <button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Créer la séance</button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Parcelle concernée">
          <select className="input" value={f.landObjectId} onChange={set('landObjectId')}>
            <option value="">— sélection optionnelle —</option>
            {land.data?.map((l) => <option key={l.landObject.id} value={l.landObject.id}>{l.landObject.archivaId ?? l.landObject.reference} ({l.role})</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date et heure prévues">
            <input type="datetime-local" className="input" value={f.scheduledAt} onChange={set('scheduledAt')} />
          </Field>
          <Field label="Délai de prévenance (jours)">
            <input type="number" min={1} max={90} className="input" value={f.noticeDays} onChange={set('noticeDays')} />
          </Field>
        </div>
        <Field label="Lieu de rendez-vous">
          <input className="input" placeholder="Sur site, carrefour / parcelle…" value={f.place} onChange={set('place')} />
        </Field>
        <Field label="Géomètre-Expert signataire">
          <select className="input" value={f.surveyorId} onChange={set('surveyorId')}>
            <option value="">— désigner plus tard —</option>
            {users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={inviteAll} onChange={(e) => setInviteAll(e.target.checked)} />
          Convoquer automatiquement toutes les parties actives du dossier
        </label>
      </div>
    </Modal>
  );
}

function AddInviteeModal({ s, dossierId, onClose, onDone }: { s: BoundarySurvey; dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [dossierPartyId, setId] = useState('');
  const parties = useQuery({ queryKey: ['dossier-parties', dossierId], queryFn: () => api<DossierPartyRow[]>(`/dossiers/${dossierId}/parties`) });
  const existing = new Set(s.invitees.map((i) => i.dossierPartyId));
  const available = (parties.data ?? []).filter((p) => !p.removedAt && !existing.has(p.id));
  const m = useMutation({
    mutationFn: () => api(`/boundary-surveys/${s.id}/invitees`, { method: 'POST', json: { dossierPartyId } }),
    onSuccess: () => { toast.success('Partie ajoutée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title="Ajouter une partie à convoquer" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!dossierPartyId || m.isPending} onClick={() => m.mutate()}>Ajouter</button></>}>
      {!available.length ? (
        <p className="text-sm text-slate-600">Toutes les parties du dossier sont déjà dans la séance. Ajoutez d’abord la partie dans l’onglet <strong>Parties</strong>.</p>
      ) : (
        <Field label="Partie du dossier" required>
          <select className="input" value={dossierPartyId} onChange={(e) => setId(e.target.value)}>
            <option value="">— choisir —</option>
            {available.map((p) => <option key={p.id} value={p.id}>{partyFullName(p.party)} ({partyRoleLabel[p.role]})</option>)}
          </select>
        </Field>
      )}
    </Modal>
  );
}

function ConvokeOneModal({ s, inv, onClose, onDone }: { s: BoundarySurvey; inv: BoundaryInvitee; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [channel, setChannel] = useState<ConvocationChannel>(inv.convocationChannel ?? 'RECOMMANDE');
  const [convokedAt, setAt] = useState(inv.convokedAt ? inv.convokedAt.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const [proof, setProof] = useState(inv.convocationProof ?? '');
  const [registerMail, setRegisterMail] = useState(!inv.mailItemId && channel !== 'SMS');
  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/invitees/${inv.id}/convoke`, {
        method: 'POST',
        json: { channel, convokedAt: convokedAt ? new Date(`${convokedAt}T09:00:00Z`).toISOString() : undefined, proof: proof || null, registerMail: channel !== 'SMS' && registerMail },
      }),
    onSuccess: () => { toast.success('Convocation enregistrée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Convoquer ${partyFullName(inv.dossierParty.party)}`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Annuler</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <Field label="Canal d’envoi" required>
          <select className="input" value={channel} onChange={(e) => setChannel(e.target.value as ConvocationChannel)}>
            {(Object.keys(convocationChannelLabel) as ConvocationChannel[]).map((c) => <option key={c} value={c}>{convocationChannelLabel[c]}</option>)}
          </select>
        </Field>
        <Field label="Date d’envoi / remise">
          <input type="date" className="input" value={convokedAt} onChange={(e) => setAt(e.target.value)} />
        </Field>
        <Field label="Preuve / référence (n° recommandé, décharge…)">
          <input className="input" value={proof} onChange={(e) => setProof(e.target.value)} placeholder="ex. AR-2026-0412" />
        </Field>
        {channel !== 'SMS' && !inv.mailItemId && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={registerMail} onChange={(e) => setRegisterMail(e.target.checked)} />
            Inscrire automatiquement au registre du courrier départ
          </label>
        )}
      </div>
    </Modal>
  );
}

function ConvokeAllModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [scheduledAt, setScheduled] = useState(s.scheduledAt ? s.scheduledAt.slice(0, 16) : '');
  const [place, setPlace] = useState(s.place ?? '');
  const [channel, setChannel] = useState<ConvocationChannel>('RECOMMANDE');
  const [forceNotice, setForce] = useState(false);
  const unconvoked = s.invitees.filter((i) => !i.convokedAt).length;
  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/convoke`, {
        method: 'POST',
        json: {
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
          place: place || null,
          ...(unconvoked > 0 ? { channel } : {}),
          forceNotice,
        },
      }),
    onSuccess: () => { toast.success('Parties convoquées'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Valider les convocations — ${s.number}`} description={`Délai de prévenance réglementaire : ${s.noticeDays} jours avant la séance.`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!scheduledAt || m.isPending} onClick={() => m.mutate()}>Confirmer les convocations</button></>}>
      <div className="space-y-4">
        <Field label="Date et heure de la séance" required>
          <input type="datetime-local" className="input" value={scheduledAt} onChange={(e) => setScheduled(e.target.value)} />
        </Field>
        <Field label="Lieu">
          <input className="input" value={place} onChange={(e) => setPlace(e.target.value)} />
        </Field>
        {unconvoked > 0 && (
          <Field label={`Canal pour les ${unconvoked} partie(s) non encore convoquée(s)`}>
            <select className="input" value={channel} onChange={(e) => setChannel(e.target.value as ConvocationChannel)}>
              {(Object.keys(convocationChannelLabel) as ConvocationChannel[]).map((c) => <option key={c} value={c}>{convocationChannelLabel[c]}</option>)}
            </select>
          </Field>
        )}
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={forceNotice} onChange={(e) => setForce(e.target.checked)} />
          Passer outre le contrôle du délai de prévenance (accord exprès des parties)
        </label>
      </div>
    </Modal>
  );
}

function HoldSessionModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [heldAt, setHeldAt] = useState((s.heldAt ?? new Date().toISOString()).slice(0, 16));
  const [notes, setNotes] = useState(s.sessionNotes ?? '');
  const [rows, setRows] = useState(() =>
    s.invitees.map((i) => ({
      inviteeId: i.id,
      name: partyFullName(i.dossierParty.party),
      role: partyRoleLabel[i.dossierParty.role],
      attendance: (i.attendance ?? 'PRESENT') as Attendance,
      representativeName: i.representativeName ?? '',
      identityChecked: i.identityChecked,
    })),
  );
  const patch = (idx: number, diff: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, i) => (i === idx ? { ...x, ...diff } : x)));
  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/hold`, {
        method: 'POST',
        json: {
          heldAt: heldAt ? new Date(heldAt).toISOString() : undefined,
          sessionNotes: notes || null,
          attendance: rows.map((r) => ({ inviteeId: r.inviteeId, attendance: r.attendance, representativeName: r.attendance === 'REPRESENTE' ? r.representativeName : null, identityChecked: r.identityChecked })),
        },
      }),
    onSuccess: () => { toast.success('Séance enregistrée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Feuille de présence — ${s.number}`} size="lg" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer la séance</button></>}>
      <div className="space-y-4">
        <Field label="Date et heure effectives de la séance">
          <input type="datetime-local" className="input" value={heldAt} onChange={(e) => setHeldAt(e.target.value)} />
        </Field>
        <div className="space-y-2">
          <div className="label">Présences et vérification d’identité</div>
          {rows.map((r, i) => (
            <div key={r.inviteeId} className="grid items-center gap-2 rounded-lg border border-slate-200 p-2.5 sm:grid-cols-[1.2fr_140px_1fr_auto]">
              <div className="text-xs"><div className="font-medium text-slate-900">{r.name}</div><div className="text-slate-500">{r.role}</div></div>
              <select className="input text-xs" value={r.attendance} onChange={(e) => patch(i, { attendance: e.target.value as Attendance })}>
                <option value="PRESENT">Présent</option>
                <option value="REPRESENTE">Représenté</option>
                <option value="ABSENT">Absent</option>
              </select>
              {r.attendance === 'REPRESENTE' ? (
                <input className="input text-xs" placeholder="Nom du mandataire…" value={r.representativeName} onChange={(e) => patch(i, { representativeName: e.target.value })} />
              ) : (
                <span className="text-xs text-slate-400">{r.attendance === 'ABSENT' ? 'Déclenchera un PV de carence' : 'En personne'}</span>
              )}
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <input type="checkbox" disabled={r.attendance === 'ABSENT'} checked={r.attendance !== 'ABSENT' && r.identityChecked} onChange={(e) => patch(i, { identityChecked: e.target.checked })} />
                Pièce vérifiée
              </label>
            </div>
          ))}
        </div>
        <Field label="Notes de terrain (constats, limites, remarques)">
          <textarea className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function AddMarkerModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ label: `B${s.markers.length + 1}`, kind: 'POSEE', lat: '', lng: '', notes: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/markers`, {
        method: 'POST',
        json: { label: f.label, kind: f.kind, lat: f.lat ? Number(f.lat) : null, lng: f.lng ? Number(f.lng) : null, notes: f.notes || null },
      }),
    onSuccess: () => { toast.success(`Borne ${f.label} enregistrée`); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title="Enregistrer une borne" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Annuler</button><button type="button" className="btn-primary" disabled={!f.label.trim() || m.isPending} onClick={() => m.mutate()}>Ajouter</button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Repère" required><input className="input font-mono" value={f.label} onChange={set('label')} /></Field>
          <Field label="Nature">
            <select className="input" value={f.kind} onChange={set('kind')}>
              {Object.entries(markerKindLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Latitude (WGS 84)"><input type="number" step="any" className="input" placeholder="5.35…" value={f.lat} onChange={set('lat')} /></Field>
          <Field label="Longitude (WGS 84)"><input type="number" step="any" className="input" placeholder="-3.98…" value={f.lng} onChange={set('lng')} /></Field>
        </div>
        <Field label="Observations"><input className="input" value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  );
}

function AddAttachmentModal({ s, dossierId, onClose, onDone }: { s: BoundarySurvey; dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState('PHOTO');
  const [ids, setIds] = useState<string[]>([]);
  const m = useMutation({
    mutationFn: () => api(`/boundary-surveys/${s.id}/attachments`, { method: 'POST', json: { documentVersionId: ids[0], kind } }),
    onSuccess: () => { toast.success('Pièce rattachée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title="Rattacher une pièce GED à la séance" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ids.length || m.isPending} onClick={() => m.mutate()}>Rattacher</button></>}>
      <div className="space-y-4">
        <Field label="Type de pièce">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(boundaryAttachmentKindLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <VersionPicker dossierId={dossierId} single value={ids} onChange={setIds} />
      </div>
    </Modal>
  );
}

function MinutesModal({ s, dossier, onClose, onDone }: { s: BoundarySurvey; dossier: Dossier360; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const draft = () => {
    const present = s.invitees.filter((i) => i.attendance === 'PRESENT' || i.attendance === 'REPRESENTE');
    const absent = s.invitees.filter((i) => i.attendance === 'ABSENT');
    return [
      `PROCÈS-VERBAL DE BORNAGE CONTRADICTOIRE — ${s.number} (Séance n°${s.round})`,
      `Dossier : ${dossier.reference} — ${dossier.title}`,
      s.landObject ? `Parcelle : ${s.landObject.archivaId ?? s.landObject.reference}${s.landObject.locality ? ` (${s.landObject.locality})` : ''}` : null,
      `Date de la séance : ${fmtDateTime(s.heldAt ?? s.scheduledAt)}`,
      s.place ? `Lieu : ${s.place}` : null,
      '',
      `Parties présentes ou représentées (${present.length}) :`,
      ...(present.length ? present.map((i) => ` - ${partyFullName(i.dossierParty.party)} (${partyRoleLabel[i.dossierParty.role]})${i.representativeName ? ` représenté(e) par ${i.representativeName}` : ''}`) : [' - Aucune']),
      '',
      `Parties absentes bien que régulièrement convoquées (${absent.length}) :`,
      ...(absent.length ? absent.map((i) => ` - ${partyFullName(i.dossierParty.party)} (${partyRoleLabel[i.dossierParty.role]})`) : [' - Aucune']),
      '',
      `Bornes relevées / posées (${s.markers.length}) :`,
      ...(s.markers.length ? s.markers.map((m) => ` - ${m.label} (${markerKindLabel[m.kind] ?? m.kind})${m.notes ? ` : ${m.notes}` : ''}`) : [' - Aucune borne listée']),
      '',
      'Constats et délimitation :',
      s.sessionNotes || 'Les limites contradictoires ont été reconnues et matérialisées sur le terrain en présence des parties.',
    ]
      .filter((l) => l !== null)
      .join('\n');
  };
  const [minutes, setMinutes] = useState(s.minutes ?? draft());
  const m = useMutation({
    mutationFn: () => api(`/boundary-surveys/${s.id}/minutes`, { method: 'PUT', json: { minutes, openForSignature: true } }),
    onSuccess: () => { toast.success('Procès-verbal enregistré et ouvert à la signature'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Procès-verbal — ${s.number}`} description="Une fois signé par le géomètre-expert ou une partie, le texte est figé et scellé par son empreinte SHA-256." size="lg" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={minutes.trim().length < 10 || m.isPending} onClick={() => m.mutate()}>Enregistrer et ouvrir aux signatures</button></>}>
      <div className="space-y-3">
        <div className="flex justify-end">
          <button type="button" className="btn-ghost btn-xs" onClick={() => setMinutes(draft())}>Pré-remplir depuis la séance</button>
        </div>
        <textarea className="input font-mono text-xs leading-relaxed" rows={14} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </div>
    </Modal>
  );
}

function SignPartyModal({ s, inv, onClose, onDone }: { s: BoundarySurvey; inv: BoundaryInvitee; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [decision, setDecision] = useState<'SIGNE' | 'REFUS' | 'CONTESTE'>('SIGNE');
  const [method, setMethod] = useState<'TABLETTE' | 'PAPIER' | 'OTP'>(inv.otpActive ? 'OTP' : 'TABLETTE');
  const [otpCode, setOtpCode] = useState('');
  const [reason, setReason] = useState('');
  const [signatureImage, setSigImage] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (ctx) { ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#0f172a'; }
  }, [decision, method]);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * e.currentTarget.width) / r.width, y: ((e.clientY - r.top) * e.currentTarget.height) / r.height };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const ctx = canvasRef.current?.getContext('2d');
    const p = pos(e);
    ctx?.beginPath();
    ctx?.moveTo(p.x, p.y);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    const p = pos(e);
    ctx?.lineTo(p.x, p.y);
    ctx?.stroke();
  };
  const onUp = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (canvasRef.current) setSigImage(canvasRef.current.toDataURL('image/png'));
  };
  const clearCanvas = () => {
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setSigImage(null);
  };

  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/invitees/${inv.id}/sign`, {
        method: 'POST',
        json: decision === 'SIGNE'
          ? { decision, method, otpCode: method === 'OTP' ? otpCode : null, signatureImage: method === 'TABLETTE' ? signatureImage : null }
          : { decision, reason },
      }),
    onSuccess: () => { toast.success('Décision enregistrée'); onDone(); },
    onError: (e) => toast.error(e),
  });

  const canSubmit = decision === 'SIGNE' ? (method !== 'OTP' || otpCode.trim().length >= 4) : reason.trim().length > 0;

  return (
    <Modal open onClose={onClose} title={`Position de ${partyFullName(inv.dossierParty.party)}`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Annuler</button><button type="button" className={decision === 'CONTESTE' ? 'btn-danger' : 'btn-primary'} disabled={!canSubmit || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {(['SIGNE', 'REFUS', 'CONTESTE'] as const).map((d) => (
            <button key={d} type="button" onClick={() => setDecision(d)} className={clsx('rounded-lg border px-3 py-2 text-xs font-medium', decision === d ? (d === 'CONTESTE' ? 'border-red-500 bg-red-50 text-red-900' : d === 'REFUS' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-brand-600 bg-brand-50 text-brand-900') : 'border-slate-200 text-slate-700')}>
              {boundarySignatureLabel[d]}
            </button>
          ))}
        </div>

        {decision === 'SIGNE' ? (
          <>
            <Field label="Mode de signature">
              <select className="input" value={method} onChange={(e) => setMethod(e.target.value as 'TABLETTE' | 'PAPIER' | 'OTP')}>
                <option value="TABLETTE">Signature manuscrite sur tablette / écran</option>
                <option value="PAPIER">Signature sur PV papier (scanné en GED)</option>
                <option value="OTP" disabled={!s.smsConfigured && !inv.otpActive}>Code SMS à usage unique (OTP){!s.smsConfigured ? ' — passerelle SMS non configurée' : ''}</option>
              </select>
            </Field>
            {method === 'TABLETTE' && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-slate-600">
                  <span>Signature manuscrite</span>
                  <button type="button" className="link text-xs" onClick={clearCanvas}>Effacer</button>
                </div>
                <canvas ref={canvasRef} width={440} height={140} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} className="w-full touch-none rounded-lg border border-slate-300 bg-white" />
              </div>
            )}
            {method === 'OTP' && (
              <Field label={`Code OTP à 6 chiffres (${inv.maskedPhone ?? 'SMS'})`} required>
                <input className="input font-mono text-center text-lg tracking-[0.3em]" maxLength={6} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="000000" />
              </Field>
            )}
          </>
        ) : (
          <Field label={decision === 'CONTESTE' ? 'Motif de l’opposition / contestation (ouvrira l’état E22 Litige)' : 'Motif du refus de signer (mentionné au PV)'} required>
            <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          </Field>
        )}
      </div>
    </Modal>
  );
}

function OutcomeModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const p = s.outcomePreview;
  const m = useMutation({
    mutationFn: () => api(`/boundary-surveys/${s.id}/outcome`, { method: 'POST', json: { note: note || null } }),
    onSuccess: () => { toast.success('Issue du PV constatée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Constater l’issue du PV — ${s.number}`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className={p?.ok && p.status === 'CONTESTE' ? 'btn-danger' : 'btn-primary'} disabled={!p?.ok || m.isPending} onClick={() => m.mutate()}>Valider l’issue</button></>}>
      <div className="space-y-3 text-sm">
        {!p ? null : !p.ok ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            {p.error === 'SURVEYOR_SIGNATURE_REQUIRED' ? 'Le géomètre-expert doit d’abord signer le procès-verbal.' : `En attente de la décision de : ${p.pending.join(', ')}.`}
          </div>
        ) : (
          <div className={clsx('rounded-lg border p-3', p.status === 'CONTESTE' ? 'border-red-200 bg-red-50 text-red-900' : p.status === 'CARENCE' ? 'border-orange-200 bg-orange-50 text-orange-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900')}>
            <div className="font-semibold">Issue calculée : {boundaryStatusLabel[p.status]}</div>
            {p.contested.length > 0 && <div className="mt-1 text-xs">Contestations ({p.contested.join(', ')}) — le dossier passera automatiquement en <strong>E22 Opposition / litige</strong>.</div>}
            {p.absent.length > 0 && <div className="mt-1 text-xs">Absents : {p.absent.join(', ')}.</div>}
            {p.refused.length > 0 && <div className="mt-1 text-xs">Refus de signer (mentionnés au PV) : {p.refused.join(', ')}.</div>}
          </div>
        )}
        <Field label="Note de conclusion (optionnelle)">
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function ReconveneModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [scheduledAt, setScheduled] = useState('');
  const [place, setPlace] = useState(s.place ?? '');
  const [noticeDays, setNotice] = useState(String(s.noticeDays));
  const m = useMutation({
    mutationFn: () =>
      api(`/boundary-surveys/${s.id}/reconvene`, {
        method: 'POST',
        json: { scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null, place: place || null, noticeDays: Number(noticeDays) || s.noticeDays },
      }),
    onSuccess: () => { toast.success(`Séance n°${s.round + 1} ouverte`); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Ouvrir la séance n°${s.round + 1}`} description={`Reprend les ${s.invitees.length} parties de ${s.number} pour une nouvelle convocation.`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Annuler</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Ouvrir la séance</button></>}>
      <div className="space-y-3">
        <Field label="Nouvelle date prévue"><input type="datetime-local" className="input" value={scheduledAt} onChange={(e) => setScheduled(e.target.value)} /></Field>
        <Field label="Lieu"><input className="input" value={place} onChange={(e) => setPlace(e.target.value)} /></Field>
        <Field label="Délai de prévenance (jours)"><input type="number" min={1} max={90} className="input" value={noticeDays} onChange={(e) => setNotice(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function CancelModal({ s, onClose, onDone }: { s: BoundarySurvey; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/boundary-surveys/${s.id}/cancel`, { method: 'POST', json: { reason } }),
    onSuccess: () => { toast.success('Séance annulée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`Annuler ${s.number}`} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Confirmer l’annulation</button></>}>
      <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function esc(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function printBoundaryPv(s: BoundarySurvey, dossier: Dossier360) {
  const w = window.open('', '_blank', 'width=860,height=920');
  if (!w) return;
  const rows = s.invitees
    .map(
      (i) =>
        `<tr><td>${esc(partyFullName(i.dossierParty.party))}<br/><small>${esc(partyRoleLabel[i.dossierParty.role])}</small></td><td>${esc(i.attendance ? attendanceLabel[i.attendance] : '—')}${i.representativeName ? `<br/><small>par ${esc(i.representativeName)}</small>` : ''}</td><td>${esc(boundarySignatureLabel[i.signature])}${i.signMethod ? ` (${esc(i.signMethod)})` : ''}${i.signedAt ? `<br/><small>${esc(fmtDateTime(i.signedAt))}</small>` : ''}${i.refusalReason ? `<br/><small>« ${esc(i.refusalReason)} »</small>` : ''}</td><td>${i.signatureImage ? `<img src="${i.signatureImage}" style="max-height:46px;max-width:140px"/>` : ''}</td></tr>`,
    )
    .join('');
  w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"/><title>PV Bornage ${esc(s.number)}</title><style>body{font-family:system-ui,sans-serif;padding:28px;color:#0f172a;font-size:13px}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f8fafc;font-size:11px;text-transform:uppercase}pre{white-space:pre-wrap;font-family:inherit;background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:6px}.meta{color:#475569;font-size:12px;margin-bottom:14px}.hash{font-family:monospace;font-size:11px;color:#64748b}</style></head><body><h1>Procès-verbal de bornage contradictoire — ${esc(s.number)} (Séance n°${s.round})</h1><div class="meta">Dossier ${esc(dossier.reference)} · ${esc(dossier.title)} · Statut : <strong>${esc(boundaryStatusLabel[s.status])}</strong>${s.heldAt ? ` · Tenue le ${esc(fmtDateTime(s.heldAt))}` : ''}${s.place ? ` · Lieu : ${esc(s.place)}` : ''}</div>${s.minutes ? `<pre>${esc(s.minutes)}</pre>` : ''}${s.minutesSha256 ? `<p class="hash">Empreinte SHA-256 du PV : ${esc(s.minutesSha256)}</p>` : ''}<h3>Feuille de présence et signatures</h3><table><thead><tr><th>Partie</th><th>Présence</th><th>Décision</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table><p><strong>Géomètre-Expert :</strong> ${esc(s.surveyor ? fullName(s.surveyor) : '—')}${s.surveyorSignedAt ? ` — signé le ${esc(fmtDateTime(s.surveyorSignedAt))}` : ' — non signé'}</p><script>window.print()</script></body></html>`);
  w.document.close();
}
