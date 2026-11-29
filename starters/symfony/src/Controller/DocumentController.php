<?php

declare(strict_types=1);

namespace App\Controller;

use LumoAuth\LumoAuth;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Http\Attribute\CurrentUser;

final class DocumentController extends AbstractController
{
    public function __construct(private readonly LumoAuth $lumo)
    {
    }

    #[Route('/public', name: 'public', methods: ['GET'])]
    public function publicRoute(): JsonResponse
    {
        return $this->json(['message' => 'Hello, everybody.']);
    }

    #[Route('/me', name: 'me', methods: ['GET'])]
    public function me(#[CurrentUser] UserInterface $user): JsonResponse
    {
        return $this->json(['sub' => $user->getUserIdentifier()]);
    }

    #[Route('/documents/{id}', name: 'document_edit', methods: ['PUT'])]
    public function edit(string $id, #[CurrentUser] UserInterface $user): JsonResponse
    {
        $allowed = $this->lumo->permissions->check(
            'documents.edit',
            userId: $user->getUserIdentifier(),
        );

        if (!$allowed) {
            return $this->json(
                ['error' => 'forbidden', 'permission' => 'documents.edit'],
                Response::HTTP_FORBIDDEN,
            );
        }

        return $this->json([
            'document' => $id,
            'saved' => true,
            'sub' => $user->getUserIdentifier(),
        ]);
    }
}
