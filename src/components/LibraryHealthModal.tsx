import { useState } from "react";
import { IconX, IconEdit, IconShield, IconChevronDown, IconChevronUp, IconMusic, IconImage, IconTag } from "../Icons";
import type { Track, LibraryHealth } from "../types";

interface LibraryHealthModalProps {
  open: boolean;
  health: LibraryHealth | null;
  loading: boolean;
  tracks: Track[];
  onRefresh: () => void;
  onEditTrack: (track: Track) => void;
  onClose: () => void;
}

export function LibraryHealthModal({ open, health, loading, tracks, onRefresh, onEditTrack, onClose }: LibraryHealthModalProps) {
  const [showDupes, setShowDupes] = useState(true);
  const [showNoCover, setShowNoCover] = useState(false);
  const [showNoMeta, setShowNoMeta] = useState(false);

  if (!open) return null;

  const total = health?.totalCount ?? 0;
  const lossless = health?.losslessCount ?? 0;
  const losslessPct = total > 0 ? Math.round((lossless / total) * 100) : 0;
  const dupes = health?.duplicateGroups.length ?? 0;
  const noCover = health?.missingCoverAlbums.length ?? 0;
  const noMeta = health?.missingMetadataTrackIds.length ?? 0;

  const trackMap = new Map<number, Track>();
  for (const t of tracks) trackMap.set(t.id, t);

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Estado de la biblioteca">
      <div className="modal-box health-modal" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3 className="modal-icon-title">
            <IconShield /> Estado de la biblioteca
          </h3>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar">
            <IconX />
          </button>
        </div>

        {loading && <p className="health-loading">Analizando biblioteca…</p>}

        {/* KPIs */}
        {!loading && health && (
          <>
            <div className="health-kpis">
              <div className="health-kpi">
                <span className="health-kpi-value">{total}</span>
                <span className="health-kpi-label">Canciones</span>
              </div>
              <div className="health-kpi">
                <span className="health-kpi-value">{losslessPct}%</span>
                <span className="health-kpi-label">Lossless</span>
              </div>
              <div className="health-kpi health-kpi-warn">
                <span className="health-kpi-value">{dupes}</span>
                <span className="health-kpi-label">Duplicados</span>
              </div>
              <div className="health-kpi">
                <span className="health-kpi-value">{noCover}</span>
                <span className="health-kpi-label">Sin portada</span>
              </div>
              <div className="health-kpi">
                <span className="health-kpi-value">{noMeta}</span>
                <span className="health-kpi-label">Sin metadatos</span>
              </div>
            </div>

            {/* Duplicate groups */}
            <CollapsibleSection
              title={`Duplicados (${dupes} grupo${dupes !== 1 ? "s" : ""})`}
              icon={<IconMusic />}
              expanded={showDupes}
              onToggle={() => setShowDupes(!showDupes)}
            >
              {health.duplicateGroups.map((g) => (
                <div key={g.key} className="health-dupes-group">
                  <strong>{g.title}</strong>
                  <span className="health-dupes-artist">{g.artist}</span>
                  <ul className="health-track-list">
                    {g.trackIds.map((tid) => {
                      const t = trackMap.get(tid);
                      if (!t) return null;
                      return (
                        <li key={tid} className="health-track-item">
                          <span>{t.path.split(/[/\\]/).pop()}</span>
                          <button className="btn-secondary btn-sm" onClick={() => onEditTrack(t)}>
                            <IconEdit /> Editar
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </CollapsibleSection>

            {/* Missing covers */}
            <CollapsibleSection
              title={`Álbumes sin portada (${noCover})`}
              icon={<IconImage />}
              expanded={showNoCover}
              onToggle={() => setShowNoCover(!showNoCover)}
            >
              {health.missingCoverAlbums.map((a, i) => (
                <div key={`${a.album}-${i}`} className="health-nocover-item">
                  <strong>{a.album}</strong>
                  <span>{a.artist} · {a.trackCount} {a.trackCount === 1 ? "pista" : "pistas"}</span>
                </div>
              ))}
            </CollapsibleSection>

            {/* Missing metadata */}
            <CollapsibleSection
              title={`Pistas sin metadatos completos (${noMeta})`}
              icon={<IconTag />}
              expanded={showNoMeta}
              onToggle={() => setShowNoMeta(!showNoMeta)}
            >
              <ul className="health-track-list">
                {health.missingMetadataTrackIds.map((tid) => {
                  const t = trackMap.get(tid);
                  if (!t) return null;
                  return (
                    <li key={tid} className="health-track-item">
                      <span>{t.title || "(sin título)"} — {t.artist || "(sin artista)"}</span>
                      <button className="btn-secondary btn-sm" onClick={() => onEditTrack(t)}>
                        <IconEdit /> Editar
                      </button>
                    </li>
                  );
                })}
              </ul>
            </CollapsibleSection>
          </>
        )}

        <div className="health-actions">
          <button className="btn-secondary" onClick={onRefresh} disabled={loading}>
            Reanalizar
          </button>
        </div>
      </div>
    </div>
  );
}

function CollapsibleSection({
  title,
  icon,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="health-section">
      <button className="health-section-toggle" onClick={onToggle}>
        {icon}
        <span>{title}</span>
        {expanded ? <IconChevronUp /> : <IconChevronDown />}
      </button>
      {expanded && <div className="health-section-content">{children}</div>}
    </div>
  );
}
