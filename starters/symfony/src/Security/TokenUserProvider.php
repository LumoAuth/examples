<?php

declare(strict_types=1);

namespace App\Security;

use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;

/**
 * LumoAuth has checked the bearer token already, so each user identifier that
 * it returns is valid. This API keeps no user database of its own.
 *
 * @implements UserProviderInterface<InMemoryUser>
 */
final class TokenUserProvider implements UserProviderInterface
{
    public function loadUserByIdentifier(string $identifier): UserInterface
    {
        return new InMemoryUser($identifier, null);
    }

    public function refreshUser(UserInterface $user): UserInterface
    {
        return $user;
    }

    public function supportsClass(string $class): bool
    {
        return $class === InMemoryUser::class;
    }
}
