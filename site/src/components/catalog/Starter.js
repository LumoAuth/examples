/**
 * Generated blocks for a starter page. The data comes from ../../../../starters/<slug>/
 * through scripts/build-starters.mjs:
 *
 *   import starter from '@site/src/generated/starters/<slug>.json';
 *
 *   <StarterEnv starter={starter} />
 *   <StarterFiles starter={starter} />
 */
import React, {useState} from 'react';
import CodeBlock from '@theme/CodeBlock';

const COMMON_ENV = {
  LUMOAUTH_URL: 'The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region.',
  LUMOAUTH_ORG_ID: 'Your organization, for example `acme-corp`.',
  LUMOAUTH_API_KEY: 'An API key of your organization (`lmk_…`).',
  LUMOAUTH_CLIENT_ID: 'The client ID of your application.',
  LUMOAUTH_CLIENT_SECRET: 'The client secret of your application.',
  LUMO_BASE_URL: 'The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region.',
  LUMO_ORG_ID: 'Your organization, for example `acme-corp`.',
  LUMO_ORG: 'Your organization, for example `acme-corp`.',
  LUMO_CLIENT_ID: 'The client ID of your application.',
  LUMO_CLIENT_SECRET: 'The client secret of your application.',
  LUMO_API_KEY: 'An API key of your organization (`lmk_…`).',
  AGENT_CLIENT_ID: 'The client ID of your agent.',
  AGENT_CLIENT_SECRET: 'The client secret of your agent.',
};

const CHECK_TEXT = {
  run: 'Run against a LumoAuth organization.',
  compiled: 'Compiles and passes type checks. Not run against an organization.',
  no: 'Not run.',
};

function Inline({text}) {
  return String(text)
    .split(/(`[^`]+`)/)
    .map((part, i) => (part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
}

export function StarterEnv({starter}) {
  const env = starter?.env ?? [];
  const envFile = starter?.envFile;
  if (env.length === 0 && !envFile) return null;
  return (
    <div className="cat-recipe">
      {env.length > 0 && (
        <div className="cat-props">
          <table>
            <thead>
              <tr>
                <th scope="col">Variable</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {env.map((e) => (
                <tr key={e.name}>
                  <th scope="row">
                    <code>{e.name}</code>
                  </th>
                  <td>
                    <Inline text={e.text ?? COMMON_ENV[e.name] ?? ''} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {envFile && (
        <details className="cat-recipe__details">
          <summary>
            <code>{`starters/${starter.id}/${envFile.path}`}</code>
          </summary>
          <CodeBlock language={envFile.language}>{envFile.content}</CodeBlock>
        </details>
      )}
    </div>
  );
}

export function StarterFiles({starter}) {
  const files = starter?.files ?? [];
  const [selected, setSelected] = useState(0);
  if (files.length === 0) return null;
  const active = files[selected] ?? files[0];
  const runCmd = Array.isArray(starter.run) ? starter.run.join('\n') : starter.run;

  return (
    <div className="cat-project">
      <div className="cat-props">
        <table>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">What it does</th>
            </tr>
          </thead>
          <tbody>
            {files.map((f, index) => (
              <tr key={f.path}>
                <th scope="row">
                  <button
                    type="button"
                    className={`cat-file-link${index === selected ? ' is-active' : ''}`}
                    onClick={() => setSelected(index)}>
                    <code>{f.path}</code>
                  </button>
                </th>
                <td>
                  <Inline text={f.description} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="cat-preview cat-project__viewer">
        <div className="cat-preview__bar cat-project__bar" role="tablist" aria-label="Starter files">
          {files.map((f, index) => (
            <button
              key={f.path}
              type="button"
              role="tab"
              aria-selected={index === selected}
              className={`cat-preview__tab${index === selected ? ' is-active' : ''}`}
              onClick={() => setSelected(index)}>
              {f.path}
            </button>
          ))}
        </div>
        {active.description && (
          <div className="cat-project__desc">
            <Inline text={active.description} />
          </div>
        )}
        <div className="cat-preview__code">
          <CodeBlock language={active.language} title={`starters/${starter.id}/${active.path}`}>
            {active.content}
          </CodeBlock>
        </div>
      </div>

      {runCmd && (
        <CodeBlock language="bash" title="Run from the examples repository">
          {runCmd}
        </CodeBlock>
      )}

      {starter.checked && (
        <p className={`cat-recipe__check cat-recipe__check--${starter.checked}`}>
          <span className="cat-recipe__dot" aria-hidden="true" />
          <span>
            {CHECK_TEXT[starter.checked] ?? starter.checked}
            {starter.checkNote && (
              <>
                {' '}
                <Inline text={starter.checkNote} />
              </>
            )}
          </span>
        </p>
      )}
    </div>
  );
}
