#!/usr/bin/env node
// Aplica un evento repository_dispatch (type: blog-crud) a public/data/posts.json.
//
// Uso: node scripts/blog-apply.mjs <evento.json> [posts.json]
//   <evento.json>: el archivo de $GITHUB_EVENT_PATH (o sólo su client_payload)
//   client_payload: { action: "create" | "update" | "delete", post, id }
//
// Vuelve a validar el payload (defensa en profundidad: la API ya validó) y
// escribe el JSON de forma atómica (archivo temporal + rename).
// Sale con código 0 y "changed=true|false" en stdout; ≠0 si el payload es inválido.

import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

const STATUSES = ['borrador', 'publicado', 'oculto'];
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const [eventPath, postsPath = 'public/data/posts.json'] = process.argv.slice(2);
if (!eventPath) {
  console.error('Uso: node scripts/blog-apply.mjs <evento.json> [posts.json]');
  process.exit(2);
}

function die(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function normalizePost(post, id) {
  if (!post || typeof post !== 'object' || Array.isArray(post)) die('client_payload.post debe ser un objeto.');
  for (const field of ['title', 'header', 'markdown_content']) {
    if (typeof post[field] !== 'string' || post[field].trim() === '') die(`'${field}' es requerido.`);
  }
  const date = post.date ?? new Date().toISOString().slice(0, 10);
  if (!isValidDate(date)) die("'date' debe tener formato YYYY-MM-DD.");
  const featured_image = post.featured_image ?? '';
  if (typeof featured_image !== 'string' || (featured_image !== '' && !/^(https?:\/\/|\/)/i.test(featured_image))) {
    die("'featured_image' debe ser una URL http(s) o ruta absoluta.");
  }
  const status = post.status ?? 'publicado';
  if (!STATUSES.includes(status)) die(`'status' debe ser uno de: ${STATUSES.join(', ')}.`);

  // Sólo se persisten los campos del contrato.
  return {
    id,
    title: post.title.trim(),
    date,
    header: post.header.trim(),
    featured_image,
    status,
    markdown_content: post.markdown_content,
  };
}

const event = JSON.parse(readFileSync(eventPath, 'utf8'));
const payload = event.client_payload ?? event;
const { action } = payload;
const id = payload.id ?? payload.post?.id;

if (!['create', 'update', 'delete'].includes(action)) die(`Acción desconocida: ${action}`);
if (typeof id !== 'string' || id.length > 120 || !ID_PATTERN.test(id)) die(`id inválido: ${id}`);

const posts = existsSync(postsPath) ? JSON.parse(readFileSync(postsPath, 'utf8')) : [];
if (!Array.isArray(posts)) die(`${postsPath} no contiene un array.`);

const index = posts.findIndex((p) => p && p.id === id);
let next;

switch (action) {
  case 'create':
    if (index !== -1) die(`Ya existe un post con id '${id}'.`);
    next = [...posts, normalizePost(payload.post, id)];
    break;
  case 'update':
    if (index === -1) die(`No existe un post con id '${id}'.`);
    next = posts.map((p, i) => (i === index ? normalizePost({ ...p, ...payload.post }, id) : p));
    break;
  case 'delete':
    if (index === -1) {
      // Idempotente: un delete repetido no debe romper el pipeline.
      console.log('changed=false');
      process.exit(0);
    }
    next = posts.filter((_, i) => i !== index);
    break;
}

// Más recientes primero; a igual fecha, orden estable por id.
next.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.id).localeCompare(String(b.id)));

const tmp = `${postsPath}.tmp-${process.pid}`;
writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
renameSync(tmp, postsPath);
console.log(`Post '${id}': ${action} aplicado (${next.length} posts).`);
console.log('changed=true');
