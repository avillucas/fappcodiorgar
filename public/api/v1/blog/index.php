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
 * Autenticación de POST/PUT/DELETE (ver api/lib/bootstrap.php):
 *   - Authorization: Bearer <BLOG_API_TOKEN> (o BLOG_API_TOKEN_PREVIOUS), o
 *   - cookie de sesión del editor por voz (dispositivo vinculado).
 */

declare(strict_types=1);

const BLOG_STATUSES = ['borrador', 'publicado', 'oculto'];
const BLOG_ID_PATTERN = '/^[a-z0-9]+(?:-[a-z0-9]+)*$/';

require dirname(__DIR__, 2) . '/lib/bootstrap.php';

// ---------------------------------------------------------------------------
// Persistencia
// ---------------------------------------------------------------------------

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
