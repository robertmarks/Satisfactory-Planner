import { factoryOps as ops } from '@satis/core';
import { useProjectStore } from '../../state/projectStore';
import { useUiStore } from '../../state/uiStore';
import { t } from '../../i18n';

/** All factories of the project at a glance, with a delete button per row (easy to use by touch). */
export function FactoriesDialog({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)!;
  const apply = useProjectStore((s) => s.apply);
  const factories = Object.values(project.factories);
  const buildings = Object.values(project.buildings);
  const remove = (id: string) => {
    const f = project.factories[id];
    if (
      !f ||
      !window.confirm(
        t('Fabrik „{name}“ mit allen Gebäuden löschen? (Rückgängig möglich)', {
          name: f.name,
        }),
      )
    )
      return;
    apply(t('Fabrik löschen'), (d) => ops.removeFactory(d, id));
    const ui = useUiStore.getState();
    if (ui.factoryId === id) {
      const rest = Object.values(useProjectStore.getState().project!.factories)[0];
      ui.setFactory(rest?.id ?? null, rest?.floorIds[0] ?? null);
    }
  };
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-label={t('Fabriken verwalten')} onClick={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <h2>{t('Fabriken verwalten')}</h2>
          <button onClick={onClose}>{t('Schließen')}</button>
        </div>
        <div className="dialog-body factories-list">
          {factories.length === 0 && <p className="dim">{t('Keine Fabriken im Projekt.')}</p>}
          {factories.map((f) => (
            <div key={f.id} className="factories-row">
              <button
                className="factories-name"
                onClick={() => {
                  useUiStore.getState().setFactory(f.id, f.floorIds[0] ?? null);
                  onClose();
                }}
              >
                <strong>{f.name}</strong>
                <span className="dim small-text">
                  {t('{n} Gebäude', {
                    n: buildings.filter((b) => b.factoryId === f.id).length,
                  })}
                </span>
              </button>
              <button
                onClick={() => {
                  const name = window.prompt(t('Neuer Name der Fabrik'), f.name)?.trim();
                  if (name && name !== f.name) apply(t('Fabrik umbenennen'), (d) => ops.updateFactory(d, f.id, { name }));
                }}
              >
                {t('Umbenennen')}
              </button>
              <button className="danger" onClick={() => remove(f.id)}>
                {t('Löschen')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
