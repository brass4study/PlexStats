<?php

declare(strict_types=1);

namespace PlexStats\Infrastructure\Http\Routes;

/**
 * Router minimalista: registra rutas (método + path) y despacha la petición.
 */
final class Router
{
    /** @var array<array{method: string, path: string, handler: callable}> */
    private array $routes = [];

    public function __construct(private readonly string $basePath = '') {}

    public function add(string $method, string $path, callable $handler): void
    {
        $this->routes[] = [
            'method'  => strtoupper($method),
            'path'    => $path,
            'handler' => $handler,
        ];
    }

    public function dispatch(string $method, string $uri): void
    {
        $path = $this->normalizePath((string)(parse_url($uri, PHP_URL_PATH) ?? '/'));
        $path = $this->stripBasePath($path);

        foreach ($this->routes as $route) {
            if ($route['method'] === strtoupper($method) && $route['path'] === $path) {
                ($route['handler'])();
                return;
            }
        }

        http_response_code(404);
        echo '<h1>404 — Página no encontrada</h1>';
    }

    private function normalizePath(string $raw): string
    {
        $path = '/' . trim($raw, '/');
        return $path === '//' ? '/' : $path;
    }

    private function stripBasePath(string $path): string
    {
        if ($this->basePath === '' || $this->basePath === '/') {
            return $path;
        }

        if ($path === $this->basePath) {
            return '/';
        }

        if (str_starts_with($path, $this->basePath . '/')) {
            return substr($path, strlen($this->basePath));
        }

        return $path;
    }
}

