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

Puente PHP en `public/api/v1/blog/index.php` (se despliega con `dist/`).
`GET` lee `/data/posts.json`; `POST`/`PUT`/`DELETE` exigen
`Authorization: Bearer <BLOG_API_TOKEN>` y disparan un `repository_dispatch`
(`blog-crud`). El workflow `.github/workflows/blog-dispatch.yml` actualiza
`public/data/posts.json`, hace commit en `main`, compila y redespliega
(el cambio se ve en 1-3 minutos).

Secretos del repositorio:

```sh
gh secret set BLOG_API_TOKEN            # p. ej.: openssl rand -hex 32
gh secret set BLOG_API_TOKEN_PREVIOUS   # opcional, sólo durante una rotación
gh secret set BLOG_GITHUB_PAT           # PAT fine-grained: este repo, Contents: Read and write
```

El workflow genera `api/v1/blog/config.local.php` con esos valores al
desplegar (bloqueado por `.htaccess`, fuera de git y del bundle).

Rotar el token sin corte: copiar el token actual a `BLOG_API_TOKEN_PREVIOUS`,
cargar uno nuevo en `BLOG_API_TOKEN`, desplegar, migrar los clientes y luego
vaciar `BLOG_API_TOKEN_PREVIOUS` y volver a desplegar.
