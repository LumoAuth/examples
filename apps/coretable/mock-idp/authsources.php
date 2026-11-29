<?php
// Sample SimpleSAMLphp identity provider accounts for Acme (acme.test).
// Test-only local IdP with a public demo key; never use for real users.
// All demo accounts below use the local test password "password".

$config = [
    'admin' => ['core:AdminPassword'],

    'example-userpass' => [
        'exampleauth:UserPass',
        // Jordan has no pre-seeded LumoAuth account. First SAML sign-in (or SCIM) creates it.
        'jordan:password' => [
            'email' => 'jordan.lee@acme.test',
            'firstName' => 'Jordan',
            'lastName' => 'Lee',
        ],
        // Claire has a pre-seeded Acme admin account. Link it before SAML sign-in.
        'claire:password' => [
            'email' => 'claire.wong@acme.test',
            'firstName' => 'Claire',
            'lastName' => 'Wong',
        ],
        // Priya is an additional Acme team member for SCIM provisioning tests.
        'priya:password' => [
            'email' => 'priya.nair@acme.test',
            'firstName' => 'Priya',
            'lastName' => 'Nair',
        ],
    ],
];
