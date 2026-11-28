<?php
// The people of the sample identity provider. Both have the password "password".

$config = [
    'admin' => ['core:AdminPassword'],

    'example-userpass' => [
        'exampleauth:UserPass',
        // Maya has no account in LumoAuth. The first sign-in creates it.
        'maya:password' => [
            'email' => 'maya.chen@northwind.example.com',
            'firstName' => 'Maya',
            'lastName' => 'Chen',
        ],
        // Sam has an account with a password. An administrator links it.
        'sam:password' => [
            'email' => 'sam.rivera@northwind.example.com',
            'firstName' => 'Sam',
            'lastName' => 'Rivera',
        ],
    ],
];
