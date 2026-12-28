import { useState } from "react";
import { IconX, IconSliders } from "../Icons";
import type { EqSettings } from "../types";

interface EqualizerModalProps {
  open: boolean;
  eq: EqSettings;
  onChange: (patch: Partial<EqSettings>) => void;
  onClose: () => void;
}

const BAND_LABELS = ["32", "64", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
const BAND_UNITS = ["Hz", "Hz", "Hz", "Hz", "Hz", "kHz", "kHz", "kHz", "kHz", "kHz"];

const PRESETS: Record<string, number[]> = {
  Plano: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Rock: [5, 4, 3, 1, -1, 2, 4, 5, 5, 4],
  Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 0, 1],
  Acústico: [3, 3, 1, 0, -1, -1, 1, 3, 4, 4],
  Noche: [-2, -1, 0, 2, 3, 2, 0, -1, -2, -3],
  Bajos: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
};

const MIN_DB = -12;
const MAX_DB = 12;

export function EqualizerModal({ open, eq, onChange, onClose }: EqualizerModalProps) {
  const [preset, setPreset] = useState<string>("Plano");

  if (!open) return null;

  const applyPreset = (name: string) => {
    const bands = PRESETS[name];
    if (bands) {
      setPreset(name);
      onChange({ bands: [...bands] });
    }
  };

  const resetAll = () => {
    setPreset("Plano");
    onChange({
      enabled: false,
      bands: PRESETS["Plano"].slice(),
      bassBoost: 0,
      speed: 1,
      pitchPreserve: true,
      slowedReverb: false,
      crossfadeSecs: 0,
      replayGainEnabled: false,
    });
  };

  const handleBand = (index: number, value: number) => {
    const newBands = [...eq.bands];
    newBands[index] = value;
    onChange({ bands: newBands });
    setPreset("");
  };

  const toggleSlowedReverb = () => {
    if (!eq.slowedReverb) {
      onChange({ slowedReverb: true, speed: 0.85 });
    } else {
      onChange({ slowedReverb: false, speed: 1 });
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Ecualizador">
      <div className="modal-box eq-modal" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3 className="modal-icon-title">
            <IconSliders /> Ecualizador
          </h3>
          <button className="sheet-close" onClick={onClose} aria-label="Cerrar ecualizador">
            <IconX />
          </button>
        </div>

        {/* Enable / Disable */}
        <div className="eq-toggle-row">
          <span className="eq-toggle-label">Ecualizador</span>
          <button
            className={`toggle-pill${eq.enabled ? " on" : ""}`}
            onClick={() => onChange({ enabled: !eq.enabled })}
            aria-pressed={eq.enabled}
            aria-label="Activar o desactivar ecualizador"
          />
        </div>

        {/* Presets */}
        <div className="eq-presets">
          <span className="settings-label">Preajustes</span>
          <div className="eq-preset-buttons">
            {Object.keys(PRESETS).map((name) => (
              <button
                key={name}
                className={`eq-preset-btn${preset === name ? " active" : ""}`}
                onClick={() => applyPreset(name)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        {/* EQ Bands */}
        <div className="eq-bands-section">
          <span className="settings-label">Bandas</span>
          <div className="eq-bands-grid">
            {eq.bands.map((db, i) => (
              <div key={i} className="eq-band-col">
                <input
                  type="range"
                  className="slider eq-band-slider"
                  min={MIN_DB}
                  max={MAX_DB}
                  step={1}
                  value={db}
                  style={{ "--fill": `${((db - MIN_DB) / (MAX_DB - MIN_DB)) * 100}%` } as React.CSSProperties}
                  onChange={(e) => handleBand(i, Number(e.target.value))}
                  aria-label={`${BAND_LABELS[i]} ${BAND_UNITS[i]}: ${db > 0 ? "+" : ""}${db} dB`}
                />
                <span className="eq-db-value">{db > 0 ? "+" : ""}{db}</span>
                <span className="eq-band-label">
                  {BAND_LABELS[i]}
                  <small>{BAND_UNITS[i]}</small>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bass Boost */}
        <div className="eq-slider-row">
          <label htmlFor="eq-bass" className="eq-slider-label">
            Refuerzo de graves
          </label>
          <input
            id="eq-bass"
            type="range"
            className="slider"
            min={0}
            max={100}
            step={1}
            value={eq.bassBoost}
            style={{ "--fill": `${eq.bassBoost}%` } as React.CSSProperties}
            onChange={(e) => onChange({ bassBoost: Number(e.target.value) })}
          />
          <span className="eq-slider-value">{eq.bassBoost}%</span>
        </div>

        {/* Speed */}
        <div className="eq-slider-row">
          <label htmlFor="eq-speed" className="eq-slider-label">Velocidad</label>
          <input
            id="eq-speed"
            type="range"
            className="slider"
            min={0.75}
            max={1.5}
            step={0.05}
            value={eq.speed}
            style={{ "--fill": `${((eq.speed - 0.75) / 0.75) * 100}%` } as React.CSSProperties}
            onChange={(e) => onChange({ speed: Number(e.target.value), slowedReverb: false })}
          />
          <span className="eq-slider-value">{eq.speed.toFixed(2)}×</span>
        </div>

        {/* Slowed + Reverb toggle */}
        <div className="eq-toggle-row">
          <span className="eq-toggle-label">Slowed + Reverb</span>
          <button
            className={`toggle-pill${eq.slowedReverb ? " on" : ""}`}
            onClick={toggleSlowedReverb}
            aria-pressed={eq.slowedReverb}
            aria-label="Activar modo Slowed + Reverb"
          />
        </div>

        {/* Crossfade */}
        <div className="eq-slider-row">
          <label htmlFor="eq-crossfade" className="eq-slider-label">
            Transición entre canciones
          </label>
          <input
            id="eq-crossfade"
            type="range"
            className="slider"
            min={0}
            max={12}
            step={1}
            value={eq.crossfadeSecs}
            style={{ "--fill": `${(eq.crossfadeSecs / 12) * 100}%` } as React.CSSProperties}
            onChange={(e) => onChange({ crossfadeSecs: Number(e.target.value) })}
          />
          <span className="eq-slider-value">{eq.crossfadeSecs} s</span>
        </div>

        {/* ReplayGain */}
        <div className="eq-toggle-row">
          <span className="eq-toggle-label">Normalizar volumen automáticamente</span>
          <button
            className={`toggle-pill${eq.replayGainEnabled ? " on" : ""}`}
            onClick={() => onChange({ replayGainEnabled: !eq.replayGainEnabled })}
            aria-pressed={eq.replayGainEnabled}
            aria-label="Normalizar volumen automáticamente con ReplayGain"
          />
        </div>

        {/* Reset */}
        <div className="eq-reset-row">
          <button className="btn-secondary" onClick={resetAll}>
            Restablecer todo
          </button>
        </div>
      </div>
    </div>
  );
}
