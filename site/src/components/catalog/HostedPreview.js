/**
 * Screenshots of a hosted page, in the frame of the component previews.
 *
 *   <HostedPreview entry="sign-in" />                    every view of the entry
 *   <HostedPreview entry="sign-in" views={['email']} />  some views
 *
 * The pictures and the list of what exists come from
 * static/img/hosted/manifest.json, which scripts/capture-hosted.mjs writes.
 * A reader switches between the views (the states of the page), the looks
 * (default light, default dark, and the branding of a sample organization)
 * and the sizes (desktop, phone). A combination that was not captured is not
 * offered.
 */
import React, {useState} from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import {useColorMode} from '@docusaurus/theme-common';
import manifest from '@site/static/img/hosted/manifest.json';

const LOOKS = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['brand', 'Branded'],
];
const DEVICES = [
  ['desktop', 'Desktop'],
  ['phone', 'Phone'],
];
const LOOK_NOTE = {
  light: 'Default look, light theme.',
  dark: 'Default look, dark theme.',
  brand: 'With the branding of Northwind Labs, a fictional organization.',
};

function pick(shots, look, device) {
  if (shots[`${look}-${device}`]) return [look, device];
  // Keep the size when the look is missing, then the look, then anything.
  const sameDevice = LOOKS.map(([l]) => l).find((l) => shots[`${l}-${device}`]);
  if (sameDevice) return [sameDevice, device];
  const sameLook = DEVICES.map(([d]) => d).find((d) => shots[`${look}-${d}`]);
  if (sameLook) return [look, sameLook];
  return Object.keys(shots)[0].split('-');
}

export default function HostedPreview({entry, views, alt}) {
  const {colorMode} = useColorMode();
  const all = manifest[entry] ?? {};
  const keys = (views ?? Object.keys(all)).filter((k) => all[k]);
  const [view, setView] = useState(keys[0]);
  const [look, setLook] = useState(null); // null: follow the theme of the site
  const [device, setDevice] = useState('desktop');
  const base = useBaseUrl('/');

  if (keys.length === 0) {
    return <p className="cat-empty">No screenshot of this page yet. Run scripts/capture-hosted.mjs.</p>;
  }

  const current = all[view] ?? all[keys[0]];
  const [shownLook, shownDevice] = pick(current.shots, look ?? colorMode, device);
  const shot = current.shots[`${shownLook}-${shownDevice}`];
  const has = (l, d) => Boolean(current.shots[`${l}-${d}`]);
  const looksHere = LOOKS.filter(([l]) => DEVICES.some(([d]) => has(l, d)));
  const devicesHere = DEVICES.filter(([d]) => LOOKS.some(([l]) => has(l, d)));

  return (
    <figure className="cat-preview cat-hosted">
      <div className="cat-preview__bar">
        {keys.length > 1 && (
          <div className="cat-preview__tabs cat-hosted__views" role="tablist" aria-label="States of the page">
            {keys.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={k === view}
                className={`cat-preview__tab${k === view ? ' is-active' : ''}`}
                onClick={() => setView(k)}>
                {all[k].label}
              </button>
            ))}
          </div>
        )}
        {keys.length === 1 && <span className="cat-preview__title">{current.label}</span>}
        <div className="cat-preview__actions">
          {devicesHere.length > 1 && (
            <div className="cat-preview__tools" role="group" aria-label="Size">
              {devicesHere.map(([d, label]) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={shownDevice === d}
                  className={`cat-preview__tool${shownDevice === d ? ' is-active' : ''}`}
                  onClick={() => setDevice(d)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {looksHere.length > 1 && (
            <div className="cat-preview__tools" role="group" aria-label="Look">
              {looksHere.map(([l, label]) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={shownLook === l}
                  disabled={!has(l, shownDevice)}
                  className={`cat-preview__tool${shownLook === l ? ' is-active' : ''}`}
                  onClick={() => setLook(l)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className={`cat-hosted__stage cat-hosted__stage--${shownDevice}`}>
        <img
          key={shot.src}
          src={base.replace(/\/$/, '') + shot.src}
          width={shot.width}
          height={shot.height}
          loading="lazy"
          decoding="async"
          alt={alt ?? `${current.label}: screenshot of the page (${shownLook === 'brand' ? 'branded' : shownLook}, ${shownDevice})`}
        />
      </div>
      <figcaption className="cat-preview__status">
        {current.note ?? LOOK_NOTE[shownLook]}
        {!current.plain && ' Every person and organization in the picture is demo data.'}
      </figcaption>
    </figure>
  );
}
