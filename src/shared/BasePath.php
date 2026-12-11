<?php

declare(strict_types=1);

namespace PlexStats\Shared;

/**
 * Subpath bajo el que vive la app (ej. "/PlexStats"), derivado de SCRIPT_NAME.
 * Permite que rutas y enlaces funcionen igual montada en la raíz del host
 * o en una subcarpeta compartida, sin configuración adicional.
 */
final class BasePath
{
    private static ?string $basePath = null;

    public static function get(): string
    {
        if (self::$basePath === null) {
            $script = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? '/index.php'));
            self::$basePath = rtrim(str_replace('\\', '/', dirname($script)), '/');
        }

        return self::$basePath;
    }

    public static function url(string $path): string
    {
        return self::get() . '/' . ltrim($path, '/');
    }
}
