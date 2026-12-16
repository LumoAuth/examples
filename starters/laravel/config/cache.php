<?php

// The lumoauth.auth middleware keeps the signing keys of your organization in
// this cache. Laravel's own default is a database table, which this API lacks.
return [
    'default' => env('CACHE_STORE', 'file'),
];
