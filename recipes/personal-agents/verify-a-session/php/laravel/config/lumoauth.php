<?php

// The address that personal agents call, for example https://shop.example.com.
// From configuration: the middleware never reads the Host header. The package
// adds its own defaults for the other settings.
return [
    'poppy' => [
        'public_origin' => env('PUBLIC_ORIGIN', 'http://localhost:3000'),
    ],
];
