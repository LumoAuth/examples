/**
 * Generated blocks for an application page. The data comes from
 * ../../../../apps/<slug>/ through scripts/build-apps.mjs:
 *
 *   import app from '@site/src/generated/apps/<slug>.json';
 *
 *   <AppEnv app={app} />
 *   <AppCode app={app} />
 *   <AppRun app={app} />
 */
import React, {useState} from 'react';
import CodeBlock from '@theme/CodeBlock';

const COMMON_ENV = {
  LUMOAUTH_URL: 'The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region.',
  LUMOAUTH_ORG_ID: 'Your organization, for example `acme-corp`.',
  LUMOAUTH_API_KEY: 'An API key of your organization (`lmk_…`), used by the seed script and server-side checks.',
  LUMOAUTH_CLIENT_ID: 'The client ID of the application. The seed script prints it.',
  LUMOAUTH_CLIENT_SECRET: 'The client secret of the application. The seed script prints it.',
  AGENT_CLIENT_ID: 'The client ID of the agent (`agt_…`). The seed script prints it.',
  AGENT_CLIENT_SECRET: 'The client secret of the agent. The seed script prints it.',
};

const CHECK_TEXT = {
  run: 'Run against a LumoAuth organization.',
  compiled: 'Compiles and passes syntax or type checks. Not run end to end against an organization.',
  no: 'Not run.',
};

function Inline({text}) {
  return String(text)
    .split(/(`[^`]+`)/)
    .map((part, i) => (part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
}

export function AppEnv({app}) {
  const env = app?.env ?? [];
  const envFile = app?.envFile;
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
            <code>{`apps/${app.id}/${envFile.path}`}</code>
          </summary>
          <CodeBlock language={envFile.language}>{envFile.content}</CodeBlock>
        </details>
      )}
    </div>
  );
}

export function AppRun({app}) {
  if (!app) return null;
  const runCmd = Array.isArray(app.run) ? app.run.join('\n') : app.run;
  return (
    <div className="cat-recipe">
      {runCmd && <CodeBlock language="bash">{runCmd}</CodeBlock>}
      {app.seed?.content && (
        <details className="cat-recipe__details">
          <summary>
            Seed script: <code>{`apps/${app.id}/${app.seed.file}`}</code>
          </summary>
          <CodeBlock language={app.seed.language ?? 'js'}>{app.seed.content}</CodeBlock>
        </details>
      )}
      {app.compose?.content && (
        <details className="cat-recipe__details">
          <summary>
            Docker Compose: <code>{`apps/${app.id}/${app.compose.path}`}</code>
          </summary>
          <CodeBlock language={app.compose.language ?? 'yaml'}>{app.compose.content}</CodeBlock>
        </details>
      )}
      {app.e2e?.content && (
        <details className="cat-recipe__details">
          <summary>
            Walkthrough test: <code>{`apps/${app.id}/${app.e2e.file}`}</code>
          </summary>
          {app.e2e.run && <CodeBlock language="bash">{app.e2e.run}</CodeBlock>}
          <CodeBlock language={app.e2e.language ?? 'js'}>{app.e2e.content}</CodeBlock>
        </details>
      )}
    </div>
  );
}

export function AppCode({app}) {
  const parts = app?.parts ?? [];
  const [partIdx, setPartIdx] = useState(0);
  const [fileIdx, setFileIdx] = useState(0);
  if (parts.length === 0) return null;

  const activePart = parts[partIdx] ?? parts[0];
  const activeFile = activePart.files[fileIdx] ?? activePart.files[0];

  const selectPart = (idx) => {
    setPartIdx(idx);
    setFileIdx(0);
  };

  return (
    <div className="cat-project">
      <div className="cat-preview cat-project__viewer">
        <div className="cat-preview__bar cat-project__bar" role="tablist" aria-label="Application parts">
          {parts.map((p, index) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={index === partIdx}
              className={`cat-preview__tab${index === partIdx ? ' is-active' : ''}`}
              onClick={() => selectPart(index)}>
              {p.label}
            </button>
          ))}
        </div>

        {activePart.files.length > 1 && (
          <div className="cat-project__subbar" role="tablist" aria-label={`Files in ${activePart.label}`}>
            {activePart.files.map((f, index) => (
              <button
                key={f.path}
                type="button"
                role="tab"
                aria-selected={index === fileIdx}
                className={`cat-preview__tool${index === fileIdx ? ' is-active' : ''}`}
                onClick={() => setFileIdx(index)}>
                {f.path}
              </button>
            ))}
          </div>
        )}

        {activeFile.description && (
          <div className="cat-project__desc">
            <Inline text={activeFile.description} />
          </div>
        )}

        <div className="cat-preview__code">
          <CodeBlock language={activeFile.language} title={`apps/${app.id}/${activeFile.path}`}>
            {activeFile.content}
          </CodeBlock>
        </div>

        {(activePart.checked || activePart.note) && (
          <div className="cat-preview__status">
            <span className={`cat-recipe__check cat-recipe__check--${activePart.checked ?? app.checked}`}>
              <span className="cat-recipe__dot" aria-hidden="true" />
              <span>
                {CHECK_TEXT[activePart.checked ?? app.checked] ?? activePart.checked}
                {activePart.note && (
                  <>
                    {' '}
                    <Inline text={activePart.note} />
                  </>
                )}
              </span>
            </span>
          </div>
        )}
      </div>

      {app.checkNote && (
        <p className={`cat-recipe__check cat-recipe__check--${app.checked}`}>
          <span className="cat-recipe__dot" aria-hidden="true" />
          <span>
            <Inline text={app.checkNote} />
          </span>
        </p>
      )}
    </div>
  );
}
