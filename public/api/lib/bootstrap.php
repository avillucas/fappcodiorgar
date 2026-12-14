<?php
/**
 * Utilidades comunes de la API de FAPPCODI (/api/v1/*).
 *
 * Secretos: SÓLO en el servidor. Se leen de variables de entorno o, en el
 * hosting compartido de DonWeb (sin variables propias), de api/config.local.php,
 * que genera el workflow de GitHub Actions a partir de los GitHub Secrets.
 * Nunca se envían al navegador ni se definen como VITE_*.
 *
 *   BLOG_API_TOKEN, BLOG_API_TOKEN_PREVIOUS   Bearer de la API del blog
 *   GEMINI_API_KEY                            clave de Gemini (cuenta de Silvio)
 *   EDITOR_PASSWORD_HASH                      hash bcrypt de la contraseña de vinculación
 *   EDITOR_SESSION_SECRET                     clave HMAC de la cookie de sesión del editor
 *   EDITOR_GEMINI_MODEL                       modelo de Gemini Live (no secreto)
 */

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

const EDITOR_COOKIE = 'fappcodi_editor';
const EDITOR_SESSION_DAYS = 180;
/** Encabezado obligatorio en peticiones del editor: fuerza preflight CORS y frena CSRF. */
const EDITOR_REQUEST_HEADER = 'HTTP_X_EDITOR_REQUEST';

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
        $path = dirname(__DIR__) . '/config.local.php';
        $file = is_file($path) ? (array) require $path : [];
    }
    return isset($file[$key]) ? (string) $file[$key] : '';
}

function read_json_body(int $maxBytes = 512 * 1024): array
{
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false || $raw === '') {
        fail(400, 'Bad Request', 'El cuerpo de la petición debe ser un objeto JSON.');
    }
    if (strlen($raw) > $maxBytes) {
        fail(400, 'Bad Request', 'El cuerpo de la petición supera el tamaño máximo.');
    }
    $data = json_decode($raw, true);
    if (!is_array($data) || ($data !== [] && array_keys($data) === range(0, count($data) - 1))) {
        fail(400, 'Bad Request', 'El cuerpo de la petición debe ser un objeto JSON válido.');
    }
    return $data;
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || (($_SERVER['SERVER_PORT'] ?? '') === '443');
}

// ---------------------------------------------------------------------------
// Bearer token (integraciones / agentes externos)
// ---------------------------------------------------------------------------

function authorization_header(): string
{
    foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION'] as $key) {
        if (!empty($_SERVER[$key])) {
            return (string) $_SERVER[$key];
        }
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

function bearer_is_valid(string $header): bool
{
    $current = config('BLOG_API_TOKEN');
    if ($current === '' || !preg_match('/^Bearer\s+(\S+)\s*$/i', $header, $m)) {
        return false;
    }
    // Se evalúan ambos tokens siempre para no filtrar por tiempo cuál coincidió.
    $valid = hash_equals($current, $m[1]);
    $previous = config('BLOG_API_TOKEN_PREVIOUS');
    if ($previous !== '') {
        $valid = hash_equals($previous, $m[1]) || $valid;
    }
    return $valid;
}

function unauthorized(): void
{
    fail(401, 'Unauthorized', 'Acceso no autorizado al servicio de blog');
}

/**
 * Autoriza una mutación del blog con:
 *  - Authorization: Bearer <BLOG_API_TOKEN> (agentes / integraciones), o
 *  - la cookie de sesión del editor por voz (dispositivo vinculado).
 * Si llega un Bearer inválido NO se prueba la cookie: 401 inmediato.
 */
function require_auth(): void
{
    $header = authorization_header();
    if ($header !== '') {
        if (!bearer_is_valid($header)) {
            unauthorized();
        }
        return;
    }
    if (editor_session_valid()) {
        require_editor_request();
        return;
    }
    unauthorized();
}

// ---------------------------------------------------------------------------
// Sesión del editor por voz (cookie HttpOnly firmada, sin estado en servidor)
// ---------------------------------------------------------------------------

function editor_secret(): string
{
    $secret = config('EDITOR_SESSION_SECRET');
    return strlen($secret) >= 32 ? $secret : '';
}

function editor_sign(string $payload): string
{
    return hash_hmac('sha256', $payload, editor_secret());
}

/** Cookie: v1.<expira-unix>.<nonce>.<hmac>. Revocar todas = cambiar EDITOR_SESSION_SECRET. */
function editor_session_valid(): bool
{
    if (editor_secret() === '') {
        return false;
    }
    $cookie = (string) ($_COOKIE[EDITOR_COOKIE] ?? '');
    if (!preg_match('/^(v1\.(\d{10})\.([a-f0-9]{32}))\.([a-f0-9]{64})$/', $cookie, $m)) {
        return false;
    }
    return hash_equals(editor_sign($m[1]), $m[4]) && (int) $m[2] > time();
}

function editor_set_cookie(string $value, int $expires): void
{
    setcookie(EDITOR_COOKIE, $value, [
        'expires' => $expires,
        'path' => '/api/v1/',
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

function editor_start_session(): int
{
    $expires = time() + EDITOR_SESSION_DAYS * 86400;
    $payload = 'v1.' . $expires . '.' . bin2hex(random_bytes(16));
    editor_set_cookie($payload . '.' . editor_sign($payload), $expires);
    return $expires;
}

function editor_end_session(): void
{
    editor_set_cookie('', time() - 3600);
}

/** Anti-CSRF: encabezado propio obligatorio y, si el navegador manda Origin, mismo sitio. */
function require_editor_request(): void
{
    if (($_SERVER[EDITOR_REQUEST_HEADER] ?? '') !== '1') {
        fail(403, 'Forbidden', 'Petición del editor inválida.');
    }
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '') {
        $parts = parse_url($origin) ?: [];
        $originHost = strtolower(($parts['host'] ?? '') . (isset($parts['port']) ? ':' . $parts['port'] : ''));
        if ($originHost !== strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''))) {
            fail(403, 'Forbidden', 'Origen no permitido.');
        }
    }
}

function require_editor_session(): void
{
    require_editor_request();
    if (!editor_session_valid()) {
        fail(401, 'Unauthorized', 'Este dispositivo no está vinculado al editor o la sesión venció.');
    }
}

// ---------------------------------------------------------------------------
// Límite de intentos (contraseña del editor) por IP, en el tmp del servidor
// ---------------------------------------------------------------------------

function rate_limit_file(string $bucket): string
{
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    return rtrim(sys_get_temp_dir(), '/') . '/fappcodi-' . $bucket . '-' . hash('sha256', $ip . editor_secret()) . '.json';
}

function rate_limited(string $bucket, int $max, int $windowSeconds): bool
{
    $file = rate_limit_file($bucket);
    $data = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
    return is_array($data) && ($data['until'] ?? 0) > time() && ($data['count'] ?? 0) >= $max;
}

function rate_limit_hit(string $bucket, int $windowSeconds): void
{
    $file = rate_limit_file($bucket);
    $data = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
    if (!is_array($data) || ($data['until'] ?? 0) <= time()) {
        $data = ['count' => 0, 'until' => time() + $windowSeconds];
    }
    $data['count']++;
    @file_put_contents($file, json_encode($data), LOCK_EX);
}

function rate_limit_reset(string $bucket): void
{
    @unlink(rate_limit_file($bucket));
}
