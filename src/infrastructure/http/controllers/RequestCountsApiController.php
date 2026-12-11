<?php

declare(strict_types=1);

namespace PlexStats\Infrastructure\Http\Controllers;

use PlexStats\Application\Ports\UserRepositoryInterface;
use Throwable;

final class RequestCountsApiController
{
    public function __construct(
        private readonly UserRepositoryInterface $userRepository,
    ) {}

    public function index(): void
    {
        header('Content-Type: application/json; charset=utf-8');

        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        if ($year === false || $year === null || $year < 2000 || $year > 2100) {
            $year = (int)date('Y');
        }

        try {
            $byUser = $this->userRepository->countRequestsByUserForYear($year);
            $total  = (int)array_sum($byUser);
            $active = count($byUser);

            // getRequestedRatingKeysByUserForYear excluye las solicitudes sin
            // ratingKey (no disponibles aún en Plex), así que la diferencia con
            // el total solicitado son las pendientes de disponibilidad.
            $availableByUser = $this->userRepository->getRequestedRatingKeysByUserForYear($year);
            $pendingByUser   = [];
            $pendingTotal    = 0;

            foreach ($byUser as $overseerrUserId => $count) {
                $pending = max(0, $count - count($availableByUser[$overseerrUserId] ?? []));
                $pendingByUser[$overseerrUserId] = $pending;
                $pendingTotal += $pending;
            }

            echo json_encode(
                [
                    'year'          => $year,
                    'total'         => $total,
                    'active'        => $active,
                    'byUser'        => $byUser,
                    'pendingByUser' => $pendingByUser,
                    'pendingTotal'  => $pendingTotal,
                ],
                JSON_THROW_ON_ERROR,
            );
        } catch (Throwable $e) {
            http_response_code(502);
            echo json_encode(['error' => $e->getMessage()], JSON_THROW_ON_ERROR);
        }
    }
}
