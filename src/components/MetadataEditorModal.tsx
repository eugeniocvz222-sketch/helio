import { useState, useEffect } from "react";
import { IconX, IconImage, IconEdit } from "../Icons";
import type { Track } from "../types";

interface MetadataEditorModalProps {
  open: boolean;
  track: Track | null;
  coverUrl: string | null;
  onSave: (payload: {
    trackId: number;
    title: string;
    artist: string;
    album: string;
    year: number | null;
    trackNumber: number | null;
    coverBase64: string | null;
  }) => Promise<void>;
  onClose: () => void;
}

export function MetadataEditorModal({ open, track, coverUrl, onSave, onClose }: MetadataEditorModalProps) {
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [year, setYear] = useState("");
  const [trackNumber, setTrackNumber] = useState("");
  const [coverBase64, setCoverBase64] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!open || !track) return;
    setTitle(track.title);
    setArtist(track.artist);
    setAlbum(track.album);
    setYear(track.year?.toString() ?? "");
    setTrackNumber(track.trackNumber?.toString() ?? "");
    setCoverBase64(null);
    setError(null);
    setSuccess(false);
  }, [open, track]);

  if (!open || !track) return null;

  const handleCoverFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setCoverBase64(result);
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(false);
    try {
      await onSave({
        trackId: track.id,
        title: title.trim(),
        artist: artist.trim(),
        album: album.trim(),
        year: year ? parseInt(year, 10) : null,
        trackNumber: trackNumber ? parseInt(trackNumber, 10) : null,
        coverBase64,
      });
      setSuccess(true);
      setTimeout(() => onClose(), 800);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar los metadatos.");
    } finally {
      setSaving(false);
    }
  };

  const previewUrl = coverBase64 ?? coverUrl;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Editar metadatos">
      <div className="modal-box meta-modal" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3 className="modal-icon-title">
            <IconEdit /> Editar metadatos
          </h3>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar editor">
            <IconX />
          </button>
        </div>

        {/* Cover preview */}
        <div className="meta-cover-section">
          <div className="meta-cover-preview">
            {previewUrl ? (
              <img src={previewUrl} alt="Portada" />
            ) : (
              <div className="meta-cover-placeholder">
                <IconImage />
                <span>Sin portada</span>
              </div>
            )}
          </div>
          <label className="btn-secondary meta-cover-btn" htmlFor="meta-cover-input">
            <IconImage /> Cambiar portada
          </label>
          <input
            id="meta-cover-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleCoverFile}
            style={{ display: "none" }}
          />
        </div>

        {/* Form fields */}
        <form
          className="meta-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          <div className="meta-field">
            <label htmlFor="meta-title">Título</label>
            <input
              id="meta-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título de la canción"
              required
            />
          </div>

          <div className="meta-field">
            <label htmlFor="meta-artist">Artista</label>
            <input
              id="meta-artist"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Nombre del artista"
              required
            />
          </div>

          <div className="meta-field">
            <label htmlFor="meta-album">Álbum</label>
            <input
              id="meta-album"
              value={album}
              onChange={(e) => setAlbum(e.target.value)}
              placeholder="Nombre del álbum"
            />
          </div>

          <div className="meta-field-row">
            <div className="meta-field meta-field-sm">
              <label htmlFor="meta-year">Año</label>
              <input
                id="meta-year"
                type="number"
                min={1900}
                max={2099}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="Año"
              />
            </div>
            <div className="meta-field meta-field-sm">
              <label htmlFor="meta-tracknum">Nº pista</label>
              <input
                id="meta-tracknum"
                type="number"
                min={1}
                max={999}
                value={trackNumber}
                onChange={(e) => setTrackNumber(e.target.value)}
                placeholder="Nº"
              />
            </div>
          </div>

          {/* Feedback */}
          {error && <p className="meta-error">{error}</p>}
          {success && <p className="meta-success">Metadatos guardados correctamente.</p>}

          {/* Actions */}
          <div className="meta-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={saving || !title.trim()}>
              {saving ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
