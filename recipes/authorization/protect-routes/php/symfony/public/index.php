<?php
// An API in Symfony with three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit. It is a
// micro kernel in one file.
//
//   cd authorization/protect-routes/php/symfony && composer install && php -S localhost:3001 -t public
//
// The bundle reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY. The API
// key asks LumoAuth about the person that the token names.

namespace App;

use LumoAuth\LumoAuth;
use LumoAuth\Symfony\LumoAuthBundle;
use LumoAuth\Symfony\Security\LumoAuthAccessTokenHandler;
use Symfony\Bundle\FrameworkBundle\FrameworkBundle;
use Symfony\Bundle\FrameworkBundle\Kernel\MicroKernelTrait;
use Symfony\Bundle\SecurityBundle\SecurityBundle;
use Symfony\Component\DependencyInjection\Loader\Configurator\ContainerConfigurator;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Kernel as BaseKernel;
use Symfony\Component\Routing\Loader\Configurator\RoutingConfigurator;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;
use Symfony\Component\Security\Http\Attribute\CurrentUser;
use Symfony\Component\Security\Http\Attribute\IsGranted;

require_once dirname(__DIR__) . '/vendor/autoload_runtime.php';

final class Kernel extends BaseKernel
{
    use MicroKernelTrait;

    public function registerBundles(): iterable
    {
        yield new FrameworkBundle();
        yield new SecurityBundle();
        yield new LumoAuthBundle();
    }

    protected function configureContainer(ContainerConfigurator $container): void
    {
        $container->extension('framework', ['secret' => '%env(default::APP_SECRET)%']);
        $container->extension('security', [
            'providers' => ['lumoauth' => ['id' => TokenUserProvider::class]],
            'firewalls' => [
                'api' => [
                    'stateless' => true,
                    // The handler of the bundle asks LumoAuth who the bearer
                    // token belongs to. A refused token gets 401.
                    'access_token' => ['token_handler' => LumoAuthAccessTokenHandler::class],
                ],
            ],
            // Without a token, every route except /public gets 401.
            'access_control' => [
                ['path' => '^/public$', 'roles' => 'PUBLIC_ACCESS'],
                ['path' => '^/', 'roles' => 'IS_AUTHENTICATED'],
            ],
        ]);
        $services = $container->services();
        $services->set(TokenUserProvider::class);
        $services->set(LumoAuthPermissionVoter::class)->autowire()->autoconfigure();
    }

    protected function configureRoutes(RoutingConfigurator $routes): void
    {
        $routes->add('public', '/public')->controller('kernel::publicRoute')->methods(['GET']);
        $routes->add('me', '/me')->controller('kernel::me')->methods(['GET']);
        $routes->add('edit', '/documents/{id}')->controller('kernel::edit')->methods(['PUT']);
    }

    public function publicRoute(): JsonResponse
    {
        return new JsonResponse(['message' => 'Hello, everybody.']);
    }

    public function me(#[CurrentUser] UserInterface $user): JsonResponse
    {
        return new JsonResponse(['sub' => $user->getUserIdentifier()]);
    }

    // The voter below answers before the action runs. A missing permission
    // gives 403.
    #[IsGranted('documents.edit')]
    public function edit(string $id): JsonResponse
    {
        return new JsonResponse(['document' => $id, 'saved' => true]);
    }

    // The cache stays out of the project folder.
    public function getCacheDir(): string
    {
        return sys_get_temp_dir() . '/lumoauth-recipe-protect-routes/cache';
    }

    public function getLogDir(): string
    {
        return sys_get_temp_dir() . '/lumoauth-recipe-protect-routes/log';
    }
}

// Asks LumoAuth whether the person that the token names holds a permission.
// A LumoAuth permission has a dot in its name, such as documents.edit.
final class LumoAuthPermissionVoter extends Voter
{
    public function __construct(private readonly LumoAuth $lumo)
    {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        return str_contains($attribute, '.');
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token, ?Vote $vote = null): bool
    {
        $user = $token->getUser();

        // With the default settings of the bundle, the user identifier is the
        // LumoAuth user ID: the claim sub.
        return $user !== null && $this->lumo->permissions->check($attribute, userId: $user->getUserIdentifier());
    }
}

// LumoAuth has checked the token already, so each user that it names is
// valid. The API keeps no users of its own.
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

return static fn (array $context) => new Kernel($context['APP_ENV'] ?? 'prod', (bool) ($context['APP_DEBUG'] ?? false));
