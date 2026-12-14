import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, EditorSettings } from '../lib/settings';
import { linkDevice, unlinkDevice } from '../lib/editorSession';

interface Props {
  open: boolean;
  linked: boolean;
  settings: EditorSettings;
  onLinkedChange: (linked: boolean) => void;
  onSave: (settings: EditorSettings) => void;
  onClose: () => void;
}

/**
 * Configuración del editor (para el equipo técnico, una sola vez por dispositivo).
 * No pide ni guarda claves: la contraseña de vinculación se envía al servidor,
 * que responde con una cookie HttpOnly. Las claves viven sólo en el servidor.
 */
export const SettingsDialog: React.FC<Props> = ({ open, linked, settings, onLinkedChange, onSave, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<EditorSettings>(settings);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setDraft(settings);
      setPassword('');
      setResult('');
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, settings]);

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult('Vinculando...');
    try {
      await linkDevice(password);
      setPassword('');
      setResult('Dispositivo vinculado.');
      onLinkedChange(true);
    } catch (err) {
      setResult((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    if (!window.confirm('¿Desvincular este dispositivo del editor?')) return;
    setBusy(true);
    try {
      await unlinkDevice();
      setResult('Dispositivo desvinculado.');
      onLinkedChange(false);
    } catch (err) {
      setResult((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof EditorSettings, label: string, hint: string) => (
    <div className="field">
      <label htmlFor={`cfg-${key}`}>{label}</label>
      <input
        id={`cfg-${key}`}
        type="text"
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        aria-describedby={`cfg-${key}-hint`}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      <p id={`cfg-${key}-hint`} className="hint">{hint}</p>
    </div>
  );

  return (
    <dialog ref={dialogRef} className="settings" aria-labelledby="settings-title" onClose={onClose} onCancel={onClose}>
      <h2 id="settings-title">Configuración del editor</h2>
      <p className="hint">Para el equipo técnico. Las claves de Gemini y del blog están sólo en el servidor: acá no se carga ninguna.</p>

      <section aria-labelledby="link-title">
        <h3 id="link-title">Vinculación del dispositivo</h3>
        {linked ? (
          <>
            <p>Este dispositivo está vinculado al editor.</p>
            <div className="actions">
              <button type="button" className="danger" onClick={handleUnlink} disabled={busy}>
                Desvincular este dispositivo
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleLink}>
            <div className="field">
              <label htmlFor="cfg-password">Contraseña de vinculación</label>
              <input
                id="cfg-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-describedby="cfg-password-hint"
                autoComplete="current-password"
                required
              />
              <p id="cfg-password-hint" className="hint">
                Se usa una sola vez: el servidor deja este dispositivo vinculado por 180 días. La contraseña no se guarda.
              </p>
            </div>
            <div className="actions">
              <button type="submit" className="primary" disabled={busy}>Vincular dispositivo</button>
            </div>
          </form>
        )}
        <p role="status" aria-live="polite" className="test-result">{result}</p>
      </section>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
        aria-labelledby="prefs-title"
      >
        <h3 id="prefs-title">Preferencias de voz</h3>
        {field('voiceName', 'Voz de Gemini', `Nombre de una voz prediseñada, por ejemplo ${DEFAULT_SETTINGS.voiceName}.`)}
        {field('languageCode', 'Código de idioma de la voz (opcional)', 'Por ejemplo es-US. Dejalo vacío para que el modelo lo detecte solo.')}
        {field('apiBaseUrl', 'URL base de la API del blog', 'Normalmente /api/v1/blog (mismo sitio).')}
        <div className="actions">
          <button type="submit" className="primary">Guardar preferencias</button>
          <button type="button" onClick={onClose}>Cerrar</button>
        </div>
      </form>
    </dialog>
  );
};
