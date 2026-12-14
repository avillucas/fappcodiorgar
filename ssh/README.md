# Despliegue local

Estos comandos levantan la aplicacion con Docker Compose y PHP 8.4 FPM.

## Variables

El desarrollo local usa `VITE_GTM_ID=GTM-M45MJP52` desde `.env.local`. Tambien
puede sobrescribirse al ejecutar el script:

```sh
VITE_GTM_ID=GTM-XXXXXXX ./ssh/deploy-local.sh
```

## Iniciar

```sh
./ssh/deploy-local.sh
```

La aplicacion queda disponible en `http://localhost:8080`.

nginx (`web`) envía `/api/v1/blog` al contenedor `php-fpm` (PHP 8.4), que
escribe `public/data/posts.json` (ignorado por git). Token local por defecto:
`dev-local-token`. Si tu usuario no es 1000, definí `LOCAL_UID`/`LOCAL_GID` en `.env`.

```sh
curl -s http://localhost:8080/api/v1/blog
curl -s -X POST http://localhost:8080/api/v1/blog -H 'Authorization: Bearer dev-local-token' \
  -H 'Content-Type: application/json' -d '{"title":"t","header":"h","markdown_content":"m"}'
```

## Detener

```sh
./ssh/stop-local.sh
```

## Configurar produccion

Configura las credenciales FTP como secretos del repositorio. Estos comandos
solicitan cada valor sin guardarlo en el codigo:

```sh
gh secret set FTP_SERVER
gh secret set FTP_USERNAME
gh secret set FTP_PASSWORD
```

Para disparar el despliegue manual sobre `main`:

```sh
./ssh/deploy-production.sh
```

Tambien se ejecuta automaticamente con cada `git push` a `main`.

## API del blog (`/api/v1/blog`)

API PHP en `public/api/v1/blog/index.php` (se despliega con `dist/`).
`GET` es público; `POST`/`PUT`/`DELETE` exigen
`Authorization: Bearer <BLOG_API_TOKEN>`. Los posts se guardan en
`data/posts.json` **en el servidor de DonWeb** (con bloqueo y escritura
atómica) y se ven al instante. El deploy excluye ese archivo
(`mirror -x '^data/posts\.json'`), así que nunca lo pisa ni lo borra.

> No hay copia en git: hacé backup de `data/posts.json` por FTP o con los
> backups del hosting. La carpeta `data/` debe ser escribible por PHP.

Secretos del repositorio:

```sh
gh secret set BLOG_API_TOKEN            # p. ej.: openssl rand -hex 32
gh secret set BLOG_API_TOKEN_PREVIOUS   # opcional, sólo durante una rotación
```

El workflow genera `api/v1/blog/config.local.php` con esos valores al
desplegar (bloqueado por `.htaccess`, fuera de git y del bundle).

Rotar el token sin corte: copiar el token actual a `BLOG_API_TOKEN_PREVIOUS`,
cargar uno nuevo en `BLOG_API_TOKEN`, desplegar, migrar los clientes y luego
vaciar `BLOG_API_TOKEN_PREVIOUS` y volver a desplegar.
