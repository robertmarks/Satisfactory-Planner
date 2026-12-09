/**
 * Produktionsplanung: Ziele, Versorgung, Rezeptauswahl, Ergebnis des
 * LP-Solvers (Tabelle oder Diagramm) und Abgleich mit den Maschinen der Fabrik.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  allowedRecipes,
  cachedFactoryFlow,
  compareBalance,
  getLanguage,
  itemStages,
  localName,
  productionOps as ops,
  resourceWeight,
  solveProduction,
  lockedRecipesOf,
  sortItems,
  suggestAlternates,
  transportNeed,
  type Building,
  type GameDataIndex,
  type ItemSort,
  type ProductionPlan,
  type SolveResult,
} from '@satis/core';
import { t } from '../../i18n';
import { useProjectStore } from '../../state/projectStore';
import { useUiStore } from '../../state/uiStore';
import { Badge, fmtNum, NumberField, Row, Section, Segmented, TextField } from '../../ui/fields';
import { SortSelect } from '../factory/BalancePanel';
import { FlowDiagram } from './FlowDiagram';
import { ProgressSection } from '../project/ProgressSection';
import { lockedNote, useUnlocks } from '../../state/unlocks';

function ItemPicker({ onPick, placeholder, filter }: { onPick: (id: string) => void; placeholder: string; filter?: (id: string) => boolean }) {
  const gd = useProjectStore((s) => s.gd)!;
  const listId = useId();
  const [text, setText] = useState('');
  const items = useMemo(
    () => Object.values(gd.data.items).filter((i) => !filter || filter(i.id)).sort((a, b) => localName(a.name).localeCompare(localName(b.name), getLanguage())),
    [gd, filter],
  );
  const commit = (v: string, loose = false) => {
    const q = v.trim().toLowerCase();
    if (!q) return;
    let it = items.find((i) => i.name.de.toLowerCase() === q || i.name.en.toLowerCase() === q);
    if (!it && loose) {
      const hits = items.filter((i) => i.name.de.toLowerCase().includes(q) || i.name.en.toLowerCase().includes(q));
      if (hits.length === 1) it = hits[0];
    }
    if (it) {
      onPick(it.id);
      setText('');
    }
  };
  return (
    <>
      <input
        list={listId}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          commit(e.target.value);
        }}
        onKeyDown={(e) => e.key === 'Enter' && commit(text, true)}
      />
      <datalist id={listId}>
        {items.map((i) => (
          <option key={i.id} value={localName(i.name)} />
        ))}
      </datalist>
    </>
  );
}

const unit = (gd: GameDataIndex, id: string) => (gd.item(id)?.form === 'solid' ? '/min' : 'm³/min');

export function ProductionView({ bottom }: { bottom?: ReactNode }) {
  const project = useProjectStore((s) => s.project)!;
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const factoryId = useUiStore((s) => s.factoryId);
  const setFactory = useUiStore((s) => s.setFactory);
  const [planId, setPlanId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const plans = Object.values(project.productionPlans).filter((p) => p.factoryId === factoryId);
  const plan = (planId && project.productionPlans[planId]?.factoryId === factoryId ? project.productionPlans[planId] : plans[0]) ?? null;

  return (
    <>
      <button className="plans-toggle" data-testid="plans-toggle" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}>
        {panelOpen ? '▾' : '▸'} {t('Produktionspläne')}{plan ? `: ${plan.name}` : ''}
      </button>
      <aside className={`panel panel-left ${panelOpen ? 'phone-open' : ''}`} data-tour="production-left">
        <Section title={t('Fabrik')}>
          <select value={factoryId ?? ''} onChange={(e) => setFactory(e.target.value, project.factories[e.target.value]?.floorIds[0] ?? null)}>
            {Object.values(project.factories).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Section>
        <Section
          title={t('Produktionspläne')}
          actions={
            factoryId && (
              <button
                className="small"
                data-tour="add-plan"
                onClick={() => {
                  const id = apply(t('Plan anlegen'), (d) => ops.addPlan(d, factoryId, t('Plan {n}', { n: plans.length + 1 })));
                  if (id) setPlanId(id);
                }}
              >
                +
              </button>
            )
          }
        >
          <ul className="item-list">
            {plans.map((p) => (
              <li key={p.id} className={p.id === plan?.id ? 'active' : ''} onClick={() => setPlanId(p.id)}>
                <span>{p.name}</span>
                <span className="dim">{p.targets.map((x) => gd.name(x.itemId)).join(', ') || t('ohne Ziel')}</span>
              </li>
            ))}
          </ul>
          {plans.length === 0 && <p className="dim small-text">{t('Noch kein Plan – mit + anlegen.')}</p>}
          <button className="small" data-testid="open-recipe-book" onClick={() => useUiStore.getState().openRecipeBook(plan?.targets[0]?.itemId ?? null)}>
            {t('Rezepte nachschlagen …')}
          </button>
        </Section>
        {plan && <PlanSettings plan={plan} />}
        <ProgressSection />
      </aside>
      <div className="center">
        <div className="scroll">{plan ? <PlanBody plan={plan} /> : <div className="empty pad">{t('Produktionsplan anlegen, um Ziele zu berechnen.')}</div>}</div>
        {bottom}
      </div>
    </>
  );
}

function PlanSettings({ plan }: { plan: ProductionPlan }) {
  const apply = useProjectStore((s) => s.apply);
  const upd = (label: string, patch: ops.PlanPatch) => apply(label, (d, g) => ops.updatePlan(d, g, plan.id, patch));
  return (
    <Section
      title={t('Einstellungen')}
      actions={
        <button className="small danger" onClick={() => apply(t('Plan löschen'), (d) => ops.removePlan(d, plan.id))}>
          {t('Löschen')}
        </button>
      }
    >
      <Row label={t('Name')}>
        <TextField value={plan.name} onCommit={(name) => upd(t('Plan umbenennen'), { name })} />
      </Row>
      <Row label={t('Modus')} hint={t('Zielmengen: Bedarf berechnen. Maximieren: aus begrenzten Rohstoffen/Maschinen so viel wie möglich im angegebenen Verhältnis.')}>
        <select value={plan.mode} onChange={(e) => upd(t('Modus'), { mode: e.target.value as ProductionPlan['mode'] })}>
          <option value="target">{t('Zielmengen vorgeben')}</option>
          <option value="maximize">{t('Maximieren (begrenzte Mittel)')}</option>
        </select>
      </Row>
      <Row label={t('Optimieren auf')}>
        <select value={plan.optimize} onChange={(e) => upd(t('Optimierung'), { optimize: e.target.value as ProductionPlan['optimize'] })}>
          <option value="resources">{t('Rohstoffe')}</option>
          <option value="power">{t('Strom')}</option>
          <option value="machines">{t('Maschinenzahl')}</option>
        </select>
      </Row>
      <label className="check-row" title={t('Nur die in der Fabrik angelegten Maschinen (mit Takt und Somersloops) verwenden')}>
        <input type="checkbox" checked={plan.limitToExistingMachines} onChange={(e) => upd(t('Maschinengrenze'), { limitToExistingMachines: e.target.checked })} />
        {t('Nur vorhandene Maschinen der Fabrik')}
      </label>
      {plan.mode !== 'maximize' && (
        <label className="check-row" title={t('Rohstoffe ohne Versorgungseintrag zählen als 0 statt unbegrenzt; fehlende Versorgung wird als Fehlmenge gemeldet')}>
          <input type="checkbox" checked={!!plan.strictSupply} onChange={(e) => upd(t('Strenge Versorgung'), { strictSupply: e.target.checked })} />
          {t('Nur eingetragene Versorgung verwenden')}
        </label>
      )}
      <label className="check-row" title={t('Zeigt Alternativrezepte, die den gewichteten Rohstoffbedarf senken (bzw. beim Maximieren mehr ermöglichen)')}>
        <input type="checkbox" checked={plan.suggestAlternates} onChange={(e) => upd(t('Alternativen vorschlagen'), { suggestAlternates: e.target.checked })} />
        {t('Alternativrezepte vorschlagen')}
      </label>
    </Section>
  );
}

function PlanBody({ plan }: { plan: ProductionPlan }) {
  const project = useProjectStore((s) => s.project)!;
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const buildings = useMemo(() => Object.values(project.buildings).filter((b) => b.factoryId === plan.factoryId), [project.buildings, plan.factoryId]);
  const locked = lockedRecipesOf(project, gd);
  const result = useMemo(() => solveProduction(gd, plan, { existingMachines: buildings, locked }), [gd, plan, buildings, locked]);
  const upd = (label: string, patch: ops.PlanPatch) => apply(label, (d, g) => ops.updatePlan(d, g, plan.id, patch));
  // Keep the factory's machines in step with the plan (one undo step per change; no-ops add nothing)
  const syncKey = !!plan.syncFactory && !plan.limitToExistingMachines ? result.recipes.map((x) => `${x.recipeId}:${Math.round(x.machines * 1e4)}`).join('|') : null;
  const lastSync = useRef<string | null>(null);
  useEffect(() => {
    if (syncKey === null) {
      lastSync.current = null;
      return;
    }
    if (lastSync.current === `${plan.id}#${syncKey}`) return;
    lastSync.current = `${plan.id}#${syncKey}`;
    const r = apply(t('Fabrik mit Plan abgleichen'), (d, g) => ops.syncPlanMachines(d, g, plan, result.recipes.map((x) => ({ recipeId: x.recipeId, machines: x.machines }))));
    if (r && (r.created || r.removed || r.surplusPlaced))
      useUiStore.getState().toast(t('Fabrik abgeglichen: {n} angelegt, {m} entfernt, {k} platzierte Maschine(n) nicht mehr nötig.', { n: r.created, m: r.removed, k: r.surplusPlaced }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey, plan.id]);
  const targetLabel = plan.mode === 'maximize' ? t('Verhältnis ändern') : t('Menge ändern');

  return (
    <div className="production">
      <div className="production-grid">
        <Section title={plan.mode === 'maximize' ? t('Zielprodukte (Verhältnis)') : t('Zielprodukte')}>
          {plan.targets.map((x, i) => (
            <Row key={x.itemId} label={gd.name(x.itemId)}>
              <span className="inline">
                <NumberField
                  value={x.ratePerMin}
                  min={0}
                  suffix={plan.mode === 'maximize' ? '×' : unit(gd, x.itemId)}
                  onCommit={(v) => upd(targetLabel, { targets: plan.targets.map((y, k) => (k === i ? { ...y, ratePerMin: v } : y)) })}
                />
                <button className="small" onClick={() => upd(t('Ziel entfernen'), { targets: plan.targets.filter((_, k) => k !== i) })}>
                  ✕
                </button>
              </span>
            </Row>
          ))}
          <ItemPicker
            placeholder={t('Zielprodukt hinzufügen …')}
            onPick={(id) => !plan.targets.some((x) => x.itemId === id) && upd(t('Ziel hinzufügen'), { targets: [...plan.targets, { itemId: id, ratePerMin: plan.mode === 'maximize' ? 1 : 10 }] })}
          />
        </Section>
        <Section title={t('Versorgung (Rohstoffe, Zulieferungen)')}>
          <p className="dim small-text">
            {plan.mode === 'maximize'
              ? t('Im Modus „Maximieren“ stehen nur hier eingetragene Mengen zur Verfügung (Wasser unbegrenzt).')
              : t('Rohstoffe sind ohne Eintrag unbegrenzt. Einträge begrenzen Rohstoffe oder erlauben Zulieferungen von Zwischenprodukten.')}
          </p>
          {plan.supplies.map((s, i) => {
            const extra = result.bottlenecks.find((b) => b.kind === 'supply' && b.id === s.itemId)?.extraPerMin;
            return (
            <Row key={s.itemId} label={gd.name(s.itemId)}>
              {extra !== undefined && s.maxPerMin !== null && (
                <p className="supply-extra neg">
                  {t('Für alle Ziele fehlen {n}/min – nötig: {m}/min.', { n: fmtNum(extra, 3), m: fmtNum(s.maxPerMin + extra, 3) })}{' '}
                  <button className="small" onClick={() => upd(t('Versorgung ändern'), { supplies: plan.supplies.map((x, k) => (k === i ? { ...x, maxPerMin: Math.ceil((s.maxPerMin! + extra) * 1000) / 1000 } : x)) })}>
                    {t('Auf {m}/min erhöhen', { m: fmtNum(Math.ceil((s.maxPerMin + extra) * 1000) / 1000, 3) })}
                  </button>
                </p>
              )}
              <span className="inline">
                <NumberField value={s.maxPerMin ?? NaN} min={0} suffix={unit(gd, s.itemId)} onCommit={(v) => upd(t('Versorgung ändern'), { supplies: plan.supplies.map((x, k) => (k === i ? { ...x, maxPerMin: v } : x)) })} />
                <select
                  value={s.origin}
                  title={t('Lokal gewonnen oder per Transport geliefert')}
                  onChange={(e) => upd(t('Herkunft'), { supplies: plan.supplies.map((x, k) => (k === i ? { ...x, origin: e.target.value as 'local' | 'import' } : x)) })}
                >
                  <option value="local">{t('lokal')}</option>
                  <option value="import">{t('Import')}</option>
                </select>
                <button className="small" onClick={() => upd(t('Versorgung entfernen'), { supplies: plan.supplies.filter((_, k) => k !== i) })}>
                  ✕
                </button>
              </span>
            </Row>
            );
          })}
          <ItemPicker
            placeholder={t('Versorgung hinzufügen …')}
            onPick={(id) =>
              !plan.supplies.some((s) => s.itemId === id) &&
              upd(t('Versorgung hinzufügen'), { supplies: [...plan.supplies, { itemId: id, maxPerMin: 60, origin: gd.item(id)?.isResource ? 'local' : 'import' }] })
            }
          />
        </Section>
      </div>
      <PowerPlants plan={plan} result={result} />
      {plan.suggestAlternates && <AlternateHints plan={plan} buildings={buildings} />}
      <RecipeSelection plan={plan} result={result} />
      <ResultView plan={plan} result={result} />
      <BalanceView plan={plan} result={result} />
    </div>
  );
}

/** Kraftwerke mit vorgegebener Anzahl; der Plan rechnet ihre Zulieferung. */
function PowerPlants({ plan, result }: { plan: ProductionPlan; result: SolveResult }) {
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const options = useMemo(
    () =>
      Object.values(gd.data.recipes)
        .filter((r) => r.generator)
        .sort((a, b) => gd.name(a.producedIn[0]!).localeCompare(gd.name(b.producedIn[0]!), getLanguage()) || a.generator!.powerMW - b.generator!.powerMW || localName(a.name).localeCompare(localName(b.name), getLanguage())),
    [gd],
  );
  const gens = plan.power.generators;
  const unlocks = useUnlocks();
  const set = (generators: typeof gens) => apply(t('Kraftwerke'), (d, g) => ops.updatePlan(d, g, plan.id, { power: { generators } }));
  const total = gens.reduce((s, x) => s + (gd.recipe(x.recipeId)?.generator?.powerMW ?? 0) * x.count, 0);
  return (
    <Section
      title={t('Kraftwerke')}
      actions={
        <button
          className="small"
          data-testid="power-add"
          onClick={() => set([...gens, { recipeId: options.find((r) => r.id === 'Power_Build_GeneratorCoal_C_Desc_Coal_C')?.id ?? options[0]!.id, count: 1 }])}
        >
          + {t('Kraftwerk')}
        </button>
      }
    >
      {gens.length === 0 && <p className="dim small-text">{t('Keine Kraftwerke geplant. Mit „+ Kraftwerk“ Kraftwerk, Brennstoff und Anzahl angeben – der Plan berechnet dann Brennstoff und Wasser.')}</p>}
      {gens.map((x, i) => {
        const r = gd.recipe(x.recipeId);
        return (
          <div key={i} className="inline power-row" data-testid="power-row">
            <select value={x.recipeId} onChange={(e) => set(gens.map((y, k) => (k === i ? { ...y, recipeId: e.target.value } : y)))}>
              {options.map((o) => (
                <option key={o.id} value={o.id} className={unlocks.recipeLocked(o.id) ? 'locked' : undefined}>
                  {gd.name(o.producedIn[0]!)} – {gd.name(o.inputs[0]!.item)}
                  {unlocks.recipeLocked(o.id) ? ` – ${lockedNote(unlocks, o.id)}` : ''}
                </option>
              ))}
            </select>
            <NumberField value={x.count} min={0} suffix="×" onCommit={(v) => set(gens.map((y, k) => (k === i ? { ...y, count: v } : y)))} />
            <span className="dim small-text">
              {fmtNum((r?.generator?.powerMW ?? 0) * x.count, 1)} MW · {r?.inputs.map((a) => `${fmtNum(a.amount * x.count, 2)} ${unit(gd, a.item)} ${gd.name(a.item)}`).join(', ')}
            </span>
            {/* mousedown default prevented: otherwise the count field blurs first, commits, and the layout shift makes the tap miss the button */}
            <button className="small" onMouseDown={(e) => e.preventDefault()} onClick={() => set(gens.filter((_, k) => k !== i))}>
              ✕
            </button>
          </div>
        );
      })}
      {gens.length > 0 && (
        <p className="dim small-text">
          {t('Zusammen {n} MW bei 100 % Takt.', { n: fmtNum(total, 1) })} {t('Brennstoff und Wasser plant der Solver wie jede andere Zulieferung; der Strombedarf der Maschinen wird nicht gegengerechnet.')}
          {result.generatedMW + 1e-6 < total && <span className="neg"> {t('Nicht alle Kraftwerke versorgbar – siehe Engpässe.')}</span>}
        </p>
      )}
    </Section>
  );
}

function AlternateHints({ plan, buildings }: { plan: ProductionPlan; buildings: Building[] }) {
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const locked = useProjectStore((s) => lockedRecipesOf(s.project!, s.gd!));
  const hints = useMemo(() => suggestAlternates(gd, plan, { existingMachines: buildings, locked }), [gd, plan, buildings, locked]);
  const list = [...(hints.combined ? [hints.combined] : []), ...hints.single.slice(0, 8)];
  const take = (ids: string[]) =>
    apply(t('Alternativen übernehmen'), (d, g) => ops.updatePlan(d, g, plan.id, { enabledAlternates: [...new Set([...plan.enabledAlternates, ...ids])] }));
  return (
    <Section title={t('Vorschläge: Alternativrezepte')}>
      {plan.limitToExistingMachines ? (
        <p className="dim small-text">{t('Mit „Nur vorhandene Maschinen“ gibt es keine Vorschläge.')}</p>
      ) : list.length === 0 ? (
        <p className="dim small-text" data-testid="alt-none">
          {t('Keine Alternative spart Rohstoffe (oder der Plan ist nicht vollständig lösbar).')}
        </p>
      ) : (
        <ul className="suggestions" data-testid="alt-suggestions">
          {list.map((s) => (
            <li key={s.recipeIds.join()}>
              <span>
                {s === hints.combined && <Badge kind="info">{t('zusammen')}</Badge>} {s.recipeIds.map((id) => gd.name(id)).join(' + ')}{' '}
                <Badge kind="ok">{plan.mode === 'maximize' ? t('+{n} % Menge', { n: fmtNum(s.gainPct, 1) }) : t('−{n} % Rohstoffe', { n: fmtNum(s.gainPct, 1) })}</Badge>
                <span className="dim small-text">
                  {' '}
                  {s.resources.map((r) => `${gd.name(r.itemId)} ${r.delta > 0 ? '+' : '−'}${fmtNum(Math.abs(r.delta), 1)}`).join(' · ')}
                </span>
              </span>
              <button className="small" onClick={() => take(s.recipeIds)}>
                {t('übernehmen')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="dim small-text">{t('Rohstoffe gewichtet wie im Solver (1000 / weltweites Maximum). Vorschläge nur für Alternativrezepte, die nicht ausdrücklich abgewählt sind.')}</p>
    </Section>
  );
}

function RecipeSelection({ plan, result }: { plan: ProductionPlan; result: SolveResult }) {
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const used = new Set(result.recipes.map((r) => r.recipeId));
  const relevant = useMemo(() => {
    const all = Object.values(gd.data.recipes).filter((r) => !r.generator);
    const query = q.trim().toLowerCase();
    return all
      .filter((r) => !query || r.name.de.toLowerCase().includes(query) || r.name.en.toLowerCase().includes(query) || r.outputs.some((o) => gd.name(o.item).toLowerCase().includes(query)))
      .sort((a, b) => Number(b.alternate) - Number(a.alternate) || localName(a.name).localeCompare(localName(b.name), getLanguage()));
  }, [gd, q]);
  const enabled = new Set(plan.enabledAlternates);
  const disabled = new Set(plan.disabledRecipes);
  const unlocks = useUnlocks();
  const allowedCount = allowedRecipes(gd, plan, unlocks.lockedRecipes).length;
  const toggle = (id: string, alternate: boolean, on: boolean) => {
    if (alternate) {
      const next = on ? [...plan.enabledAlternates, id] : plan.enabledAlternates.filter((x) => x !== id);
      apply(t('Rezeptauswahl'), (d, g) => ops.updatePlan(d, g, plan.id, { enabledAlternates: next }));
    } else {
      const next = on ? plan.disabledRecipes.filter((x) => x !== id) : [...plan.disabledRecipes, id];
      apply(t('Rezeptauswahl'), (d, g) => ops.updatePlan(d, g, plan.id, { disabledRecipes: next }));
    }
  };
  const allAlternates = Object.values(gd.data.recipes).filter((r) => r.alternate).map((r) => r.id);
  return (
    <Section
      title={t('Rezeptauswahl ({a} zugelassen, {b} Alternativen)', { a: allowedCount, b: plan.enabledAlternates.length })}
      actions={
        <button className="small" onClick={() => setOpen(!open)}>
          {open ? t('zuklappen') : t('bearbeiten')}
        </button>
      }
    >
      {open && (
        <>
          <div className="inline">
            <input type="search" placeholder={t('Rezept oder Produkt suchen …')} value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="small" onClick={() => apply(t('Alle Alternativen'), (d, g) => ops.updatePlan(d, g, plan.id, { enabledAlternates: allAlternates }))}>
              {t('alle Alternativen')}
            </button>
            <button className="small" onClick={() => apply(t('Keine Alternativen'), (d, g) => ops.updatePlan(d, g, plan.id, { enabledAlternates: [] }))}>
              {t('keine')}
            </button>
          </div>
          <div className="recipe-grid">
            {relevant.map((r) => {
              const on = r.alternate ? enabled.has(r.id) : !disabled.has(r.id);
              return (
                <label
                  key={r.id}
                  className={`recipe-opt ${used.has(r.id) ? 'used' : ''} ${unlocks.recipeLocked(r.id) ? 'locked' : ''}`}
                  title={`${lockedNote(unlocks, r.id) ? `${lockedNote(unlocks, r.id)} · ` : ''}${r.inputs.map((a) => `${a.amount} ${gd.name(a.item)}`).join(' + ')} → ${r.outputs.map((a) => `${a.amount} ${gd.name(a.item)}`).join(' + ')} (${r.durationS} s, ${gd.name(r.producedIn[0]!)})`}
                >
                  <input type="checkbox" checked={on} onChange={(e) => toggle(r.id, r.alternate, e.target.checked)} />
                  <span>{localName(r.name)}</span>
                  {r.alternate && <Badge kind="info">{t('Alt')}</Badge>}
                  {unlocks.recipeLocked(r.id) && <Badge kind="muted">{unlocks.requirement(r.id)}</Badge>}
                  <button
                    className="link-button small"
                    title={t('Rezepte für {item} vergleichen', { item: gd.name(r.outputs[0]!.item) })}
                    onClick={(e) => {
                      e.preventDefault();
                      useUiStore.getState().openRecipeBook(r.outputs[0]!.item);
                    }}
                  >
                    ⓘ
                  </button>
                  {used.has(r.id) && <Badge kind="ok">{t('genutzt')}</Badge>}
                </label>
              );
            })}
          </div>
        </>
      )}
    </Section>
  );
}

function ResultView({ plan, result }: { plan: ProductionPlan; result: SolveResult }) {
  const gd = useProjectStore((s) => s.gd)!;
  const [view, setView] = useState<'table' | 'diagram'>('table');
  const [sort, setSort] = useState<ItemSort>('raw-first');
  const ok = result.status === 'optimal' && !result.items.some((i) => i.shortfall > 1e-6);
  // Raw resources the plan draws on, and whether a supply limit is entered for them
  const rawDemand = useMemo(
    () =>
      result.items
        .filter((i) => i.supplied > 1e-6 && gd.item(i.itemId)?.isResource && i.itemId !== 'Desc_Water_C')
        .map((i) => ({ itemId: i.itemId, supplied: i.supplied, limit: plan.supplies.find((s) => s.itemId === i.itemId)?.maxPerMin ?? null })),
    [gd, result, plan.supplies],
  );
  const stages = useMemo(() => itemStages(gd, result), [gd, result]);
  const items = useMemo(() => sortItems(gd, result.items, sort, stages), [gd, result, sort, stages]);
  const recipes = useMemo(() => {
    if (sort === 'alpha') return [...result.recipes].sort((a, b) => gd.name(a.recipeId).localeCompare(gd.name(b.recipeId), getLanguage()));
    if (sort === 'throughput') return result.recipes;
    const st = (r: (typeof result.recipes)[number]) => Math.max(0, ...r.outputs.map((o) => stages.get(o.item) ?? 0));
    return [...result.recipes].sort((a, b) => (sort === 'raw-first' ? st(a) - st(b) : st(b) - st(a)) || gd.name(a.recipeId).localeCompare(gd.name(b.recipeId), getLanguage()));
  }, [result, sort, stages, gd]);
  return (
    <Section
      title={t('Ergebnis')}
      actions={
        <span className="inline">
          {view === 'table' && <SortSelect value={sort} onChange={setSort} />}
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'table', label: t('Tabelle') },
              { value: 'diagram', label: t('Diagramm') },
            ]}
          />
        </span>
      }
    >
      <div className={`result-banner ${ok ? 'ok' : 'bad'}`} data-testid="result-banner">
        <strong>{result.message}</strong>
        {result.status === 'optimal' && (
          <span>
            {' '}
            · {t('{n} Maschinen', { n: result.machineCount })} · {fmtNum(result.powerMW, 1)} MW ({t('bei gleichmäßigem Takt')})
            {result.generatedMW > 0 && <> · {t('erzeugt {n} MW', { n: fmtNum(result.generatedMW, 1) })}</>}
          </span>
        )}
      </div>
      {rawDemand.length > 0 && (
        <p className="raw-demand">
          <strong>{t('Rohstoffbedarf')}:</strong>{' '}
          {rawDemand.map((r, k) => (
            <span key={r.itemId}>
              {k > 0 && ' · '}
              {gd.name(r.itemId)} {fmtNum(r.supplied, 3)}/min {r.limit === null && <span className="neg">({t('keine Grenze eingetragen')})</span>}
            </span>
          ))}
        </p>
      )}
      {result.bottlenecks.length > 0 && (
        <ul className="bottlenecks">
          {result.bottlenecks.map((b) => (
            <li key={`${b.kind}${b.id}`}>
              <Badge kind={b.kind === 'no-source' ? 'err' : 'warn'}>{b.kind === 'no-source' ? t('fehlende Quelle') : t('Engpass')}</Badge> {b.message}
            </li>
          ))}
        </ul>
      )}
      {view === 'diagram' ? (
        <FlowDiagram result={result} />
      ) : (
        <>
          {recipes.length > 0 && (
            <table className="table cards">
              <thead>
                <tr>
                  <th>{t('Rezept')}</th>
                  <th>{t('Gebäude')}</th>
                  <th className="num">{t('Maschinen (exakt)')}</th>
                  <th className="num">{t('Aufstellung')}</th>
                  <th className="num">{t('Leistung')}</th>
                  <th>{t('Eingang /min')}</th>
                  <th>{t('Ausgang /min')}</th>
                </tr>
              </thead>
              <tbody>
                {recipes.map((r) => (
                  <tr key={`${r.recipeId}${r.boost}`}>
                    <td>
                      {gd.name(r.recipeId)} {gd.recipe(r.recipeId)?.alternate && <Badge kind="info">{t('Alt')}</Badge>}{' '}
                      {r.boost > 0 && <Badge kind="info">{t('Somersloop +{n} %', { n: r.boost * 100 })}</Badge>}
                    </td>
                    <td data-label={t('Gebäude')}>{gd.name(r.building)}</td>
                    <td data-label={t('Maschinen (exakt)')} className="num">{fmtNum(r.machines, 4)}</td>
                    <td data-label={t('Aufstellung')} className="num">
                      {r.machinesCeil} × {fmtNum(r.clockEven * 100, 4)} %
                    </td>
                    <td data-label={t('Leistung')} className="num">{r.generatedMW > 0 ? <span className="pos">+{fmtNum(r.generatedMW, 1)} MW</span> : `${fmtNum(r.powerMW, 1)} MW`}</td>
                    <td data-label={t('Eingang /min')} className="small-text">{r.inputs.map((x) => `${fmtNum(x.perMin, 3)} ${gd.name(x.item)}`).join(', ')}</td>
                    <td data-label={t('Ausgang /min')} className="small-text">{r.outputs.map((x) => `${fmtNum(x.perMin, 3)} ${gd.name(x.item)}`).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {items.length > 0 && (
            <>
              <h4 className="sub">{t('Mengenbilanz und Transportbedarf')}</h4>
              <table className="table cards" data-testid="item-table">
                <thead>
                  <tr>
                    <th>{t('Gegenstand')}</th>
                    <th className="num">{t('Versorgung')}</th>
                    <th className="num">{t('Erzeugung')}</th>
                    <th className="num">{t('Verbrauch')}</th>
                    <th className="num">{t('Ziel')}</th>
                    <th className="num">{t('Überschuss')}</th>
                    <th className="num">{t('Fehlmenge')}</th>
                    <th title={t('Kleinste Band-/Rohrstufe für den Gesamtdurchsatz bzw. Anzahl paralleler Leitungen der höchsten Stufe')}>{t('Transport')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => {
                    const tn = transportNeed(gd, i.itemId, i.throughput);
                    const res = gd.item(i.itemId)?.isResource;
                    return (
                      <tr key={i.itemId}>
                        <td>
                          {gd.name(i.itemId)}{' '}
                          {res && (
                            <Badge kind="muted" title={t('Gewicht im Solver: {w}', { w: fmtNum(resourceWeight(gd, i.itemId), 4) })}>
                              {t('Rohstoff')}
                            </Badge>
                          )}
                          {i.supplied > 0 && plan.supplies.find((s) => s.itemId === i.itemId)?.origin === 'import' && <Badge kind="info">{t('Import')}</Badge>}
                        </td>
                        <td data-label={t('Versorgung')} className="num">{i.supplied ? fmtNum(i.supplied, 3) : ''}</td>
                        <td data-label={t('Erzeugung')} className="num">{i.produced ? fmtNum(i.produced, 3) : ''}</td>
                        <td data-label={t('Verbrauch')} className="num">{i.consumed ? fmtNum(i.consumed, 3) : ''}</td>
                        <td data-label={t('Ziel')} className="num">{i.target ? fmtNum(i.target, 3) : ''}</td>
                        <td data-label={t('Überschuss')} className="num">{i.surplus > 1e-6 ? <span className="pos">{fmtNum(i.surplus, 3)}</span> : ''}</td>
                        <td data-label={t('Fehlmenge')} className="num">{i.shortfall > 1e-6 ? <span className="neg">{fmtNum(i.shortfall, 3)}</span> : ''}</td>
                        <td data-label={t('Transport')} className="small-text">
                          {fmtNum(i.throughput, 1)} {unit(gd, i.itemId)} → {tn.tier ? gd.name(tn.tier) : `${tn.parallelAtTop} × ${gd.name(tn.topTier ?? '')}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
      <details className="assumptions">
        <summary>{t('Annahmen der Berechnung')}</summary>
        <ul>
          {result.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </Section>
  );
}

function BalanceView({ plan, result }: { plan: ProductionPlan; result: SolveResult }) {
  const project = useProjectStore((s) => s.project)!;
  const gd = useProjectStore((s) => s.gd)!;
  const apply = useProjectStore((s) => s.apply);
  const [adjust, setAdjust] = useState(true);
  const cmp = useMemo(() => compareBalance(project, gd, plan.factoryId, result, { flow: cachedFactoryFlow(project, gd, plan.factoryId) }), [project, gd, plan.factoryId, result]);
  const cell = (v: number, soll: number) => <td className={`num ${soll > 0 && v + 1e-6 < soll ? 'neg' : ''}`}>{v ? fmtNum(v, 3) : '–'}</td>;
  return (
    <Section
      title={t('Abgleich mit der Fabrik: Soll → Geplant → Platziert → Angeschlossen → Durchsatz')}
      actions={
        <span className="inline">
          <label className="check-row small-text" title={t('Takte aller Maschinen eines Rezepts gleichmäßig auf das Soll setzen')}>
            <input type="checkbox" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} /> {t('Takt anpassen')}
          </label>
          <label className="check-row small-text" title={t('Maschinen der Fabrik automatisch an Zielprodukte und Rezepte anpassen. Platzierte Gebäude, Bänder und Rohre bleiben unverändert.')}>
            <input type="checkbox" checked={!!plan.syncFactory} disabled={plan.limitToExistingMachines} onChange={(e) => apply(t('Abgleich ändern'), (d, g) => ops.updatePlan(d, g, plan.id, { syncFactory: e.target.checked }))} /> {t('Fabrik automatisch abgleichen')}
          </label>
          <button
            className="primary"
            disabled={result.recipes.length === 0 || plan.limitToExistingMachines}
            onClick={() => {
              const r = apply(t('Maschinen anlegen'), (d, g) => ops.materializePlan(d, g, plan.factoryId, result.recipes.map((x) => ({ recipeId: x.recipeId, machines: x.machines })), { adjustClocks: adjust }));
              if (r) useUiStore.getState().toast(t('{n} Maschine(n) angelegt, {m} Takt(e) angepasst. Im Grundriss unter „Nicht platziert“.', { n: r.created.length, m: r.adjusted }));
            }}
          >
            {t('Maschinen in Fabrik anlegen')}
          </button>
          <button
            data-testid="plan-autolayout"
            disabled={result.recipes.length === 0}
            title={t('Grundriss mit Maschinen, Bändern und Rohren aus diesem Plan erzeugen')}
            onClick={() => useUiStore.getState().openAutoLayout(plan.factoryId, plan.id)}
          >
            {t('Layout erzeugen …')}
          </button>
        </span>
      }
    >
      <p className="dim small-text">
        {t(
          'Werte in Maschinenäquivalenten (Summe der Takte). Geplant = alle Maschinen der Fabrik mit dem Rezept, Platziert = davon im Grundriss, Angeschlossen = davon mit verbundenen Ein- und Ausgängen, Durchsatz = was mit den eingezeichneten Bändern und Rohren tatsächlich läuft (Durchsatzmodell).',
        )}
      </p>
      <table className="table" data-testid="balance-table">
        <thead>
          <tr>
            <th>{t('Rezept')}</th>
            <th className="num">{t('Soll')}</th>
            <th className="num">{t('Geplant')}</th>
            <th className="num">{t('Platziert')}</th>
            <th className="num">{t('Angeschlossen')}</th>
            <th className="num">{t('Durchsatz')}</th>
          </tr>
        </thead>
        <tbody>
          {cmp.recipes.map((r) => (
            <tr key={r.recipeId}>
              <td>
                {gd.name(r.recipeId)} <span className="dim small-text">({t('{n} Gebäude', { n: r.machinesGeplant })})</span>
              </td>
              <td className="num">{r.soll ? fmtNum(r.soll, 3) : '–'}</td>
              {cell(r.geplant, r.soll)}
              {cell(r.platziert, r.soll)}
              {cell(r.angeschlossen, r.soll)}
              {cell(r.durchsatz, r.soll)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim small-text">
        {t('Rot = unter Soll.')} {t('Fabrik')}: {project.factories[plan.factoryId]?.name}
      </p>
    </Section>
  );
}
