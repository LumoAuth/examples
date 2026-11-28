/**
 * The rendered view of a component, with its code.
 *
 *   import Demo from '@site/src/previews/sign-in';
 *   import DemoSource from '!!raw-loader!@site/src/previews/sign-in';
 *
 *   <ComponentPreview code={DemoSource} auth="signed-out">
 *     <Demo />
 *   </ComponentPreview>
 *
 * The preview file is a normal React module, so the code that a reader copies
 * is the code that is running above it.
 *
 * `auth` puts the demo inside a real <LumoAuthProvider> that answers from
 * sample data (see PreviewAuth.js): "signed-out" or "signed-in". Leave it out
 * for a demo that needs no provider.
 *
 * The frame has its own light/dark switch. It sets `data-lumoauth-theme` on
 * the frame, which is the attribute that the @lumoauth/react styles read, so
 * a reader can check a component in both themes without changing the site
 * theme. "Reset" mounts the demo again, for example after a sign-out.
 */
import React, {useEffect, useState} from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import CodeBlock from '@theme/CodeBlock';
import {useColorMode} from '@docusaurus/theme-common';

const PREVIEW_EVENT = 'lumo-preview-note';

function Frame({children, theme, align, minHeight, padded, auth, authStrategy, active}) {
  const {colorMode} = useColorMode();
  const [message, setMessage] = useState(null);
  const resolved = theme === 'site' ? colorMode : theme;

  // A blocked redirect or request reports itself with a window event. Only
  // the frame that the reader is using shows it.
  useEffect(() => {
    if (!active) return undefined;
    let timer;
    const onNote = (event) => {
      setMessage(event.detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 6000);
    };
    window.addEventListener(PREVIEW_EVENT, onNote);
    return () => {
      window.removeEventListener(PREVIEW_EVENT, onNote);
      clearTimeout(timer);
    };
  }, [active]);

  let content = children;
  if (auth) {
    // Loaded here, in the browser only: the provider reads window on import.
    const PreviewAuth = require('./PreviewAuth').default;
    content = (
      <PreviewAuth signedIn={auth === 'signed-in'} authStrategy={authStrategy}>
        {children}
      </PreviewAuth>
    );
  }

  return (
    <div className="cat-preview__stage">
      <div
        className={`cat-preview__frame cat-preview__frame--${resolved} cat-preview__frame--${align}`}
        data-lumoauth-theme={resolved}
        style={{minHeight, padding: padded ? undefined : 0}}>
        {content}
      </div>
      <div className="cat-preview__status" aria-live="polite">
        {message ?? (auth ? 'Rendered with sample data. No request leaves this page.' : '')}
      </div>
    </div>
  );
}

export default function ComponentPreview({
  children,
  code,
  language = 'tsx',
  title,
  align = 'center',
  minHeight = 320,
  padded = true,
  themeSwitch = true,
  auth,
  authStrategy = 'pkce',
}) {
  const [tab, setTab] = useState('preview');
  const [theme, setTheme] = useState('site');
  const [run, setRun] = useState(0);
  const [active, setActive] = useState(false);
  const source = typeof code === 'string' ? code.trim() : '';
  const tabs = [
    {key: 'preview', label: 'Preview'},
    ...(source ? [{key: 'code', label: 'Code'}] : []),
  ];

  return (
    <div
      className="cat-preview"
      onPointerEnter={() => setActive(true)}
      onPointerLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}>
      <div className="cat-preview__bar">
        <div className="cat-preview__tabs" role="tablist" aria-label={title ?? 'Component preview'}>
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`cat-preview__tab${tab === t.key ? ' is-active' : ''}`}
              onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        {title && <span className="cat-preview__title">{title}</span>}
        {tab === 'preview' && (
          <div className="cat-preview__actions">
            {auth && (
              <button type="button" className="cat-preview__tool" onClick={() => setRun((n) => n + 1)}>
                Reset
              </button>
            )}
            {themeSwitch && (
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
            )}
          </div>
        )}
      </div>
      {tab === 'preview' ? (
        <BrowserOnly fallback={<div className="cat-preview__frame" style={{minHeight}} />}>
          {() => (
            <Frame
              key={run}
              theme={theme}
              align={align}
              minHeight={minHeight}
              padded={padded}
              auth={auth}
              authStrategy={authStrategy}
              active={active}>
              {children}
            </Frame>
          )}
        </BrowserOnly>
      ) : (
        <div className="cat-preview__code">
          <CodeBlock language={language}>{source}</CodeBlock>
        </div>
      )}
    </div>
  );
}

/** A screenshot in the same frame, for things that a browser cannot render
 *  from this site (hosted pages, the mobile app). */
export function ScreenshotPreview({src, srcDark, alt, caption}) {
  const {colorMode} = useColorMode();
  const image = colorMode === 'dark' && srcDark ? srcDark : src;
  return (
    <figure className="cat-preview cat-preview--shot">
      <img src={image} alt={alt} loading="lazy" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
