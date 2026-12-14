<?php
/**
 * Puente de la API del blog de FAPPCODI: /api/v1/blog
 *
 *   GET    /api/v1/blog        listBlogPosts    -> 200 [Post]
 *   GET    /api/v1/blog/{id}   getBlogPostById  -> 200 Post | 404
 *   POST   /api/v1/blog        createBlogPost   -> 201 Post | 400 | 401
 *   PUT    /api/v1/blog/{id}   updateBlogPost   -> 200 Post | 400 | 401 | 404
 *   DELETE /api/v1/blog/{id}   deleteBlogPost   -> 200 {success,message} | 401 | 404
 *
 * Persistencia: /data/posts.json en el propio servidor (DonWeb/Ferozo).
 * Las mutaciones escriben ese archivo con bloqueo exclusivo (flock) y
 * reemplazo atómico (archivo temporal + rename), así los lectores nunca ven
 * un JSON a medio escribir. El despliegue por FTP excluye data/posts.json
 * para no pisarlo ni borrarlo: el archivo vive sólo en el servidor.
 *
 * Secretos (nunca en variables VITE_* ni en el bundle):
 *   BLOG_API_TOKEN, BLOG_API_TOKEN_PREVIOUS (opcional)
 * Se leen de variables de entorno o, si no existen (hosting compartido),
 * del archivo config.local.php que genera el workflow al desplegar.
 */

declare(strict_types=1);

const BLOG_STATUSES = ['borrador', 'publicado', 'oculto'];
const BLOG_ID_PATTERN = '/^[a-z0-9]+(?:-[a-z0-9]+)*$/';
const BLOG_MAX_BODY_BYTES = 512 * 1024;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function respond(int $status, $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $error, string $message): void
{
    respond($status, ['error' => $error, 'message' => $message]);
}

function config(string $key): string
{
    static $file = null;
    $value = getenv($key);
    if (is_string($value) && $value !== '') {
        return $value;
    }
    if ($file === null) {
        $path = __DIR__ . '/config.local.php';
        $file = is_file($path) ? (array) require $path : [];
    }
    return isset($file[$key]) ? (string) $file[$key] : '';
}

function posts_path(): string
{
    $custom = config('BLOG_POSTS_PATH');
    return $custom !== '' ? $custom : dirname(__DIR__, 3) . '/data/posts.json';
}

/** @return array<int, array<string, mixed>> */
function decode_posts(string $json): array
{
    if (trim($json) === '') {
        return [];
    }
    $data = json_decode($json, true);
    if (!is_array($data)) {
        fail(500, 'Internal Server Error', 'posts.json no es un JSON válido.');
    }
    return array_values(array_filter($data, 'is_array'));
}

/** @return array<int, array<string, mixed>> */
function load_posts(): array
{
    $path = posts_path();
    return is_file($path) ? decode_posts((string) file_get_contents($path)) : [];
}

/**
 * Lee, modifica y guarda posts.json de forma exclusiva y atómica.
 * $change recibe la lista actual y devuelve [listaNueva, resultado]; puede
 * cortar con fail() (p. ej. 404) y en ese caso no se escribe nada.
 */
function mutate_posts(callable $change)
{
    $path = posts_path();
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
        fail(500, 'Internal Server Error', 'No existe el directorio de datos del blog.');
    }

    $lock = @fopen($path . '.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        fail(500, 'Internal Server Error', 'No se pudo bloquear posts.json (revisá permisos de escritura en data/).');
    }

    try {
        $posts = is_file($path) ? decode_posts((string) file_get_contents($path)) : [];
        [$next, $result] = $change($posts);

        // Más recientes primero; a igual fecha, orden estable por id.
        usort($next, fn ($a, $b) => strcmp((string) $b['date'], (string) $a['date']) ?: strcmp((string) $a['id'], (string) $b['id']));

        $json = json_encode(array_values($next), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
        $tmp = $path . '.tmp-' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $json) !== strlen($json) || !@chmod($tmp, 0644) || !@rename($tmp, $path)) {
            @unlink($tmp);
            fail(500, 'Internal Server Error', 'No se pudo guardar posts.json (revisá permisos de escritura en data/).');
        }
        return $result;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function find_post(array $posts, string $id): ?array
{
    foreach ($posts as $post) {
        if (($post['id'] ?? null) === $id) {
            return $post;
        }
    }
    return null;
}

function authorization_header(): string
{
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        return (string) $_SERVER['HTTP_AUTHORIZATION'];
    }
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        return (string) $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp($name, 'Authorization') === 0) {
                return (string) $value;
            }
        }
    }
    return '';
}

/** Valida el Bearer token en tiempo constante. Corta con 401 si no coincide. */
function require_auth(): void
{
    $current = config('BLOG_API_TOKEN');
    if ($current === '') {
        fail(500, 'Internal Server Error', 'BLOG_API_TOKEN no está configurado en el servidor.');
    }

    if (!preg_match('/^Bearer\s+(\S+)\s*$/i', authorization_header(), $m)) {
        fail(401, 'Unauthorized', 'Falta el encabezado Authorization: Bearer <TOKEN>.');
    }
    $provided = $m[1];

    // Se evalúan ambos tokens siempre para no filtrar por tiempo cuál coincidió.
    $valid = hash_equals($current, $provided);
    $previous = config('BLOG_API_TOKEN_PREVIOUS');
    if ($previous !== '') {
        $valid = hash_equals($previous, $provided) || $valid;
    }

    if (!$valid) {
        fail(401, 'Unauthorized', 'Token inválido.');
    }
}

function read_json_body(): array
{
    $raw = file_get_contents('php://input', false, null, 0, BLOG_MAX_BODY_BYTES + 1);
    if ($raw === false || $raw === '') {
        fail(400, 'Bad Request', 'El cuerpo de la petición debe ser un objeto JSON.');
    }
    if (strlen($raw) > BLOG_MAX_BODY_BYTES) {
        fail(400, 'Bad Request', 'El cuerpo de la petición supera el tamaño máximo (512 KB).');
    }
    $data = json_decode($raw, true);
    if (!is_array($data) || ($data !== [] && array_keys($data) === range(0, count($data) - 1))) {
        fail(400, 'Bad Request', 'El cuerpo de la petición debe ser un objeto JSON válido.');
    }
    return $data;
}

function is_valid_date(string $date): bool
{
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
        return false;
    }
    [$y, $m, $d] = array_map('intval', explode('-', $date));
    return checkdate($m, $d, $y);
}

/**
 * Normaliza y valida un Post completo. Devuelve el post con los campos del
 * contrato (y sólo esos) o corta con 400 indicando todos los errores.
 */
function validate_post(array $input): array
{
    $errors = [];

    foreach (['title', 'header', 'markdown_content'] as $field) {
        if (!isset($input[$field]) || !is_string($input[$field]) || trim($input[$field]) === '') {
            $errors[] = "'$field' es requerido y debe ser un texto no vacío";
        }
    }

    $date = $input['date'] ?? date('Y-m-d');
    if (!is_string($date) || !is_valid_date($date)) {
        $errors[] = "'date' debe tener formato YYYY-MM-DD";
    }

    $image = $input['featured_image'] ?? '';
    if (!is_string($image)) {
        $errors[] = "'featured_image' debe ser un texto";
    } elseif ($image !== '' && !preg_match('#^(https?://|/)#i', $image)) {
        $errors[] = "'featured_image' debe ser una URL http(s) o una ruta absoluta";
    }

    $status = $input['status'] ?? 'publicado';
    if (!is_string($status) || !in_array($status, BLOG_STATUSES, true)) {
        $errors[] = "'status' debe ser uno de: " . implode(', ', BLOG_STATUSES);
    }

    if ($errors) {
        fail(400, 'Bad Request', 'Datos inválidos: ' . implode('; ', $errors) . '.');
    }

    return [
        'id' => (string) ($input['id'] ?? ''),
        'title' => trim($input['title']),
        'date' => $date,
        'header' => trim($input['header']),
        'featured_image' => $image,
        'status' => $status,
        'markdown_content' => $input['markdown_content'],
    ];
}

function slugify(string $text): string
{
    $ascii = function_exists('iconv') ? (string) @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $text) : $text;
    $slug = strtolower(preg_replace('/[^A-Za-z0-9]+/', '-', $ascii) ?? '');
    $slug = trim(substr(trim($slug, '-'), 0, 80), '-');
    return $slug !== '' ? $slug : 'post';
}

function unique_id(string $title, array $posts): string
{
    $base = slugify($title);
    $id = $base;
    while (find_post($posts, $id) !== null) {
        $id = $base . '-' . bin2hex(random_bytes(3));
    }
    return $id;
}

// ---------------------------------------------------------------------------
// Enrutamiento
// ---------------------------------------------------------------------------

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$id = isset($_GET['id']) ? trim((string) $_GET['id'], '/') : '';

if ($id !== '' && !preg_match(BLOG_ID_PATTERN, $id)) {
    fail(404, 'Not Found', 'No existe un post con ese id.');
}

switch ($method) {
    case 'GET':
        $posts = load_posts();
        if ($id === '') {
            respond(200, $posts);
        }
        $post = find_post($posts, $id);
        $post !== null ? respond(200, $post) : fail(404, 'Not Found', "No existe un post con id '$id'.");
        break;

    case 'POST':
        require_auth();
        if ($id !== '') {
            fail(400, 'Bad Request', 'Para crear un post usá POST /api/v1/blog sin id.');
        }
        $input = validate_post(read_json_body());
        $post = mutate_posts(function (array $posts) use ($input) {
            $input['id'] = unique_id($input['title'], $posts);
            return [array_merge($posts, [$input]), $input];
        });
        header('Location: /api/v1/blog/' . $post['id']);
        respond(201, $post);
        break;

    case 'PUT':
        require_auth();
        if ($id === '') {
            fail(400, 'Bad Request', 'Indicá el id: PUT /api/v1/blog/{id}.');
        }
        $changes = read_json_body();
        unset($changes['id']); // el id no se modifica
        $post = mutate_posts(function (array $posts) use ($id, $changes) {
            foreach ($posts as $i => $existing) {
                if (($existing['id'] ?? null) === $id) {
                    // Posts previos sin `status` se consideran publicados.
                    $updated = validate_post(array_merge(['status' => 'publicado'], $existing, $changes));
                    $updated['id'] = $id;
                    $posts[$i] = $updated;
                    return [$posts, $updated];
                }
            }
            fail(404, 'Not Found', "No existe un post con id '$id'.");
        });
        respond(200, $post);
        break;

    case 'DELETE':
        require_auth();
        if ($id === '') {
            fail(400, 'Bad Request', 'Indicá el id: DELETE /api/v1/blog/{id}.');
        }
        mutate_posts(function (array $posts) use ($id) {
            $remaining = array_values(array_filter($posts, fn ($p) => ($p['id'] ?? null) !== $id));
            if (count($remaining) === count($posts)) {
                fail(404, 'Not Found', "No existe un post con id '$id'.");
            }
            return [$remaining, null];
        });
        respond(200, ['success' => true, 'message' => 'Post eliminado exitosamente.']);
        break;

    default:
        header('Allow: GET, POST, PUT, DELETE');
        fail(405, 'Method Not Allowed', "Método $method no soportado.");
}
