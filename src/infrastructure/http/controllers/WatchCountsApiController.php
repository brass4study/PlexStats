<?php

declare(strict_types=1);

namespace PlexStats\Infrastructure\Http\Controllers;

use PlexStats\Application\Ports\UserRepositoryInterface;
use PlexStats\Application\Ports\WatchRepositoryInterface;
use Throwable;

final class WatchCountsApiController
{
    public function __construct(
        private readonly UserRepositoryInterface   $userRepository,
        private readonly ?WatchRepositoryInterface $watchRepository,
    ) {}

    public function index(): void
    {
        header('Content-Type: application/json; charset=utf-8');

        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        if ($year === false || $year === null || $year < 2000 || $year > 2100) {
            $year = (int)date('Y');
        }

        // Sin integración Tautulli: retorna ceros
        if ($this->watchRepository === null) {
            echo json_encode(
                ['byUser' => [], 'total' => 0, 'unwatchedByUser' => [], 'unwatchedTotal' => 0],
                JSON_THROW_ON_ERROR,
            );
            return;
        }

        try {
            // getRequestedRatingKeysByUserForYear ya excluye las solicitudes sin
            // ratingKey (no disponibles aún en Plex), así que estos ratingKeys
            // representan únicamente contenido disponible.
            $requestedByUser = $this->userRepository->getRequestedRatingKeysByUserForYear($year);
            $watchedByUser   = $this->watchRepository->getWatchedRatingKeysByPlexUser();

            $byUser          = [];
            $unwatchedByUser = [];
            $total           = 0;
            $unwatchedTotal  = 0;

            foreach ($requestedByUser as $overseerrUserId => $ratingKeys) {
                $watched = 0;
                foreach ($ratingKeys as $ratingKey) {
                    foreach ($watchedByUser as $watchedKeys) {
                        if (isset($watchedKeys[$ratingKey])) {
                            $watched++;
                            break;
                        }
                    }
                }
                $unwatched = count($ratingKeys) - $watched;

                $byUser[$overseerrUserId]          = $watched;
                $unwatchedByUser[$overseerrUserId] = $unwatched;
                $total          += $watched;
                $unwatchedTotal += $unwatched;
            }

            echo json_encode(
                [
                    'byUser'          => $byUser,
                    'total'           => $total,
                    'unwatchedByUser' => $unwatchedByUser,
                    'unwatchedTotal'  => $unwatchedTotal,
                ],
                JSON_THROW_ON_ERROR,
            );
        } catch (Throwable $e) {
            http_response_code(502);
            echo json_encode(['error' => $e->getMessage()], JSON_THROW_ON_ERROR);
        }
    }
}
