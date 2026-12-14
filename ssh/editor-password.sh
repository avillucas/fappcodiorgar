#!/usr/bin/env bash
# Define la contraseña de vinculación del editor por voz.
#
#   ./ssh/editor-password.sh           -> guarda el hash en .env y reinicia php-fpm (local)
#   ./ssh/editor-password.sh --github  -> carga el hash como GitHub Secret EDITOR_PASSWORD_HASH
#
# La contraseña no se muestra ni se guarda: sólo su hash bcrypt.

set -euo pipefail
cd "$(dirname "$0")/.."

target="${1:-local}"

read -r -s -p 'Nueva contraseña de vinculación: ' pass; echo
read -r -s -p 'Repetila: ' pass2; echo

if [ -z "$pass" ]; then
  echo 'La contraseña no puede estar vacía.' >&2; exit 1
fi
if [ "$pass" != "$pass2" ]; then
  echo 'Las contraseñas no coinciden.' >&2; exit 1
fi
if [ "${#pass}" -lt 10 ]; then
  echo 'Usá al menos 10 caracteres.' >&2; exit 1
fi

echo 'Generando hash bcrypt...'
hash="$(PASS="$pass" docker run --rm -e PASS php:8.4-cli \
  php -r 'echo password_hash(getenv("PASS"), PASSWORD_DEFAULT);')"
unset pass pass2

if [[ ! "$hash" =~ ^\$2y\$[0-9]{2}\$[./A-Za-z0-9]{53}$ ]]; then
  echo 'No se pudo generar el hash (¿Docker está corriendo?).' >&2; exit 1
fi

if [ "$target" = "--github" ]; then
  printf '%s' "$hash" | gh secret set EDITOR_PASSWORD_HASH
  echo 'Listo: EDITOR_PASSWORD_HASH cargado en GitHub. Desplegá para aplicarlo.'
  exit 0
fi

touch .env
if grep -q '^EDITOR_PASSWORD_HASH=' .env; then
  # Reemplazo sin sed: el hash tiene "$" y "/" y no debe interpretarse.
  HASH="$hash" python3 - <<'EOF'
import os, re
path = '.env'
lines = open(path).read().splitlines(keepends=True)
with open(path, 'w') as f:
    for line in lines:
        if re.match(r'EDITOR_PASSWORD_HASH=', line):
            line = "EDITOR_PASSWORD_HASH='" + os.environ['HASH'] + "'\n"
        f.write(line)
EOF
else
  printf "EDITOR_PASSWORD_HASH='%s'\n" "$hash" >> .env
fi
echo 'Hash guardado en .env.'

if docker compose ps --services --status running 2>/dev/null | grep -qx php-fpm; then
  docker compose up -d --force-recreate php-fpm >/dev/null 2>&1
  echo 'php-fpm reiniciado con la nueva contraseña.'
else
  echo 'Levantá el entorno con ./ssh/deploy-local.sh para aplicarla.'
fi
echo 'Ahora vinculá el dispositivo en http://localhost:8080/editor/ con esa contraseña.'
