import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, EditorSettings } from '../lib/settings';

interface Props {
  open: boolean;
  settings: EditorSettings;
  onSave: (settings: EditorSettings) => void;
  onClear: () => void;
  onClose: () => void;
}

type FieldKey = keyof EditorSettings;

const FIELDS: { key: FieldKey; label: string; hint: string; secret?: boolean; type?: string }[] = [
  { key: 'geminiApiKey', label: 'Clave de la API de Gemini (GEMINI_API_KEY)', hint: 'Clave de Google AI Studio de la cuenta de Silvio. Se guarda sólo en este dispositivo.', secret: true },
  { key: 'blogApiToken', label: 'Token de la API del blog (BLOG_API_TOKEN)', hint: 'El mismo valor cargado en el servidor. Se guarda sólo en este dispositivo.', secret: true },
  { key: 'apiBaseUrl', label: 'URL base de la API del blog', hint: 'Normalmente /api/v1/blog (mismo sitio).', type: 'text' },
  { key: 'model', label: 'Modelo de Gemini Live', hint: `Por defecto ${DEFAULT_SETTINGS.model}.` },
  { key: 'voiceName', label: 'Voz de Gemini', hint: `Nombre de una voz prediseñada, por ejemplo ${DEFAULT_SETTINGS.voiceName}.` },
  { key: 'languageCode', label: 'Código de idioma de la voz (opcional)', hint: 'Por ejemplo es-US. Dejalo vacío para que el modelo lo detecte solo.' },
];

/** Verifica el token sin modificar nada: PUT a un id inexistente debe dar 404 (token válido) o 401. */
async function testBlogToken(s: EditorSettings): Promise<string> {
  const base = s.apiBaseUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/prueba-de-token-editor-inexistente`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${s.blogApiToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (res.status === 404) return 'Conexión correcta: la API del blog acepta el token.';
    if (res.status === 401) return 'La API del blog rechazó el token. Revisalo.';
    return `La API del blog respondió HTTP ${res.status}. Revisá la URL base.`;
  } catch {
    return 'No se pudo conectar con la API del blog. Revisá la URL base y la conexión.';
  }
}

export const SettingsDialog: React.FC<Props> = ({ open, settings, onSave, onClear, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<EditorSettings>(settings);
  const [showSecrets, setShowSecrets] = useState(false);
  const [testResult, setTestResult] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setDraft(settings);
      setTestResult('');
      setShowSecrets(false);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, settings]);

  const update = (key: FieldKey) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
  };

  return (
    <dialog ref={dialogRef} className="settings" aria-labelledby="settings-title" onClose={onClose} onCancel={onClose}>
      <form onSubmit={handleSubmit}>
        <h2 id="settings-title">Configuración del editor</h2>
        <p className="hint">Para el equipo técnico. Se carga una sola vez en este dispositivo.</p>

        {FIELDS.map(({ key, label, hint, secret, type }) => (
          <div className="field" key={key}>
            <label htmlFor={`cfg-${key}`}>{label}</label>
            <input
              id={`cfg-${key}`}
              type={secret && !showSecrets ? 'password' : type || 'text'}
              value={draft[key]}
              onChange={update(key)}
              aria-describedby={`cfg-${key}-hint`}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              required={key !== 'languageCode'}
            />
            <p id={`cfg-${key}-hint`} className="hint">{hint}</p>
          </div>
        ))}

        <div className="field checkbox">
          <input id="cfg-show" type="checkbox" checked={showSecrets} onChange={(e) => setShowSecrets(e.target.checked)} />
          <label htmlFor="cfg-show">Mostrar claves</label>
        </div>

        <div className="actions">
          <button type="submit" className="primary">Guardar</button>
          <button type="button" onClick={async () => { setTestResult('Probando...'); setTestResult(await testBlogToken(draft)); }}>
            Probar token del blog
          </button>
          <button type="button" onClick={onClose}>Cancelar</button>
        </div>
        <p role="status" aria-live="polite" className="test-result">{testResult}</p>

        <div className="actions danger-zone">
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (window.confirm('¿Borrar las claves y la configuración de este dispositivo?')) onClear();
            }}
          >
            Borrar configuración de este dispositivo
          </button>
        </div>
      </form>
    </dialog>
  );
};
