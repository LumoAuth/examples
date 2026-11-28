<?php
// A Symfony API that personal agents call, as a micro kernel in one file.
// LumoAuth verifies the Poppy-Session header of each request before the
// action runs.
//
//   cd personal-agents/verify-a-session/php/symfony && composer install && php -S localhost:3000 -t public
//
// PUBLIC_ORIGIN is the address that agents call, for example
// https://shop.example.com. The bundle reads LUMOAUTH_URL, LUMOAUTH_ORG_ID,
// LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_SECRET.

use LumoAuth\Resource\PoppyVerification;
use LumoAuth\Symfony\LumoAuthBundle;
use LumoAuth\Symfony\Poppy\RequirePoppySession;
use Symfony\Bundle\FrameworkBundle\FrameworkBundle;
use Symfony\Bundle\FrameworkBundle\Kernel\MicroKernelTrait;
use Symfony\Component\DependencyInjection\Loader\Configurator\ContainerConfigurator;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Kernel as BaseKernel;
use Symfony\Component\Routing\Loader\Configurator\RoutingConfigurator;

require_once dirname(__DIR__) . '/vendor/autoload_runtime.php';

final class Kernel extends BaseKernel
{
    use MicroKernelTrait;

    public function registerBundles(): iterable
    {
        yield new FrameworkBundle();
        yield new LumoAuthBundle();
    }

    protected function configureContainer(ContainerConfigurator $container): void
    {
        $container->parameters()->set('default_public_origin', 'http://localhost:3000');
        $container->extension('framework', ['secret' => '%env(default::APP_SECRET)%']);
        // From configuration: the bundle never reads the Host header.
        $container->extension('lumoauth', [
            'poppy' => ['public_origin' => '%env(default:default_public_origin:PUBLIC_ORIGIN)%'],
        ]);
    }

    protected function configureRoutes(RoutingConfigurator $routes): void
    {
        $routes->add('orders', '/api/orders')->controller('kernel::orders')->methods(['GET']);
    }

    // A refused request never reaches the action: the agent receives the
    // response that LumoAuth worded, unchanged.
    #[RequirePoppySession('orders:read')]
    public function orders(PoppyVerification $who): JsonResponse
    {
        return new JsonResponse([
            'agent' => $who->clientId,
            'user' => $who->userId,
            'session' => $who->session->id,
            'account' => $who->account->sub,
            'orders' => [],
        ]);
    }

    // The cache stays out of the project folder.
    public function getCacheDir(): string
    {
        return sys_get_temp_dir() . '/lumoauth-recipe-verify-a-session/cache';
    }

    public function getLogDir(): string
    {
        return sys_get_temp_dir() . '/lumoauth-recipe-verify-a-session/log';
    }
}

return static fn (array $context) => new Kernel($context['APP_ENV'] ?? 'prod', (bool) ($context['APP_DEBUG'] ?? false));
