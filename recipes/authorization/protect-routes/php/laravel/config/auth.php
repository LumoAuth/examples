<?php

// The guard of the API. Its driver, lumoauth, is defined in
// app/Providers/AppServiceProvider.php. Laravel adds its own defaults.
return [
    'guards' => [
        'lumoauth' => ['driver' => 'lumoauth'],
    ],
];
