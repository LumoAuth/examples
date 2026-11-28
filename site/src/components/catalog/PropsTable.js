/**
 * API reference table for a component, a hook or a function.
 *
 *   <PropsTable rows={[
 *     {name: 'afterSignInUrl', type: 'string', default: "'/'", description: '…'},
 *   ]} />
 *
 * `kind` changes the first column title: "prop" (default), "option",
 * "return", "argument", "variable" (CSS variables), "env".
 */
import React from 'react';

const FIRST_COLUMN = {
  prop: 'Prop',
  option: 'Option',
  return: 'Returns',
  argument: 'Argument',
  variable: 'Variable',
  env: 'Variable',
};

export default function PropsTable({rows = [], kind = 'prop'}) {
  const hasDefault = rows.some((r) => r.default !== undefined);
  const hasType = rows.some((r) => r.type !== undefined);
  return (
    <div className="cat-props">
      <table>
        <thead>
          <tr>
            <th scope="col">{FIRST_COLUMN[kind] ?? 'Name'}</th>
            {hasType && <th scope="col">Type</th>}
            {hasDefault && <th scope="col">Default</th>}
            <th scope="col">Description</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">
                <code>{r.name}</code>
                {r.required && <span className="cat-props__required" title="Required">required</span>}
              </th>
              {hasType && <td>{r.type !== undefined && <code>{r.type}</code>}</td>}
              {hasDefault && <td>{r.default !== undefined ? <code>{r.default}</code> : <span aria-hidden="true">–</span>}</td>}
              <td>{r.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
