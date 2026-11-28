// Creates what the recipe needs: three attribute definitions and two
// policies. Run it again at any time.
//
//   node authorization/attribute-policies/setup.mjs
//
// The API key needs the scope admin:abac:write. The person who created the
// key must be an administrator of the organization.
import { ensure } from '../../_lib/admin.mjs';

const attribute = (attributeType, slug, name, dataType, extra = {}) =>
  ensure('/abac/attributes', (a) => a.slug === slug && a.attributeType === attributeType, {
    name,
    slug,
    attributeType,
    dataType,
    ...extra,
  });

await attribute('user', 'department', 'Department', 'string', {
  description: 'The department that the person works in.',
});
await attribute('resource', 'record_department', 'Department of the record', 'string', {
  description: 'The department that the record belongs to.',
});
// A record with no stored value is not on legal hold.
await attribute('resource', 'legal_hold', 'Legal hold', 'boolean', {
  description: 'Nobody may read a record on legal hold.',
  defaultValue: false,
});

// A condition compares one attribute with a fixed value, so each department
// gets its own policy.
await ensure('/abac/policies', (p) => p.name === 'Cardiology reads its records', {
  name: 'Cardiology reads its records',
  description: 'A person of cardiology may read a record of cardiology.',
  resourceType: 'record',
  action: 'read',
  effect: 'allow',
  priority: 100,
  conditions: {
    operator: 'AND',
    conditions: [
      { subject: 'user.department', operator: 'equals', value: 'cardiology' },
      { subject: 'resource.record_department', operator: 'equals', value: 'cardiology' },
    ],
  },
});

// A deny policy wins over every allow policy.
await ensure('/abac/policies', (p) => p.name === 'No reading on legal hold', {
  name: 'No reading on legal hold',
  description: 'Nobody may read a record on legal hold.',
  resourceType: 'record',
  action: 'read',
  effect: 'deny',
  priority: 200,
  conditions: {
    operator: 'AND',
    conditions: [{ subject: 'resource.legal_hold', operator: 'equals', value: true }],
  },
});

console.log('Three attribute definitions and two policies are ready.');
