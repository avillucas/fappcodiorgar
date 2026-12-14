<?php
/**
 * Sesión del editor por voz y tokens efímeros de Gemini Live: /api/v1/editor
 *
 *   POST /api/v1/editor/login         {password}  -> 200 {authenticated, expiresAt} | 401 | 429
 *   GET  /api/v1/editor/session                   -> 200 {authenticated}
 *   POST /api/v1/editor/logout                    -> 200 {authenticated: false}
 *   POST /api/v1/editor/gemini-token              -> 200 {token, model, expireTime, newSessionExpireTime} | 401 | 502
 *
 * La GEMINI_API_KEY nunca sale del servidor: el navegador recibe un token
 * efímero (Gemini auth_tokens) válido para iniciar UNA sesión de Live en los
 * próximos 2 minutos y usable 30 minutos (reanudar la sesión no consume usos).
 * Todas las peticiones requieren el encabezado X-Editor-Request: 1.
 */

declare(strict_types=1);

require dirname(__DIR__, 2) . '/lib/bootstrap.php';

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_SECONDS = 900;
const TOKEN_TTL_SECONDS = 1800;
const TOKEN_NEW_SESSION_SECONDS = 120;

$action = (string) ($_GET['action'] ?? '');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

function editor_model(): string
{
    $model = config('EDITOR_GEMINI_MODEL') ?: 'gemini-4-live';
    return preg_match('#^[a-z0-9][a-z0-9.\-]*$#i', $model) ? $model : 'gemini-4-live';
}

function require_method(string $expected, string $method): void
{
    if ($method !== $expected) {
        header('Allow: ' . $expected);
        fail(405, 'Method Not Allowed', "Usá $expected.");
    }
}

/** Pide a Gemini un token efímero de un solo uso con la clave del servidor. */
function create_gemini_token(): array
{
    $apiKey = config('GEMINI_API_KEY');
    if ($apiKey === '') {
        fail(500, 'Internal Server Error', 'GEMINI_API_KEY no está configurada en el servidor.');
    }

    $now = time();
    $body = json_encode([
        'uses' => 1,
        'expireTime' => gmdate('Y-m-d\TH:i:s\Z', $now + TOKEN_TTL_SECONDS),
        'newSessionExpireTime' => gmdate('Y-m-d\TH:i:s\Z', $now + TOKEN_NEW_SESSION_SECONDS),
    ]);

    $base = rtrim(config('GEMINI_API_BASE_URL') ?: 'https://generativelanguage.googleapis.com', '/');
    $headers = ['Content-Type: application/json', 'x-goog-api-key: ' . $apiKey];

    if (function_exists('curl_init')) {
        $ch = curl_init("$base/v1beta/auth_tokens");
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
        ]);
        $raw = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
    } else {
        $raw = @file_get_contents("$base/v1beta/auth_tokens", false, stream_context_create(['http' => [
            'method' => 'POST',
            'header' => implode("\r\n", $headers),
            'content' => $body,
            'timeout' => 15,
            'ignore_errors' => true,
        ]]));
        $status = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s?/', $http_response_header[0], $m) ? (int) $m[1] : 0;
    }

    $data = is_string($raw) ? json_decode($raw, true) : null;
    if ($status !== 200 || !is_array($data) || empty($data['name'])) {
        // El detalle (que puede incluir el motivo de Google) sólo va al log del servidor.
        error_log('editor-api: auth_tokens devolvió HTTP ' . $status . ' ' . substr((string) $raw, 0, 300));
        $message = in_array($status, [400, 401, 403], true)
            ? 'Gemini rechazó la clave del servidor. El equipo técnico tiene que revisar GEMINI_API_KEY.'
            : ($status === 429 ? 'Se agotó la cuota de Gemini de la cuenta.' : 'No se pudo obtener acceso a Gemini. Probá de nuevo en un momento.');
        fail(502, 'Bad Gateway', $message);
    }

    return [
        'token' => (string) $data['name'],
        'model' => editor_model(),
        'expireTime' => $data['expireTime'] ?? gmdate('Y-m-d\TH:i:s\Z', $now + TOKEN_TTL_SECONDS),
        'newSessionExpireTime' => $data['newSessionExpireTime'] ?? gmdate('Y-m-d\TH:i:s\Z', $now + TOKEN_NEW_SESSION_SECONDS),
    ];
}

switch ($action) {
    case 'login':
        require_method('POST', $method);
        require_editor_request();
        $hash = config('EDITOR_PASSWORD_HASH');
        if ($hash === '' || editor_secret() === '') {
            fail(500, 'Internal Server Error', 'EDITOR_PASSWORD_HASH o EDITOR_SESSION_SECRET (mínimo 32 caracteres) no están configurados.');
        }
        if (rate_limited('login', LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECONDS)) {
            header('Retry-After: ' . LOGIN_WINDOW_SECONDS);
            fail(429, 'Too Many Requests', 'Demasiados intentos fallidos. Esperá 15 minutos.');
        }
        $password = read_json_body(4096)['password'] ?? '';
        if (!is_string($password) || $password === '' || !password_verify($password, $hash)) {
            rate_limit_hit('login', LOGIN_WINDOW_SECONDS);
            usleep(random_int(300000, 700000));
            fail(401, 'Unauthorized', 'Contraseña incorrecta.');
        }
        rate_limit_reset('login');
        $expires = editor_start_session();
        respond(200, ['authenticated' => true, 'expiresAt' => gmdate('Y-m-d\TH:i:s\Z', $expires)]);
        break;

    case 'session':
        require_method('GET', $method);
        respond(200, ['authenticated' => editor_session_valid()]);
        break;

    case 'logout':
        require_method('POST', $method);
        require_editor_request();
        editor_end_session();
        respond(200, ['authenticated' => false]);
        break;

    case 'gemini-token':
        require_method('POST', $method);
        require_editor_session();
        respond(200, create_gemini_token());
        break;

    default:
        fail(404, 'Not Found', 'Ruta inexistente.');
}
