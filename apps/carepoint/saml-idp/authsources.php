<?php
// Accounts of the sample identity provider of Northwind General Hospital.
// Only for tests on your own computer: the password of each account is "password",
// and the signing key of the container image is public.

$config = [
    'admin' => ['core:AdminPassword'],

    'example-userpass' => [
        'exampleauth:UserPass',
        'elena:password' => [
            'email' => 'elena.rossi@northwind-health.example.com',
            'firstName' => 'Elena',
            'lastName' => 'Rossi',
        ],
        'marcus:password' => [
            'email' => 'marcus.cole@northwind-health.example.com',
            'firstName' => 'Marcus',
            'lastName' => 'Cole',
        ],
    ],
];
