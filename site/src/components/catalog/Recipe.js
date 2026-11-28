/**
 * The generated parts of a recipe page. The data comes from the folder of
 * the recipe (../../../../recipes/<area>/<name>/), through
 * scripts/build-recipes.mjs:
 *
 *   import recipe from '@site/src/generated/recipes/<area>/<name>.json';
 *
 *   <RecipeSetup recipe={recipe} />    the variables, and the setup script
 *   <RecipeCode recipe={recipe} />     one tab for each language: the files and the command
 *   <RecipeOutput recipe={recipe} />   what the programs print
 *
 * The code on the page is the code in the folder. Each language says how far
 * it was checked: run against an organization, compiled only, or not run.
 */
import React from 'react';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

const COMMON_ENV = {
  LUMOAUTH_URL: 'The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region.',
  LUMOAUTH_ORG_ID: 'Your organization, for example `acme-corp`.',
  LUMOAUTH_API_KEY: 'An API key of your organization (`lmk_…`).',
  LUMOAUTH_CLIENT_ID: 'The client ID of your application.',
  LUMOAUTH_CLIENT_SECRET: 'The client secret of your application.',
  AGENT_CLIENT_ID: 'The client ID of your agent.',
  AGENT_CLIENT_SECRET: 'The client secret of your agent.',
};

const CHECK_TEXT = {
  run: 'Run against a LumoAuth organization.',
  compiled: 'Compiles. Not run against an organization.',
  no: 'Not run.',
};

/** Turns `code` spans in a short text into <code>. */
function Inline({text}) {
  return String(text)
    .split(/(`[^`]+`)/)
    .map((part, i) => (part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
}

function CheckLine({checked, note}) {
  return (
    <p className={`cat-recipe__check cat-recipe__check--${checked}`}>
      <span className="cat-recipe__dot" aria-hidden="true" />
      {CHECK_TEXT[checked] ?? checked}
      {note && (
        <>
          {' '}
          <Inline text={note} />
        </>
      )}
    </p>
  );
}

export function RecipeSetup({recipe}) {
  const env = recipe.env ?? [];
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
      {recipe.setup && (
        <>
          <p>
            {recipe.setup.text ? (
              <Inline text={recipe.setup.text} />
            ) : (
              'The setup script creates what the recipe needs, through the Admin API. You can run it again at any time.'
            )}
          </p>
          {recipe.setup.run && <CodeBlock language="bash">{recipe.setup.run}</CodeBlock>}
          {recipe.setup.content && (
            <details className="cat-recipe__details">
              <summary>
                <code>{recipe.setup.file}</code>
              </summary>
              <CodeBlock language={recipe.setup.file.endsWith('.sh') ? 'bash' : 'js'}>{recipe.setup.content}</CodeBlock>
            </details>
          )}
        </>
      )}
    </div>
  );
}

export function RecipeCode({recipe}) {
  const languages = recipe.languages ?? [];
  if (languages.length === 0) return null;
  const all = languages.map((l) => l.checked);
  const summary = all.every((c) => c === 'run')
    ? 'Every version below was run against a LumoAuth organization.'
    : all.every((c) => c === 'no')
      ? 'The code below was written from the source of the SDKs. It has not been run yet.'
      : null;
  return (
    <div className="cat-recipe">
      <p className="cat-recipe__lead">
        Run each command from the <code>recipes</code> folder of the examples repository. <Link to="/recipes/#run-a-recipe">Set the folder up once</Link> for
        your language.
        {summary && <> {summary}</>}
        {recipe.checkNote && (
          <>
            {' '}
            <Inline text={recipe.checkNote} />
          </>
        )}
      </p>
      <Tabs groupId="lang">
        {languages.map((l) => (
          <TabItem key={l.id ?? l.key} value={l.id ?? l.key} label={l.label}>
            {l.files.map((f) => (
              <CodeBlock key={f.path} language={f.language} title={`${recipe.id}/${f.path}`}>
                {f.content}
              </CodeBlock>
            ))}
            {l.run && <CodeBlock language="bash">{l.run}</CodeBlock>}
            {!summary && <CheckLine checked={l.checked} note={l.note} />}
            {summary && l.note && (
              <p className="cat-recipe__check">
                <Inline text={l.note} />
              </p>
            )}
          </TabItem>
        ))}
      </Tabs>
    </div>
  );
}

/** For a recipe with no code: says whether the portal steps were followed. */
export function RecipeSteps({recipe}) {
  if (!recipe.steps) return null;
  return (
    <p className={`cat-recipe__check cat-recipe__check--${recipe.steps}`}>
      <span className="cat-recipe__dot" aria-hidden="true" />
      {recipe.steps === 'run' ? 'These steps were followed on a LumoAuth organization.' : 'These steps were written from the docs. Nobody has followed them for this page yet.'}
      {recipe.checkNote && (
        <>
          {' '}
          <Inline text={recipe.checkNote} />
        </>
      )}
    </p>
  );
}

export function RecipeOutput({recipe}) {
  if (!recipe.output) return null;
  return (
    <CodeBlock language="text" title="Output">
      {recipe.output}
    </CodeBlock>
  );
}
