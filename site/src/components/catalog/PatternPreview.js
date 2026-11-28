/**
 * The rendered view of an agent UI pattern, with its code, and the block
 * that says how to install it.
 *
 *   <PatternPreview name="approval-request" />                 the default story
 *   <PatternPreview name="approval-request" story="States" />  a named story
 *   <PatternInstall name="approval-request" />
 *
 * A pattern is written for a reader's project: Tailwind and shadcn/ui. This
 * site has neither in its own pages, so a preview runs in a shadow root with
 * its own style sheet (src/patterns/patterns.css, compiled by
 * scripts/build-patterns.mjs) and its own React root. Inside, the pattern
 * sees what `npx shadcn init` gives a new project, and nothing of this site.
 *
 * The stories are the exports of ../../../../registry/<name>/demo.tsx.
 */
import React, {useEffect, useRef, useState} from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import CodeBlock from '@theme/CodeBlock';
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import {useColorMode} from '@docusaurus/theme-common';
import patterns from '@site/src/generated/patterns';
import '@site/src/generated/patterns-properties.css';

function ShadowFrame({story: Story, dark}) {
  const host = useRef(null);
  const mounted = useRef(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{createRoot}, {default: css}, {PreviewPortalContext}] = await Promise.all([
        import('react-dom/client'),
        import('!!raw-loader!@site/src/generated/patterns.css'),
        import('@site/src/registry-lib/preview-portal'),
      ]);
      if (cancelled || !host.current) return;
      if (!mounted.current) {
        const shadow = host.current.shadowRoot ?? host.current.attachShadow({mode: 'open'});
        shadow.replaceChildren();
        const style = document.createElement('style');
        style.textContent = css;
        const mount = document.createElement('div');
        shadow.append(style, mount);
        mounted.current = {root: createRoot(mount), mount, PreviewPortalContext};
      }
      const {root, mount, PreviewPortalContext: Portal} = mounted.current;
      mount.className = `pattern-root${dark ? ' dark' : ''}`;
      root.render(
        <Portal.Provider value={mount}>
          <Story />
        </Portal.Provider>,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [Story, dark]);

  useEffect(
    () => () => {
      // Unmount after the current render pass: React refuses a synchronous
      // unmount of one root while another renders.
      const current = mounted.current;
      mounted.current = null;
      if (current) setTimeout(() => current.root.unmount(), 0);
    },
    [],
  );

  return <div ref={host} className="cat-pattern__host" />;
}

function Frame({story, theme, minHeight, align}) {
  const {colorMode} = useColorMode();
  const resolved = theme === 'site' ? colorMode : theme;
  return (
    <div className={`cat-preview__frame cat-preview__frame--${resolved} cat-preview__frame--${align}`} style={{minHeight}}>
      <ShadowFrame story={story} dark={resolved === 'dark'} />
    </div>
  );
}

export default function PatternPreview({name, story = 'default', title, minHeight = 360, align = 'center'}) {
  const pattern = patterns[name];
  const [tab, setTab] = useState('preview');
  const [theme, setTheme] = useState('site');
  const [file, setFile] = useState(0);
  const [run, setRun] = useState(0);

  if (!pattern) return <p className="cat-empty">No pattern named “{name}” in the registry.</p>;
  const Story = pattern.stories[story];
  if (!Story) return <p className="cat-empty">The demo of “{name}” has no story named “{story}”.</p>;

  const sources = [...pattern.files, {name: 'demo.tsx', content: pattern.demoSource}];

  return (
    <div className="cat-preview cat-pattern">
      <div className="cat-preview__bar">
        <div className="cat-preview__tabs" role="tablist" aria-label={title ?? `${pattern.title} preview`}>
          {['preview', 'code'].map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`cat-preview__tab${tab === key ? ' is-active' : ''}`}
              onClick={() => setTab(key)}>
              {key === 'preview' ? 'Preview' : 'Code'}
            </button>
          ))}
        </div>
        {title && <span className="cat-preview__title">{title}</span>}
        <div className="cat-preview__actions">
          {tab === 'preview' ? (
            <>
              <button type="button" className="cat-preview__tool" onClick={() => setRun((n) => n + 1)}>
                Reset
              </button>
              <div className="cat-preview__tools" role="group" aria-label="Preview theme">
                {[
                  ['site', 'Auto'],
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={theme === key}
                    className={`cat-preview__tool${theme === key ? ' is-active' : ''}`}
                    onClick={() => setTheme(key)}>
                    {label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="cat-preview__tools" role="group" aria-label="File">
              {sources.map((s, i) => (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={file === i}
                  className={`cat-preview__tool${file === i ? ' is-active' : ''}`}
                  onClick={() => setFile(i)}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {tab === 'preview' ? (
        <BrowserOnly fallback={<div className="cat-preview__frame" style={{minHeight}} />}>
          {() => <Frame key={run} story={Story} theme={theme} minHeight={minHeight} align={align} />}
        </BrowserOnly>
      ) : (
        <div className="cat-preview__code">
          <CodeBlock language="tsx">{sources[file].content.trim()}</CodeBlock>
        </div>
      )}
      {tab === 'preview' && (
        <div className="cat-preview__status">Runs on sample data, with the neutral theme of shadcn/ui.</div>
      )}
    </div>
  );
}

const RUNNERS = [
  ['pnpm', 'pnpm dlx shadcn@latest add'],
  ['npm', 'npx shadcn@latest add'],
  ['yarn', 'yarn dlx shadcn@latest add'],
  ['bun', 'bunx --bun shadcn@latest add'],
];

export function PatternInstall({name}) {
  const {siteConfig} = useDocusaurusContext();
  const pattern = patterns[name];
  if (!pattern) return null;
  const url = `${siteConfig.url}/r/${name}.json`;
  return (
    <Tabs groupId="pattern-install">
      <TabItem value="cli" label="CLI" default>
        <p>
          The command adds the file to your project, with the shadcn/ui components that it uses. Your project needs{' '}
          <a href="https://ui.shadcn.com/docs/installation">shadcn/ui</a>.
        </p>
        <Tabs groupId="npm2yarn">
          {RUNNERS.map(([key, command]) => (
            <TabItem key={key} value={key} label={key}>
              <CodeBlock language="bash">{`${command} ${url}`}</CodeBlock>
            </TabItem>
          ))}
        </Tabs>
      </TabItem>
      <TabItem value="manual" label="Manual">
        <ol>
          {pattern.uiDependencies.length > 0 && (
            <li>
              <p>Add the shadcn/ui components that the pattern uses.</p>
              <CodeBlock language="bash">{`npx shadcn@latest add ${pattern.uiDependencies.join(' ')}`}</CodeBlock>
            </li>
          )}
          {pattern.dependencies.length > 0 && (
            <li>
              <p>Install the packages.</p>
              <CodeBlock language="bash">{`npm install ${pattern.dependencies.join(' ')}`}</CodeBlock>
            </li>
          )}
          {pattern.patternDependencies.map((dep) => (
            <li key={dep}>
              <p>
                Add the pattern <a href={`../${dep}`}>{patterns[dep]?.title ?? dep}</a>, which this one uses.
              </p>
            </li>
          ))}
          <li>
            <p>Copy the code into your project.</p>
            {pattern.files.map((f) => (
              <CodeBlock key={f.name} language="tsx" title={`components/${f.name}`}>
                {f.content.trim()}
              </CodeBlock>
            ))}
          </li>
          <li>
            <p>Change the import paths if your project keeps its components in another place.</p>
          </li>
        </ol>
      </TabItem>
    </Tabs>
  );
}
