import { useEffect } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { setEq, usePlayer, volumeWorks } from '../player'
import { bandLabel, dbLabel, eqFromPreset, eqWithBand, eqWithPreamp, EQ_BANDS, EQ_LIMIT, EQ_PRESETS } from '../eq'

/**
 * The equaliser, like the one in Orbit's Sound panel on the computer: switch it on, pick a preset,
 * or drag the ten bands (and the preamp) to make your own.
 */
export function Equaliser() {
  const eq = usePlayer((s) => s.eq)
  return (
    <div className="eq" data-eq>
      <label className="switch-row">
        <span className="grow">
          <strong>Equaliser</strong>
          <span className="faint small">{eq.on ? (eq.preset === 'custom' ? 'Your own sound.' : `${EQ_PRESETS.find((p) => p.id === eq.preset)?.label ?? 'Flat'}.`) : 'Off: songs play as they are.'}</span>
        </span>
        <input type="checkbox" className="switch" checked={eq.on} onChange={(e) => setEq({ ...eq, on: e.target.checked })} data-eq-on aria-label="Equaliser" />
      </label>
      <div className="eq-presets" data-eq-presets>
        {eq.preset === 'custom' && <button className="eq-preset on">Custom</button>}
        {EQ_PRESETS.map((p) => (
          <button key={p.id} className={`eq-preset ${eq.on && eq.preset === p.id ? 'on' : ''}`} onClick={() => setEq(eqFromPreset(p.id))} data-eq-preset={p.id}>
            {p.label}
          </button>
        ))}
      </div>
      <div className={`eq-bands ${eq.on ? '' : 'off'}`} data-eq-bands>
        <Band label="Pre" value={eq.preamp} onChange={(v) => setEq(eqWithPreamp(eq, v))} title="Preamp" />
        <span className="eq-gap" />
        {EQ_BANDS.map((hz, i) => (
          <Band key={hz} label={bandLabel(hz)} value={eq.bands[i] ?? 0} onChange={(v) => setEq(eqWithBand(eq, i, v))} title={hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`} />
        ))}
      </div>
      <div className="eq-foot">
        <span className="faint small">Drag a band up or down to make your own. Double-tap one to put it back to 0.</span>
        <button className="btn" onClick={() => setEq({ ...eqFromPreset('flat'), on: eq.on })} data-eq-reset>
          <RotateCcw size={16} /> Flat
        </button>
      </div>
      {!volumeWorks && eq.on && <p className="faint small">On iPhone the sound goes through the equaliser. If the music stops when you lock the screen, turn it off.</p>}
    </div>
  )
}

function Band({ label, value, onChange, title }: { label: string; value: number; onChange: (v: number) => void; title: string }) {
  return (
    <label className="eq-band">
      <em>{dbLabel(value)}</em>
      <input
        type="range"
        min={-EQ_LIMIT}
        max={EQ_LIMIT}
        step={0.5}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(0)}
        aria-label={`${title} level`}
      />
      <span>{label}</span>
    </label>
  )
}

/** The equaliser as a sheet over the player. */
export function EqualiserSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Equaliser" onClick={(e) => e.stopPropagation()} data-eq-sheet>
        <div className="sheet-head">
          <span className="song-text">
            <strong>Sound</strong>
          </span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <Equaliser />
      </div>
    </div>
  )
}
