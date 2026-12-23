'use client'
// The weekly check-in: what you really burn, why the number is what it is, and new targets to
// accept, edit or skip. Nothing changes until you say so.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { LineChart } from '@/components/LineChart'
import { Empty, ErrorBox, Header, NumberInput, Row, Section, Segmented, SelectRow, Sheet, Skeleton, Switch, toast, errorText } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { addDays, localISO } from '@/lib/client/format'
import type { User } from '@/lib/client/types'
import { intlLocale } from '@/i18n/locales'
import type { MessageKey } from '@/i18n'
import type { LiftTrend } from '@/lib/training'

interface Macro {
  energy?: number
  protein?: number
  carbohydrate?: number
  fat?: number
}
interface CheckInRow {
  id: string
  date: string
  tdee: number
  status: 'accepted' | 'edited' | 'skipped'
  applied: Macro | null
  previous: Macro
}
export interface CheckInState {
  today: string
  ready: boolean
  due: boolean
  paused: boolean
  training?: { sessions: number; kcal: number; trends: LiftTrend[]; verdict: 'slipping' | 'holding' | 'climbing' | null } | null
  estimate: { tdee: number; prior: number; confidence: number; basis: { days: number; completeDays: number; weighIns: number; meanIntake: number | null; trendChangeKg: number | null; observed?: number } | null; points: { date: string; tdee: number; trendKg: number | null }[] }
  trendKg: number | null
  pace: { kgPerWeek: number; reached: boolean; pctPerWeek?: number; taper?: number; fullKgPerWeek?: number }
  current: Macro
  proposal: (Macro & { raw: number; steady: boolean; energy: number; protein: number; carbohydrate: number; fat: number }) | null
  missing: { completeDays: number; weighIns: number } | null
  last: CheckInRow | null
  history: CheckInRow[]
}

const PACES = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5]
const ms = (d: string) => Date.parse(d + 'T12:00:00Z')

export default function CheckInPage() {
  const { t, fmt, user, setUser } = useApp()
  const today = localISO()
  const r = useApi<CheckInState>(`/api/v1/checkin?date=${today}`)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Macro | null>(null)
  const s = r.data

  async function patchCheckIn(next: { kgPerWeek?: number; pctPerWeek?: number; paused?: boolean; taper?: boolean }) {
    try {
      const res = await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body: { settings: { checkIn: { ...user.settings.checkIn, ...next } } } })
      setUser(res.user)
      invalidate('/api/v1/checkin')
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function decide(action: 'accept' | 'edit' | 'skip', targets?: Macro) {
    setBusy(true)
    try {
      await api('/api/v1/checkin', { body: { action, date: today, ...(targets ? { targets } : {}) } })
      invalidate('/api/v1/checkin', '/api/v1/me/targets', '/api/v1/diary/', '/api/v1/analytics/')
      setEditing(null)
      toast(action === 'skip' ? t('checkin.skipped') : t('checkin.saved'))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }

  const kcal = (v: number | undefined) => (v === undefined ? '–' : `${fmt.energyNum(v)} ${fmt.energyUnit}`)
  const paceLabel = (kg: number) => (kg === 0 ? t('checkin.pace.hold') : t(kg < 0 ? 'checkin.pace.lose' : 'checkin.pace.gain', { kg: fmt.pace(Math.abs(kg)) }))
  // pace either in kg or in % of body weight a week; the % pace shrinks with the body
  const pctMode = user.settings.checkIn?.pctPerWeek !== undefined
  const bodyKg = s?.trendKg ?? null
  const pctLabel = (pct: number) => (pct === 0 ? t('checkin.pace.hold') : t(pct < 0 ? 'checkin.pace.losePct' : 'checkin.pace.gainPct', { pct: fmt.num(Math.abs(pct), 2) }))
  const nearest = (v: number) => PACES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))
  const paceNow = !s || s.pace.reached ? 0 : pctMode ? user.settings.checkIn!.pctPerWeek! : (user.settings.checkIn?.kgPerWeek ?? s.pace.fullKgPerWeek ?? s.pace.kgPerWeek)
  const setPace = (v: number) => void patchCheckIn(pctMode ? { pctPerWeek: v, kgPerWeek: undefined } : { kgPerWeek: v, pctPerWeek: undefined })
  const setPaceUnit = (unit: 'kg' | 'pct') => {
    if (!s || (unit === 'pct') === pctMode) return
    const kg = s.pace.kgPerWeek
    void patchCheckIn(unit === 'pct' ? { pctPerWeek: bodyKg ? nearest((kg / bodyKg) * 100) : -0.5, kgPerWeek: undefined } : { kgPerWeek: nearest(kg), pctPerWeek: undefined })
  }
  const confidence = s ? (s.estimate.confidence >= 0.75 ? t('checkin.conf.high') : s.estimate.confidence >= 0.4 ? t('checkin.conf.mid') : t('checkin.conf.low')) : ''

  return (
    <>
      <Header title={t('checkin.title')} back={{ label: t('tab.insights'), to: '/stats' }} />
      {r.error && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {!s && !r.error && <><Skeleton h={160} /><Skeleton h={120} /></>}

      {s && !s.ready && (
        <section className="card">
          <Empty icon="scale" title={t('checkin.notYet')}>
            {t('checkin.missing', { days: s.missing?.completeDays ?? 0, weighIns: s.missing?.weighIns ?? 0 })}
          </Empty>
          <p className="small muted mt-2">{t('checkin.how')}</p>
        </section>
      )}

      {s && s.ready && (
        <>
          <section className="card" aria-labelledby="exp-h">
            <h2 id="exp-h" className="h-ic"><Icon name="flame" />{t('checkin.expenditure')}</h2>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="ov-big num">{fmt.energyNum(s.estimate.tdee)}</span>
              <span className="muted">{fmt.energyUnit} {t('checkin.perDay')}</span>
            </div>
            <p className="small muted mt-1">{t('checkin.confidence', { level: confidence, prior: fmt.energyNum(s.estimate.prior) })}</p>
            <div className="mt-3">
              <LineChart
                points={s.estimate.points.map((p) => ({ t: ms(p.date), y: fmt.energyValue(p.tdee), d: p.date }))}
                h={130}
                unit={fmt.energyUnit}
                color="var(--orange)"
                formatValue={(v) => fmt.num(Math.round(v), 0)}
                formatDate={(d) => fmt.date(d, { day: 'numeric', month: 'short' })}
                monthName={(m) => new Intl.DateTimeFormat(intlLocale(user.locale), { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m, 15)))}
                empty={t('insights.noData')}
                label={t('checkin.expenditure')}
              />
            </div>
          </section>

          {s.estimate.basis && (
            <Section title={t('checkin.why')} footer={t('checkin.whyFoot')}>
              <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('checkin.ate')}</span><span className="lrow-s">{t('checkin.ateSub', { n: s.estimate.basis.completeDays, of: s.estimate.basis.days })}</span></span><span className="lrow-v num">{kcal(s.estimate.basis.meanIntake ?? undefined)}</span></div>
              <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('checkin.trend')}</span><span className="lrow-s">{t('checkin.trendSub', { n: s.estimate.basis.weighIns })}</span></span><span className="lrow-v num">{s.estimate.basis.trendChangeKg !== null ? `${s.estimate.basis.trendChangeKg > 0 ? '+' : ''}${fmt.weight(s.estimate.basis.trendChangeKg)}` : '–'}</span></div>
              {/* the window alone can say something quite different from the smoothed estimate (a new
                  account starts from the setup guess); saying so stops "ate 1,491, gained, burns 1,950" reading as a bug */}
              {s.estimate.basis.observed !== undefined && Math.abs(s.estimate.basis.observed - s.estimate.tdee) > 0.05 * s.estimate.tdee && (
                <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('checkin.alone')}</span><span className="lrow-s">{t('checkin.aloneSub', { from: kcal(s.estimate.prior) })}</span></span><span className="lrow-v num">{kcal(s.estimate.basis.observed)}</span></div>
              )}
              {s.training && s.training.sessions > 0 && (
                <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('checkin.training')}</span><span className="lrow-s">{t('checkin.trainingSub', { n: s.training.sessions, kcal: kcal(s.training.kcal) })}</span></span></div>
              )}
              <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('checkin.burn')}</span></span><span className="lrow-v num"><b>{kcal(s.estimate.tdee)}</b></span></div>
            </Section>
          )}

          {s.training && s.training.trends.length > 0 && (
            <StrengthCard training={s.training} pace={paceNow} onSlow={setPace} paceLabel={pctMode ? pctLabel : paceLabel} />
          )}

          <Section title={t('checkin.goal')} footer={s.pace.reached ? t('checkin.reached') : undefined}>
            <SelectRow
              icon="target"
              tint="var(--green)"
              title={t('checkin.pace')}
              value={paceNow}
              options={PACES.map((p) => ({ value: p, label: pctMode ? pctLabel(p) : paceLabel(p), subtitle: pctMode && p !== 0 && bodyKg ? t('checkin.pace.aboutKg', { kg: fmt.pace(Math.abs((p * bodyKg) / 100)) }) : undefined }))}
              onChange={setPace}
            />
            <div className="lrow !flex-wrap">
              <span className="lrow-m"><span className="lrow-t">{t('checkin.paceUnit')}</span><span className="lrow-s">{pctMode && bodyKg && paceNow !== 0 ? t('checkin.pace.pctNow', { kg: fmt.pace(Math.abs(s.pace.kgPerWeek)) }) : t('checkin.paceUnitSub')}</span></span>
              <div style={{ width: 190 }}>
                <Segmented value={pctMode ? 'pct' : 'kg'} onChange={setPaceUnit} label={t('checkin.paceUnit')} options={[{ value: 'kg', label: <span className="text-[0.8125rem]">{fmt.weightUnit}</span> }, { value: 'pct', label: <span className="text-[0.8125rem]">{t('checkin.paceUnitPct')}</span> }]} />
              </div>
            </div>
            {!!user.settings.targetWeightKg && paceNow !== 0 && (
              <div className="lrow">
                <span className="lrow-m">
                  <span className="lrow-t">{t('checkin.taper')}</span>
                  <span className="lrow-s">{s.pace.taper !== undefined ? t('checkin.taperNow', { kg: fmt.pace(Math.abs(s.pace.kgPerWeek)) }) : t('checkin.taperSub')}</span>
                </span>
                <Switch checked={user.settings.checkIn?.taper !== false} onChange={(v) => void patchCheckIn({ taper: v })} label={t('checkin.taper')} />
              </div>
            )}
            <div className="lrow">
              <span className="lrow-m"><span className="lrow-t">{t('checkin.pause')}</span><span className="lrow-s">{t('checkin.pauseSub')}</span></span>
              <Switch checked={s.paused} onChange={(v) => void patchCheckIn({ paused: v })} label={t('checkin.pause')} />
            </div>
            <Row icon="info" tint="var(--grey)" title={t('how.title')} chevron href="/how" />
          </Section>

          {s.proposal && (
            <section className="card" aria-labelledby="new-h">
              <h2 id="new-h" className="h-ic"><Icon name="sparkles" />{s.due ? t('checkin.newTargets') : t('checkin.preview')}</h2>
              {s.proposal.steady ? (
                <p className="mt-1">{t('checkin.steady')}</p>
              ) : (
                <p className="small muted mt-1">{t('checkin.halfway', { raw: fmt.energyNum(s.proposal.raw) })}</p>
              )}
              <table className="ci-table mt-3">
                <thead><tr><th /><th>{t('checkin.now')}</th><th>{t('checkin.new')}</th></tr></thead>
                <tbody>
                  {(['energy', 'protein', 'carbohydrate', 'fat'] as const).map((c) => (
                    <tr key={c}>
                      <th scope="row">{t(`nutrient.${c}`)}</th>
                      <td className="num muted">{c === 'energy' ? kcal(s.current.energy) : s.current[c] !== undefined ? `${fmt.num(s.current[c]!, 0)} g` : '–'}</td>
                      <td className="num"><b>{c === 'energy' ? kcal(s.proposal![c]) : `${fmt.num(s.proposal![c], 0)} g`}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!s.due && s.last && <p className="small muted mt-3">{t('checkin.notDue', { date: fmt.date(addDays(s.last.date, 7)) })}</p>}
              <div className="grid gap-2 mt-4">
                <button className="btn primary" disabled={busy} onClick={() => void decide('accept')}>{s.proposal.steady ? t('checkin.keep') : t('checkin.accept')}</button>
                <div className="grid grid-cols-2 gap-2">
                  <button className="btn" disabled={busy} onClick={() => setEditing({ energy: s.proposal!.energy, protein: s.proposal!.protein, carbohydrate: s.proposal!.carbohydrate, fat: s.proposal!.fat })}>{t('checkin.edit')}</button>
                  <button className="btn plain dim" disabled={busy} onClick={() => void decide('skip')}>{t('checkin.skip')}</button>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      {s && s.history.length > 0 && (
        <Section title={t('checkin.history')}>
          {s.history.map((h) => (
            <div key={h.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{fmt.date(h.date)}</span>
                <span className="lrow-s">{t(`checkin.status.${h.status}`)} · {t('checkin.burnShort', { kcal: kcal(h.tdee) })}</span>
              </span>
              <span className="lrow-v num">{h.applied?.energy ? kcal(h.applied.energy) : '–'}</span>
            </div>
          ))}
        </Section>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={t('checkin.edit')}>
        {editing && (
          <>
            <div className="sect-b !bg-surface mb-3">
              {(['energy', 'protein', 'carbohydrate', 'fat'] as const).map((c) => (
                <label key={c} className="lrow t-row" htmlFor={'ci-' + c}>
                  <span className="lrow-m"><span className="lrow-t">{t(`nutrient.${c}`)}</span></span>
                  <NumberInput id={'ci-' + c} value={editing[c] ?? null} onChange={(v) => setEditing((e) => (e ? { ...e, [c]: v ?? undefined } : e))} className="t-in num" />
                  <span className="t-u">{c === 'energy' ? 'kcal' : 'g'}</span>
                </label>
              ))}
            </div>
            <button className="btn primary" disabled={busy || !editing.energy} onClick={() => void decide('edit', { energy: editing.energy, protein: editing.protein ?? 0, carbohydrate: editing.carbohydrate ?? 0, fat: editing.fat ?? 0 })}>{t('common.save')}</button>
          </>
        )}
      </Sheet>
    </>
  )
}

/** openGym's lifts next to the diet: is strength holding on this cut? Only lifts trained in both windows. */
function StrengthCard({ training, pace, onSlow, paceLabel }: { training: NonNullable<CheckInState['training']>; pace: number; onSlow: (kgPerWeek: number) => void; paceLabel: (kg: number) => string }) {
  const { t, fmt } = useApp()
  const cutting = pace < 0
  const verdict = training.verdict
  const line = verdict === 'slipping' ? (cutting ? t('str.slippingCut') : t('str.slipping')) : verdict === 'climbing' ? t('str.climbing') : cutting ? t('str.holdingCut') : t('str.holding')
  // a slower pace, one step at a time and never below a quarter kilo a week
  const slower = verdict === 'slipping' && pace < -0.25 ? Math.min(-0.25, Math.round((pace + 0.25) * 100) / 100) : null
  return (
    <Section title={t('str.title')} footer={t('str.how')}>
      {training.trends.map((l) => (
        <div key={l.id} className="lrow">
          <span className="lrow-m">
            <span className="lrow-t">{l.key ? t(`lift.${l.key}` as MessageKey) : l.name}</span>
            <span className="lrow-s">{t('str.row', { before: fmt.weight(l.before), now: fmt.weight(l.now) })}</span>
          </span>
          <span className={'lrow-v num ' + (l.pct <= -1 ? 'str-down' : l.pct >= 1 ? 'str-up' : '')}>{l.pct > 0 ? '+' : l.pct < 0 ? '−' : '±'}{fmt.num(Math.abs(l.pct), 1)} %</span>
        </div>
      ))}
      <div className={'lrow str-verdict' + (verdict === 'slipping' ? ' bad' : '')}>
        <Icon name={verdict === 'slipping' ? 'info' : 'dumbbell'} />
        <span className="lrow-m"><span className="lrow-s !text-[var(--label)]">{line}</span></span>
      </div>
      {slower !== null && (
        <div className="px-3.5 pb-3.5">
          <button className="btn sm" onClick={() => onSlow(slower)}>{t('str.slowTo', { pace: paceLabel(slower) })}</button>
        </div>
      )}
    </Section>
  )
}
